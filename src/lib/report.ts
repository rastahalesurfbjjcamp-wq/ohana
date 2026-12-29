// Números da loja e texto dos relatórios enviados no WhatsApp.
import { db } from "./db";
import { salesBetween, conversionForDay, isKimonoLine, type SalesLine } from "./shopify";
import { byGroup, campStats, metaSpend } from "./meta";
import { shortTip } from "./ai";
import { getSettings } from "./settings";
import { addDays, brl, dayRange, isoDayLocal, pct, weekdayName } from "./time";

export interface Metrics {
  from: string;
  to: string; // inclusivo
  orders: number;
  net: number;
  aov: number;
  ads: number | null;
  cogs: number;
  missingCost: string[];
  costLines: CostLine[];
  taxesFees: number;
  packaging: number;
  giveaways: number; // peças de pedidos de R$ 0 (atleta, brinde)
  giveawayOrders: string[];
  profitBeforeFixed: number;
  fixedCosts: number; // custos fixos do mês inteiro (só no período mensal)
  variableCosts: number;
  conversion: { sessions: number; rate: number } | null;
  champion: SalesLine | null;
  joins: number;
  leaves: number;
}

// Custo por peça: lote lançado (pela palavra-chave no nome do produto) ou custo da Shopify
// Sigla do SKU: "RC-OW90-P" vira "RC"; o formato antigo "RCORP" vira "RC". Mesma sigla, mesmo custo.
const siglaOf = (sku: string | null | undefined) => (!sku ? null : sku.includes("-") ? sku.split("-")[0].toUpperCase() : sku.slice(0, 2).toUpperCase());

export async function costResolver() {
  const cfg = (await getSettings()).costs;
  const [lots, prods] = await Promise.all([
    db.cost.findMany({ where: { kind: "STOCK_LOT", productKey: { not: null } }, orderBy: { createdAt: "desc" } }),
    import("./store").then((x) => x.products()).catch(() => []),
  ]);
  // custo mais comum de cada sigla, pelos produtos que já têm custo na Shopify
  const bySigla = new Map<string, number[]>();
  for (const p of prods) for (const v of p.variants) {
    const sg = siglaOf(v.sku);
    if (sg && v.unitCost != null && v.unitCost > 1) bySigla.set(sg, [...(bySigla.get(sg) ?? []), v.unitCost]);
  }
  const mode = (xs: number[]) => { const c = new Map<number, number>(); for (const x of xs) c.set(x, (c.get(x) ?? 0) + 1); return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null; };
  const sigla = (sg: string) => { const xs = bySigla.get(sg); return xs?.length ? mode(xs) : null; };
  const byTitle = new Map(prods.map((p) => [p.title.toLowerCase(), p]));
  // peças de um kit ou conjunto pelo nome: rashguard, fight short, boardshort, camiseta, nogi
  const pieceCost = (txt: string): number | null => {
    const t = txt.toLowerCase();
    const n = /\b2 rashguards?\b/.test(t) ? 2 : 1;
    if (/nogi|no-gi|surf & bjj(?! short)/.test(t) && !/fight short|boardshort|camiseta/.test(t)) { const r = sigla("RC"), sn = sigla("SN"); return r != null && sn != null ? r + sn : null; }
    if (/boardshort/.test(t)) return sigla("BS");
    if (/fight short/.test(t)) return sigla("SN");
    if (/camiseta|t-shirt/.test(t) && !/flexxa/.test(t)) return sigla("CB") ?? sigla("CP");
    if (/rashguard/.test(t)) { const r = /summer-shield/.test(t) ? sigla("RS") : sigla("RC"); return r != null ? r * n : null; }
    return null;
  };
  const fallback = (title: string): number | null => {
    const p = byTitle.get(title.toLowerCase());
    for (const v of p?.variants ?? []) { const c = siglaOf(v.sku) ? sigla(siglaOf(v.sku)!) : null; if (c != null) return c; }
    // shorts sem sigla conhecida (feminino, Surf & BJJ Short, Flexxa-Air): mesmo custo dos fight shorts
    if (/\bshort\b/i.test(title) && !/boardshort|\+|kit|nogi|costume/i.test(title)) return sigla("SN");
    // sem SKU: kit ou conjunto, soma as peças
    const parts = title.replace(/^kit\s+/i, "").replace(/\(.*?\)/g, "").split("+").map((x) => x.trim()).filter(Boolean);
    if (parts.length > 1 || /nogi|surf & bjj/i.test(title)) {
      let total = 0, last: string | null = null;
      for (const part of parts) {
        let c = pieceCost(part);
        if (c == null && last === "2x") c = 0; // "2 Rashguards: A + B" já contou as duas
        else if (c == null && last) c = pieceCost(`${last} ${part}`); // "Rashguard Original Rasta + Hawaii 808"
        if (c == null) return null;
        total += c;
        last = /\b2 rashguards?\b/i.test(part) ? "2x" : (part.match(/rashguard|fight short|boardshort|camiseta|nogi/i) ?? [last])[0];
      }
      return total || null;
    }
    return null;
  };
  // de onde veio o custo de cada peça, para conferir na tela de lucro
  const detail = (title: string, shopifyCost: number | null): { cost: number | null; src: CostSrc } => {
    const t = title.toLowerCase();
    const lot = lots.find((l) => l.productKey && l.productKey.toLowerCase() === t) ?? lots.find((l) => l.productKey && t.includes(l.productKey.toLowerCase()));
    if (lot?.unitCost != null) return { cost: Number(lot.unitCost), src: "lote" };
    // regras definidas pelo Leonardo (valem mais que o custo cadastrado na Shopify)
    if (/patch faixa rasta|kits dtf camisetas/i.test(t)) return { cost: 0, src: "regra" };
    if (isKimonoLine(title)) return { cost: cfg.kimonoSingle ?? 310, src: "regra" };
    if (/camiseta lisa/i.test(t)) return { cost: cfg.tshirtDtf ?? 25, src: "regra" };
    if (shopifyCost != null) return { cost: shopifyCost, src: "shopify" };
    const f = fallback(title);
    if (f == null) return { cost: null, src: "sem" };
    const p = byTitle.get(t);
    return { cost: f, src: p?.variants.some((v) => v.sku) && !/\+|kit|nogi|costume/i.test(title) ? "sigla" : /\bshort\b/i.test(title) && !/\+|kit/i.test(title) ? "sigla" : "kit" };
  };
  return Object.assign((title: string, shopifyCost: number | null): number | null => detail(title, shopifyCost).cost, { detail });
}
export type CostLine = { title: string; quantity: number; revenue: number; unit: number | null; total: number; src: CostSrc };
export type CostSrc = "shopify" | "lote" | "sigla" | "kit" | "regra" | "sem";

export async function computeMetrics(fromIso: string, toIso: string, opts: { monthMode?: boolean } = {}): Promise<Metrics> {
  const s = await getSettings();
  const { start } = dayRange(fromIso);
  const { end } = dayRange(toIso);

  const sales = await salesBetween(start, end);
  const resolve = await costResolver();
  let cogs = 0;
  let items = 0;
  const missing: string[] = [];
  const costLines: CostLine[] = [];
  // kimono: R$ 280 nos dias com mais de 5 vendidos, R$ 310 nos outros (média do período)
  const kd = Object.values(sales.kimonoDays ?? {});
  const kQty = kd.reduce((a, q) => a + q, 0);
  const kimonoUnit = kQty ? kd.reduce((a, q) => a + q * (q > 5 ? s.costs.kimonoBulk ?? 280 : s.costs.kimonoSingle ?? 310), 0) / kQty : null;
  for (const l of sales.lines) {
    items += l.quantity;
    const d = resolve.detail(l.title, l.unitCost);
    if (kimonoUnit != null && isKimonoLine(l.title) && d.src === "regra") d.cost = Math.round(kimonoUnit * 100) / 100;
    const c = d.cost;
    if (c == null) missing.push(l.title);
    else cogs += c * l.quantity;
    costLines.push({ title: l.title, quantity: l.quantity, revenue: l.revenue, unit: c, total: c == null ? 0 : c * l.quantity, src: d.src });
  }
  let ads: number | null = null;
  // lucro: só o gasto das campanhas com objetivo de venda (lead e perfil ficam de fora)
  try {
    const camps = await campStats(fromIso, toIso);
    ads = camps ? byGroup(camps).vendas.spend : await metaSpend(fromIso, toIso);
  } catch {
    ads = await metaSpend(fromIso, toIso).catch(() => null);
  }
  // TikTok e Google entram inteiros (são campanhas de venda)
  const extra = await import("./adsExtra").then((m) => m.extraSpend(fromIso, toIso)).catch(() => null);
  if (extra?.total) ads = (ads ?? 0) + extra.total;
  const taxesFees = sales.net * (s.costs.taxRate + s.costs.paymentFeeRate);
  const packaging = items * s.costs.packagingPerItem;
  let giveaways = 0;
  for (const l of sales.giveaways?.lines ?? []) giveaways += (resolve(l.title, l.unitCost) ?? 0) * l.quantity;
  const profitBeforeFixed = sales.net - cogs - taxesFees - packaging - (ads ?? 0); // brindes e atletas ficam fora do lucro (aba própria)

  let fixedCosts = 0;
  let variableCosts = 0;
  if (opts.monthMode) {
    const month = fromIso.slice(0, 7);
    const fixed = await db.cost.findMany({ where: { kind: "FIXED", OR: [{ recurring: true }, { month }] } });
    fixedCosts = fixed.reduce((sum, c) => sum + Number(c.amount), 0); // mês inteiro, nunca proporcional
    const vars = await db.cost.findMany({ where: { kind: "VARIABLE", month } });
    variableCosts = vars.reduce((sum, c) => sum + Number(c.amount), 0);
  }

  const conversion = fromIso === toIso ? await conversionForDay(fromIso) : null;
  const [joins, leaves] = await Promise.all([
    db.memberEvent.count({ where: { type: { in: ["JOIN", "RETURN"] }, createdAt: { gte: start, lt: end }, group: { isCommunity: true } } }),
    db.memberEvent.count({ where: { type: "LEAVE", createdAt: { gte: start, lt: end }, group: { isCommunity: true } } }),
  ]);

  return {
    from: fromIso,
    to: toIso,
    orders: sales.orders,
    net: sales.net,
    aov: sales.orders ? sales.net / sales.orders : 0,
    ads,
    cogs,
    missingCost: missing,
    costLines,
    taxesFees,
    packaging,
    giveaways,
    giveawayOrders: sales.giveaways?.orders ?? [],
    profitBeforeFixed,
    fixedCosts,
    variableCosts,
    conversion,
    champion: sales.lines[0] ?? null,
    joins,
    leaves,
  };
}

function fmtDay(iso: string) {
  const [, m, d] = iso.split("-");
  return `${weekdayName(iso)} ${d}/${m}`;
}

export function reportText(m: Metrics, title: string, items = { revenue: true, ads: true, profit: true, conversion: true, champion: true, tip: false, groups: false }, tip?: string) {
  const L: string[] = [`*${title}*`, ""];
  if (items.revenue) {
    L.push(`Faturamento: *${brl(m.net)}*`);
    L.push(`Pedidos: *${m.orders}*${m.orders ? `, ticket médio ${brl(m.aov, 0)}` : ""}`);
  }
  if (items.ads && m.ads != null) L.push(`Anúncios: *${brl(m.ads)}*`);
  if (items.profit) {
    if (m.fixedCosts || m.variableCosts) {
      L.push(`Lucro antes dos fixos: ${brl(m.profitBeforeFixed)}`);
      L.push(`Custos fixos do mês (inteiro): ${brl(m.fixedCosts)}`);
      if (m.variableCosts) L.push(`Outros custos do mês: ${brl(m.variableCosts)}`);
      L.push(`Lucro real: *${brl(m.profitBeforeFixed - m.fixedCosts - m.variableCosts)}*`);
    } else {
      L.push(`Lucro: *${brl(m.profitBeforeFixed)}* (antes dos custos fixos)`);
    }
    if (m.missingCost.length) L.push(`_Sem custo cadastrado: ${m.missingCost.slice(0, 3).join(", ")}${m.missingCost.length > 3 ? " e outros" : ""}_`);
  }
  if (items.conversion && m.conversion) L.push(`Conversão: *${pct(m.conversion.rate)}* (${m.conversion.sessions.toLocaleString("pt-BR")} visitas)`);
  if (items.champion && m.champion) L.push("", `Produto campeão: *${m.champion.title}* (${m.champion.quantity} un., ${brl(m.champion.revenue)})`);
  if (items.groups) L.push("", `Comunidade: +${m.joins} entraram, ${m.leaves} saíram`);
  if (items.tip && tip) L.push("", tip);
  return L.join("\n");
}

export async function dailyReport(isoDay?: string, opts: { withTip?: boolean } = {}) {
  const s = await getSettings();
  const day = isoDay ?? isoDayLocal();
  const m = await computeMetrics(day, day);
  const base = reportText(m, `Resultado de ${fmtDay(day)}`, { ...s.report.items, tip: false });
  if (!opts.withTip || !s.report.items.tip) return base;
  let tip: string | undefined;
  try {
    tip = await shortTip(base);
  } catch {
    tip = undefined;
  }
  return tip ? `${base}\n\n${tip}` : base;
}

export async function weeklyReport() {
  const s = await getSettings();
  const to = addDays(isoDayLocal(), -1);
  const from = addDays(to, -6);
  const m = await computeMetrics(from, to);
  return reportText(m, `Resumo da semana, ${from.slice(8)}/${from.slice(5, 7)} a ${to.slice(8)}/${to.slice(5, 7)}`, { ...s.report.items, groups: true });
}

export async function monthReport() {
  const today = isoDayLocal();
  const from = `${today.slice(0, 7)}-01`;
  const m = await computeMetrics(from, today, { monthMode: true });
  return reportText(m, `Mês até hoje (${from.slice(8)}/${from.slice(5, 7)} a ${today.slice(8)}/${today.slice(5, 7)})`, {
    revenue: true, ads: true, profit: true, conversion: false, champion: true, tip: false, groups: true,
  });
}
