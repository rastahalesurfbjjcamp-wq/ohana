// API oficial do WhatsApp (Cloud API da Meta): mensagens com selo de empresa, botões e modelos aprovados.
// Fora da janela de 24 h desde a última mensagem do cliente, só modelo aprovado pode ser enviado.
import { creds } from "./integrations";

const GRAPH = "https://graph.facebook.com/v23.0";

export async function hasWaba() {
  const c = (await creds()).waba;
  return !!c.phoneId && !!c.token;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const c = (await creds()).waba;
  if (!c.phoneId || !c.token) throw new Error("WABA_NAO_CONFIGURADA");
  const r = await fetch(`${GRAPH}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const j = (await r.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number } };
  if (!r.ok) throw new Error(j.error?.message ?? `WhatsApp respondeu ${r.status}`);
  return j;
}

const phoneId = async () => (await creds()).waba.phoneId!;
const to = (phone: string) => phone.replace(/\D/g, "");

export async function wabaInfo() {
  return call<{ display_phone_number?: string; verified_name?: string; quality_rating?: string; code_verification_status?: string }>("GET", `${await phoneId()}?fields=display_phone_number,verified_name,quality_rating,code_verification_status`);
}

export async function wabaText(phone: string, text: string) {
  return call<{ messages?: { id: string }[] }>("POST", `${await phoneId()}/messages`, { messaging_product: "whatsapp", to: to(phone), type: "text", text: { body: text, preview_url: true } });
}

// Até 3 botões de resposta rápida
export async function wabaButtons(phone: string, text: string, buttons: { id: string; title: string }[]) {
  return call<{ messages?: { id: string }[] }>("POST", `${await phoneId()}/messages`, {
    messaging_product: "whatsapp", to: to(phone), type: "interactive",
    interactive: { type: "button", body: { text }, action: { buttons: buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) } })) } },
  });
}

// Botão com link (ex.: voltar ao carrinho)
export async function wabaLinkButton(phone: string, text: string, label: string, url: string) {
  return call<{ messages?: { id: string }[] }>("POST", `${await phoneId()}/messages`, {
    messaging_product: "whatsapp", to: to(phone), type: "interactive",
    interactive: { type: "cta_url", body: { text }, action: { name: "cta_url", parameters: { display_text: label.slice(0, 20), url } } },
  });
}

// Modelo aprovado na Meta (necessário fora da janela de 24 h)
export async function wabaTemplate(phone: string, name: string, params: string[] = [], lang = "pt_BR") {
  return call<{ messages?: { id: string }[] }>("POST", `${await phoneId()}/messages`, {
    messaging_product: "whatsapp", to: to(phone), type: "template",
    template: { name, language: { code: lang }, components: params.length ? [{ type: "body", parameters: params.map((t) => ({ type: "text", text: t })) }] : [] },
  });
}

export async function wabaTemplates() {
  const c = (await creds()).waba;
  if (!c.wabaId) return [];
  const j = await call<{ data?: { name: string; status: string; category: string; language: string }[] }>("GET", `${c.wabaId}/message_templates?fields=name,status,category,language&limit=100`);
  return j.data ?? [];
}

// Quanto a Meta cobrou da API no período, separado por categoria (marketing = disparos e recuperação)
export async function wabaCost(fromIso: string, toIso: string): Promise<{ total: number; marketing: number; utility: number; other: number } | null> {
  const c = (await creds()).waba;
  if (!c.token) return null;
  const wabaId = c.wabaId || (await findWabaId(c.token));
  if (!wabaId) throw new Error("O token do Meta não tem acesso à conta do WhatsApp (permissão whatsapp_business_management)");
  const start = Math.floor(new Date(`${fromIso}T00:00:00-03:00`).getTime() / 1000);
  const end = Math.floor(new Date(`${toIso}T23:59:59-03:00`).getTime() / 1000);
  const fields = `pricing_analytics.start(${start}).end(${end}).granularity(DAILY).dimensions(["PRICING_CATEGORY"])`;
  const r = await fetch(`${GRAPH}/${wabaId}?fields=${encodeURIComponent(fields)}`, { headers: { Authorization: `Bearer ${c.token}` }, cache: "no-store", signal: AbortSignal.timeout(12000) });
  const j = (await r.json().catch(() => ({}))) as { pricing_analytics?: { data?: { data_points?: { pricing_category?: string; cost?: number }[] }[] }; error?: { message?: string } };
  if (!r.ok) throw new Error(j.error?.message ?? `Meta respondeu ${r.status}`);
  const out = { total: 0, marketing: 0, utility: 0, other: 0 };
  for (const blk of j.pricing_analytics?.data ?? []) for (const p of blk.data_points ?? []) {
    const v = Number(p.cost ?? 0) || 0;
    const cat = String(p.pricing_category ?? "").toUpperCase();
    out.total += v;
    if (cat.startsWith("MARKETING")) out.marketing += v; else if (cat === "UTILITY") out.utility += v; else out.other += v;
  }
  return out;
}

// A conta do WhatsApp fica no mesmo Business do Meta: descobre o ID dela pelo próprio token e guarda
async function findWabaId(token: string): Promise<string | null> {
  const { db } = await import("./db");
  const saved = await db.setting.findUnique({ where: { key: "_waba_id" } }).catch(() => null);
  if (saved) return String((saved.value as { id?: string }).id ?? "") || null;
  const get = async <T,>(path: string) => { const r = await fetch(`${GRAPH}/${path}${path.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(token)}`, { cache: "no-store", signal: AbortSignal.timeout(10000) }); return (await r.json().catch(() => ({}))) as T; };
  let id: string | null = null;
  const dbg = await get<{ data?: { granular_scopes?: { scope: string; target_ids?: string[] }[] } }>(`debug_token?input_token=${encodeURIComponent(token)}`);
  id = dbg.data?.granular_scopes?.find((g) => g.scope === "whatsapp_business_management")?.target_ids?.[0] ?? null;
  if (!id) {
    const biz = await get<{ data?: { id: string }[] }>("me/businesses?fields=id&limit=10");
    for (const b of biz.data ?? []) {
      for (const edge of ["owned_whatsapp_business_accounts", "client_whatsapp_business_accounts"]) {
        const w = await get<{ data?: { id: string }[] }>(`${b.id}/${edge}?fields=id&limit=5`);
        if (w.data?.[0]?.id) { id = w.data[0].id; break; }
      }
      if (id) break;
    }
  }
  if (id) await db.setting.upsert({ where: { key: "_waba_id" }, create: { key: "_waba_id", value: { id } }, update: { value: { id } } }).catch(() => null);
  return id;
}
