// Avisos no celular: vários links do Pushcut (um por pessoa) e o próprio Hub instalado como app (web push).
import { db } from "./db";
import { creds } from "./integrations";

export type NotifEvent = "loja" | "clube" | "academy" | "recusada" | "resumo" | "aviso";
export const EVENTS: { k: NotifEvent; label: string; sub: string }[] = [
  { k: "loja", label: "Venda na loja", sub: "pedido pago na Shopify" },
  { k: "clube", label: "Assinatura do clube", sub: "pagamento aprovado na Appmax" },
  { k: "academy", label: "Venda da Academy", sub: "mensal ou anual aprovado" },
  { k: "recusada", label: "Pagamento recusado", sub: "clube e Academy, com o motivo" },
  { k: "resumo", label: "Resumo do dia", sub: "todo dia, com o dia anterior fechado" },
  { k: "aviso", label: "Avisos da equipe", sub: "novo acesso e novo embaixador" },
];
export const ALL_EVENTS = EVENTS.map((e) => e.k);

export type Tpl = { t: string; b: string };
export const TPL_DEFAULT: Record<Exclude<NotifEvent, "resumo" | "aviso">, Tpl> = {
  loja: { t: "Venda aprovada!", b: "Valor: {valor}" },
  clube: { t: "Assinatura do clube aprovada!", b: "Valor: {valor}" },
  academy: { t: "Venda da Academy aprovada!", b: "Valor: {valor}" },
  recusada: { t: "Pagamento recusado", b: "Valor: {valor}" },
};
export const TPL_SAMPLE: Record<keyof typeof TPL_DEFAULT, Record<string, string>> = {
  loja: { cliente: "Marcos Silva", valor: "R$ 389,90", produtos: "Rashguard HyperShield-X", pedido: "#4400", cupom: "BGOULART", plano: "", motivo: "" },
  clube: { cliente: "Ana Costa", valor: "R$ 49,90", plano: "Mensal", produtos: "", pedido: "", cupom: "", motivo: "" },
  academy: { cliente: "Pedro Lima", valor: "R$ 214", plano: "Anual", produtos: "Virtual Academy", pedido: "", cupom: "", motivo: "" },
  recusada: { cliente: "Lucas Veiga", motivo: "Saldo ou limite insuficiente", valor: "R$ 49,90", plano: "Clube", produtos: "", pedido: "", cupom: "" },
};

export type PushLink = { id: string; name: string; url: string; events: NotifEvent[]; on: boolean };
export type NotifCfg = { links: PushLink[]; tpl: Partial<Record<keyof typeof TPL_DEFAULT, Tpl>>; daily: { on: boolean; time: string }; migrated?: boolean };

const KEY = "_notif";
export async function getNotif(): Promise<NotifCfg> {
  const row = await db.setting.findUnique({ where: { key: KEY } }).catch(() => null);
  const v = (row?.value ?? {}) as Partial<NotifCfg>;
  const cfg: NotifCfg = { links: v.links ?? [], tpl: v.tpl ?? {}, daily: { on: v.daily?.on ?? true, time: v.daily?.time ?? "11:59" }, migrated: v.migrated };
  // o link único antigo (Integrações) vira o primeiro da lista
  if (!cfg.migrated) {
    const old = (await creds()).pushcut.url;
    if (old && !cfg.links.some((l) => l.url === old)) cfg.links.unshift({ id: "principal", name: "Principal", url: old, events: [...ALL_EVENTS], on: true });
    cfg.migrated = true;
    await saveNotif(cfg).catch(() => null);
  }
  return cfg;
}
export async function saveNotif(cfg: NotifCfg) {
  await db.setting.upsert({ where: { key: KEY }, create: { key: KEY, value: cfg as object }, update: { value: cfg as object } });
}

export function fill(s: string, vars: Record<string, string | number | undefined>) {
  return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? "")).replace(/(\s·\s)+$/g, "").replace(/^\s·\s/, "").replace(/\s·\s(\s·\s)+/g, " · ").trim();
}
export function tplOf(cfg: NotifCfg, k: keyof typeof TPL_DEFAULT): Tpl {
  const t = cfg.tpl[k];
  return { t: t?.t?.trim() || TPL_DEFAULT[k].t, b: t?.b?.trim() || TPL_DEFAULT[k].b };
}

const pushcutOk = (u: string) => /^https:\/\/api\.pushcut\.io\//.test(u);
async function sendPushcut(url: string, title: string, text: string, opts: { url?: string; image?: string }) {
  const body: Record<string, unknown> = { title, text };
  if (opts.image) body.image = opts.image;
  if (opts.url) body.defaultAction = { url: opts.url };
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Pushcut respondeu ${r.status}`);
}

/* Web push (Hub instalado no celular) */
type Vapid = { publicKey: string; privateKey: string };
export async function vapid(): Promise<Vapid> {
  const row = await db.setting.findUnique({ where: { key: "_vapid" } });
  if (row) return row.value as Vapid;
  const wp = (await import("web-push")).default;
  const k = wp.generateVAPIDKeys();
  await db.setting.create({ data: { key: "_vapid", value: { publicKey: k.publicKey, privateKey: k.privateKey } } }).catch(() => null);
  const again = await db.setting.findUnique({ where: { key: "_vapid" } });
  return (again?.value as Vapid) ?? k;
}
export function siteUrl() {
  return (process.env.APP_URL || process.env.PUBLIC_URL || "https://rastahale.tech").replace(/\/$/, "");
}
async function sendWebPush(ev: NotifEvent, title: string, text: string, opts: { url?: string; image?: string; sound?: boolean }) {
  const subs = await db.pushSub.findMany().catch(() => []);
  if (!subs.length) return 0;
  const wp = (await import("web-push")).default;
  const k = await vapid();
  wp.setVapidDetails("mailto:contato@rastahale.shop", k.publicKey, k.privateKey);
  const payload = JSON.stringify({ title, body: text, url: opts.url ?? "/", image: opts.image, coin: !!opts.sound, tag: ev === "resumo" ? "resumo" : undefined });
  let n = 0;
  for (const s of subs) {
    const evs = (s.events as NotifEvent[] | null) ?? ALL_EVENTS;
    if (!evs.includes(ev)) continue;
    try {
      await wp.sendNotification({ endpoint: s.endpoint, keys: s.keys as { p256dh: string; auth: string } }, payload, { TTL: 3600 * 6, urgency: "high" });
      await db.pushSub.update({ where: { id: s.id }, data: { lastOk: new Date() } }).catch(() => null);
      n++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.pushSub.delete({ where: { id: s.id } }).catch(() => null); // aparelho desinstalou ou trocou
      else console.error("[web push]", code, String(e).slice(0, 160));
    }
  }
  return n;
}

// Manda o aviso para todo mundo que marcou esse tipo. Nunca derruba quem chamou.
export async function notifyRaw(ev: NotifEvent, title: string, text: string, opts: { url?: string; image?: string; sound?: boolean } = {}) {
  const cfg = await getNotif().catch(() => null);
  if (!cfg) return 0;
  let n = 0;
  for (const l of cfg.links) {
    if (!l.on || !l.events.includes(ev) || !pushcutOk(l.url)) continue;
    try { await sendPushcut(l.url, title, text, { url: opts.url ? siteUrl() + opts.url : undefined, image: opts.image }); n++; } catch (e) { console.error("[pushcut]", l.name, String(e).slice(0, 120)); }
  }
  n += await sendWebPush(ev, title, text, opts).catch(() => 0);
  return n;
}

export async function notify(ev: keyof typeof TPL_DEFAULT, vars: Record<string, string | number | undefined>, opts: { url?: string } = {}) {
  const cfg = await getNotif().catch(() => null);
  if (!cfg) return 0;
  const t = tplOf(cfg, ev);
  return notifyRaw(ev, fill(t.t, vars), fill(t.b, vars), { ...opts, sound: ev !== "recusada" });
}

export async function testLink(id: string) {
  const cfg = await getNotif();
  const l = cfg.links.find((x) => x.id === id);
  if (!l) throw new Error("Link não encontrado");
  if (!pushcutOk(l.url)) throw new Error("O link precisa começar com https://api.pushcut.io/");
  const t = tplOf(cfg, "loja");
  await sendPushcut(l.url, fill(t.t, TPL_SAMPLE.loja), fill(t.b, TPL_SAMPLE.loja), {});
}
export async function testDevices() {
  const cfg = await getNotif();
  const t = tplOf(cfg, "loja");
  return sendWebPush("loja", fill(t.t, TPL_SAMPLE.loja), fill(t.b, TPL_SAMPLE.loja), { url: "/notificacoes", sound: true });
}

// Manda um exemplo de cada aviso para todos os destinos (Pushcut e Hub no celular)
export async function testAll() {
  const cfg = await getNotif();
  let n = 0;
  for (const k of Object.keys(TPL_DEFAULT) as (keyof typeof TPL_DEFAULT)[]) {
    const t = tplOf(cfg, k);
    n += await notifyRaw(k, fill(t.t, TPL_SAMPLE[k]), fill(t.b, TPL_SAMPLE[k]), { url: "/notificacoes", sound: k !== "recusada" });
  }
  return n;
}
