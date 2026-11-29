// Resumo do dia anterior: notificação às 11h59 e a tela /resumo que abre ao tocar.
import { createHmac } from "crypto";
import { db } from "./db";
import { env } from "./env";
import { computeMetrics } from "./report";
import { salesBetween } from "./shopify";
import { recentOrders } from "./store";
import { addDays, brl, dayRange, isoDayLocal, weekdayName } from "./time";

export type Resumo = {
  day: string;
  net: number; orders: number; aov: number; profit: number; ads: number | null; roas: number | null;
  lastWeek: number; vsLastWeek: number | null;
  hours: number[];
  champion: { title: string; quantity: number } | null;
  topCoupon: { code: string; n: number } | null;
  fixed: number; paidSoFar: number; month: string;
  academy: { n: number; v: number }; club: { n: number; v: number };
  todaySoFar: number; at: string;
};

const KEY = (d: string) => `_resumo:${d}`;

export async function buildResumo(day: string): Promise<Resumo> {
  const { start, end } = dayRange(day);
  const month = day.slice(0, 7);
  const [m, lw, mtd, acad, club, orders, today] = await Promise.all([
    computeMetrics(day, day),
    salesBetween(dayRange(addDays(day, -7)).start, dayRange(addDays(day, -7)).end).catch(() => ({ net: 0 })),
    computeMetrics(`${month}-01`, day, { monthMode: true }).catch(() => null),
    db.appSale.aggregate({ where: { source: "academy", status: "aprovado", paidAt: { gte: start, lt: end } }, _count: true, _sum: { value: true } }),
    db.clubEvent.aggregate({ where: { kind: { in: ["assinou", "pagou"] }, createdAt: { gte: start, lt: end } }, _count: true, _sum: { value: true } }),
    recentOrders(250, `created_at:>=${start.toISOString()} created_at:<${end.toISOString()} financial_status:paid`).catch(() => []),
    salesBetween(dayRange(isoDayLocal()).start, new Date()).catch(() => ({ net: 0 })),
  ]);
  const hours = Array.from({ length: 24 }, () => 0);
  const coupons = new Map<string, number>();
  for (const o of orders) {
    const h = Number(new Intl.DateTimeFormat("pt-BR", { timeZone: env.timezone(), hour: "2-digit", hourCycle: "h23" }).format(new Date(o.createdAt)));
    hours[h] += o.subtotal;
    for (const c of o.codes) coupons.set(c, (coupons.get(c) ?? 0) + 1);
  }
  const top = [...coupons.entries()].sort((a, b) => b[1] - a[1])[0];
  const r: Resumo = {
    day, net: m.net, orders: m.orders, aov: m.aov, profit: m.profitBeforeFixed, ads: m.ads, roas: m.ads ? m.net / m.ads : null,
    lastWeek: lw.net, vsLastWeek: lw.net ? (m.net - lw.net) / lw.net : null,
    hours, champion: m.champion ? { title: m.champion.title, quantity: m.champion.quantity } : null,
    topCoupon: top ? { code: top[0], n: top[1] } : null,
    fixed: mtd?.fixedCosts ?? 0, paidSoFar: mtd ? mtd.profitBeforeFixed - mtd.variableCosts : 0, month,
    academy: { n: acad._count, v: acad._sum.value ?? 0 }, club: { n: club._count, v: club._sum.value ?? 0 },
    todaySoFar: today.net, at: new Date().toISOString(),
  };
  await db.setting.upsert({ where: { key: KEY(day) }, create: { key: KEY(day), value: r as object }, update: { value: r as object } }).catch(() => null);
  return r;
}
export async function getResumo(day: string) {
  const row = await db.setting.findUnique({ where: { key: KEY(day) } }).catch(() => null);
  return (row?.value as Resumo | undefined) ?? null;
}

export const dayName = (d: string) => { const w = weekdayName(d); return w.charAt(0).toUpperCase() + w.slice(1); };
const pick = <T,>(list: T[], seed: string) => list[[...seed].reduce((a, c) => a + c.charCodeAt(0), 0) % list.length];

export function mood(r: Resumo): "bom" | "ok" | "fraco" {
  if (r.profit < 0 || (r.vsLastWeek != null && r.vsLastWeek <= -0.3) || (r.roas != null && r.roas < 1.8)) return "fraco";
  if ((r.roas != null && r.roas >= 3) || (r.vsLastWeek != null && r.vsLastWeek >= 0.1)) return "bom";
  return "ok";
}

export function resumoText(r: Resumo) {
  const d = dayName(r.day);
  const md = mood(r);
  const v = brl(r.net, 0);
  const title = md === "bom" ? `${d} fechou em ${v} 🦁` : md === "fraco" ? pick([`${d} foi de ressaca: ${v}`, `${d} veio flat: ${v}`], r.day) : `${d}: ${v} de faturamento`;
  const left = r.fixed - r.paidSoFar;
  const fixedLine = !r.fixed ? "" : left > 0 ? `Faltam ${brl(left, 0)} pra pagar o mês.` : "Custos do mês pagos, daqui pra frente é lucro.";
  const joke = md === "bom"
    ? pick(["Pode almoçar tranquilo.", "O leão tá alimentado.", "Onda boa, aproveita o dia."], r.day)
    : md === "fraco"
    ? pick(["O mar tava flat. Bora ver o que dá pra ajustar nas campanhas?", "Dia de treino puxado. Hoje a gente recupera."], r.day)
    : pick(["Dia honesto. Bora buscar mais hoje.", "Nem flat, nem swell. Dá pra melhorar."], r.day);
  const roas = r.roas != null ? ` e ROAS ${r.roas.toFixed(1).replace(".", ",")}` : "";
  const body = `Lucro de ${brl(r.profit, 0)}${roas}. ${fixedLine} ${joke}`.replace(/\s+/g, " ").trim();
  return { title, body };
}

export function imgSig(day: string) {
  return createHmac("sha256", env.sessionSecret()).update(`resumo:${day}`).digest("hex").slice(0, 20);
}

export async function sendDailyResumo(day = addDays(isoDayLocal(), -1)) {
  const r = await buildResumo(day);
  const { title, body } = resumoText(r);
  const { notifyRaw, siteUrl } = await import("./notify");
  return notifyRaw("resumo", title, body, { url: `/resumo?d=${day}`, image: `${siteUrl()}/api/resumo/img?d=${day}&k=${imgSig(day)}` });
}

// Venda nova na loja: confere os pedidos pagos a cada minuto e avisa os que ainda não avisou
export async function notifyNewOrders() {
  const row = await db.setting.findUnique({ where: { key: "_notif_seen" } });
  const seen = new Set<string>(((row?.value as { ids?: string[] } | undefined)?.ids) ?? []);
  const first = !row;
  const list = await recentOrders(20, "financial_status:paid");
  const fresh = list.filter((o) => !seen.has(o.id) && !o.cancelled && Date.now() - new Date(o.createdAt).getTime() < 6 * 3600_000);
  for (const o of list) seen.add(o.id);
  await db.setting.upsert({ where: { key: "_notif_seen" }, create: { key: "_notif_seen", value: { ids: [...seen].slice(-300) } }, update: { value: { ids: [...seen].slice(-300) } } });
  if (first) return 0; // primeira vez: só marca o que já existe
  const { notify } = await import("./notify");
  for (const o of fresh.reverse()) {
    const prods = o.lines.map((l) => `${l.quantity > 1 ? `${l.quantity}x ` : ""}${l.title}`).join(", ");
    await notify("loja", { cliente: o.customer || "Cliente", valor: brl(o.total), produtos: prods, pedido: o.name, cupom: o.codes[0] ?? "" }, { url: "/pedidos" }).catch(() => null);
  }
  return fresh.length;
}
