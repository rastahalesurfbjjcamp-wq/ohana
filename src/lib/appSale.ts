// Vendas da Appmax que não são do clube: separa a Virtual Academy pelo nome do produto e avisa no celular.
import { db } from "./db";
import { appmax, pick } from "./appmax";
import { payReason } from "./payReason";

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: v % 1 ? 2 : 0 });

export async function academyKeywords(): Promise<string[]> {
  const row = await db.setting.findUnique({ where: { key: "_academy" } }).catch(() => null);
  const k = (row?.value as { keywords?: string } | undefined)?.keywords ?? "academy, premium";
  return k.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
}

type Prod = { name: string; sku: string; price: number; qty: number };
export function products(o: unknown): Prod[] {
  const list = (pick<unknown[]>(o, "products", "items", "bundles") ?? []) as unknown[];
  const out: Prod[] = [];
  for (const p of list) {
    const inner = (pick<unknown[]>(p, "products") ?? []) as unknown[]; // bundles da Appmax trazem os produtos dentro
    for (const x of inner.length ? inner : [p]) {
      out.push({ name: String(pick(x, "name", "title", "description") ?? ""), sku: String(pick(x, "sku") ?? ""), price: Number(pick(x, "price", "value", "unit_value") ?? 0) || 0, qty: Number(pick(x, "quantity", "qty") ?? 1) || 1 });
    }
  }
  return out;
}
export function customerOf(o: unknown) {
  const c = pick(o, "customer") ?? o;
  const first = String(pick(c, "firstname", "first_name", "name") ?? "").trim();
  const last = String(pick(c, "lastname", "last_name") ?? "").trim();
  return {
    name: [first, last].filter(Boolean).join(" ") || null,
    email: (pick<string>(c, "email") ?? null) as string | null,
    phone: (String(pick(c, "telephone", "phone", "cellphone") ?? "").replace(/\D/g, "") || null) as string | null,
  };
}
function methodOf(o: unknown) {
  const t = String(pick(o, "payment_type", "payment_method", "type") ?? "").toLowerCase();
  return t.includes("pix") ? "pix" : t.includes("boleto") || t.includes("billet") ? "boleto" : t ? "cartao" : null;
}

type Kind = "aprovado" | "recusado" | "estornado" | "pendente" | null;
function kindOf(ev: string, status: string): Kind {
  const e = `${ev} ${status}`;
  if (/refund|estorn|chargeback/.test(e)) return "estornado";
  if (/not_authorized|nao_autorizado|refused|recusad|declined|failed|cancel/.test(e)) return "recusado";
  if (/paid|approved|aprovad|integrad|authorized/.test(e)) return "aprovado";
  if (/created|pending|pendente|pix|billet|boleto/.test(e)) return "pendente";
  return null;
}

// Chamado pelo webhook da Appmax para pedidos que não são do checkout do clube
export async function handleAppSale(ev: string, d: Record<string, unknown>, orderId: number | null, subId: string | null) {
  // cobrança mensal de uma assinatura da Academy
  if (subId && /subscription_charge/.test(ev)) {
    if (!orderId) return "ignorado";
    const first = await db.appSale.findFirst({ where: { subscriptionId: subId }, orderBy: { createdAt: "asc" } });
    if (!first) return "ignorado";
    const ok = ev === "subscription_charge_success";
    const value = Number(d.value ?? d.total ?? first.value) || first.value;
    const row = await db.appSale.upsert({
      where: { orderId: orderId! },
      create: { orderId: orderId!, source: first.source, subscriptionId: subId, status: ok ? "aprovado" : "recusado", name: first.name, email: first.email, phone: first.phone, plan: first.plan, product: first.product, value, method: first.method, renewal: true, reason: ok ? null : payReason(String(d.reason ?? d.message ?? ""), "recusado").short, paidAt: ok ? new Date() : null, raw: d as object },
      update: { status: ok ? "aprovado" : "recusado", paidAt: ok ? new Date() : undefined },
    });
    if (row.source === "academy" && !ok) await alert(row, "recusada");
    return ok ? "academy-renovou" : "academy-falhou";
  }
  if (!orderId) return "ignorado";

  let order: unknown = pick(d, "order") ?? d;
  let prods = products(order);
  if (!prods.length) {
    // o aviso veio sem os produtos: busca o pedido na Appmax
    try { const j = await appmax("GET", `/v1/orders/${orderId}`); order = pick(j, "data") ?? pick(j, "order") ?? j; prods = products(order); } catch { /* sem acesso ao pedido */ }
  }
  const status = String(pick(order, "status") ?? d.status ?? "").toLowerCase();
  const kind = kindOf(ev, status);
  if (!kind) return "ignorado";

  const keys = await academyKeywords();
  const text = prods.map((p) => `${p.name} ${p.sku}`).join(" ").toLowerCase();
  const prev = await db.appSale.findUnique({ where: { orderId } });
  const source = prev?.source ?? (keys.some((k) => text.includes(k)) ? "academy" : "outro");
  // pedido da loja (Shopify) que passou pela Appmax: não guarda, a loja já conta pela Shopify
  if (source === "outro" && !prev) return "loja";

  const c = customerOf(order);
  const value = Number(pick(order, "total", "total_value", "value") ?? d.total ?? 0) || prods.reduce((a, p) => a + p.price * p.qty, 0);
  const name = prods[0]?.name ?? null;
  const plan = /anual|annual|ano|12x|12 meses/.test(text) || value >= 150 ? "anual" : "mensal";
  const reason = kind === "recusado" ? payReason(JSON.stringify(pick(order, "status_reason", "reason", "message") ?? d.reason ?? status), "recusado").short : null;
  const row = await db.appSale.upsert({
    where: { orderId },
    create: { orderId, source, subscriptionId: subId, status: kind, name: c.name, email: c.email, phone: c.phone, plan, product: name, value, method: methodOf(order), reason, paidAt: kind === "aprovado" ? new Date() : null, raw: d as object },
    update: { status: prev?.status === "aprovado" && kind !== "estornado" ? "aprovado" : kind, subscriptionId: subId ?? undefined, reason: reason ?? undefined, paidAt: kind === "aprovado" && !prev?.paidAt ? new Date() : undefined, name: c.name ?? undefined, email: c.email ?? undefined, phone: c.phone ?? undefined },
  });
  // avisa uma vez quando aprova ou quando recusa
  if (kind === "aprovado" && prev?.status !== "aprovado") await alert(row, "academy");
  if (kind === "recusado" && prev?.status !== "recusado" && prev?.status !== "aprovado") await alert(row, "recusada");
  return `academy-${kind}`;
}

async function alert(r: { name: string | null; plan: string | null; value: number; reason: string | null }, ev: "academy" | "recusada") {
  const { notify } = await import("./notify");
  await notify(ev, { cliente: r.name ?? "Aluno", plano: r.plan === "anual" ? "Anual" : "Mensal", valor: brl(r.value), motivo: r.reason ?? "", produtos: "Virtual Academy" }, { url: "/academy" }).catch(() => null);
}
