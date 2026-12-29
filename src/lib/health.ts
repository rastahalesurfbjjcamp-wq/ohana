// Saúde da Hub: confere o sistema inteiro a cada venda, a cada atualização da Hub e de hora em hora.
// Guarda o resultado para a tela /saude e avisa no WhatsApp só quando aparece um problema novo.
import { db } from "./db";
import { getSettings } from "./settings";
import { isoDayLocal, brl, dayRange, addDays } from "./time";

export type HealthStatus = "ok" | "aviso" | "falha";
export type HealthCheck = { key: string; label: string; status: HealthStatus; detail: string };
export type OrderMargin = { name: string; at: string; sale: number; cost: number; margin: number | null; flag: "ok" | "baixa" | "negativa" | "brinde" | "sem custo" };
export type HealthResult = { at: string; trigger: string; checks: HealthCheck[]; orders: OrderMargin[] };

const KEY = "_health";
const SENT = "_health_sent";

async function safe(key: string, label: string, fn: () => Promise<Omit<HealthCheck, "key" | "label">>): Promise<HealthCheck> {
  try {
    return { key, label, ...(await fn()) };
  } catch (e) {
    return { key, label, status: "falha", detail: `Não consegui conferir: ${String((e as Error)?.message ?? e).slice(0, 160)}` };
  }
}

const ago = (iso: string | Date) => {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  return min < 60 ? `há ${min} min` : min < 48 * 60 ? `há ${Math.round(min / 60)} h` : `há ${Math.round(min / 1440)} dias`;
};

export async function runHealth(trigger: string): Promise<HealthResult> {
  const s = await getSettings();
  const lite = process.env.HUB_LITE === "1";
  const checks: HealthCheck[] = [];
  let orders: OrderMargin[] = [];

  if (!lite) {
    const { recentOrders } = await import("./store");
    const { costResolver } = await import("./report");
    const resolve = await costResolver().catch(() => null);
    const rate = s.costs.taxRate + s.costs.paymentFeeRate;

    // 1. Custo das peças vendidas nos últimos 7 dias
    checks.push(await safe("custos", "Custo dos produtos", async () => {
      const { salesBetween } = await import("./shopify");
      const { start } = dayRange(addDays(isoDayLocal(), -6));
      const { end } = dayRange(isoDayLocal());
      const sales = await salesBetween(start, end);
      const missing: string[] = [];
      const odd: string[] = [];
      for (const l of sales.lines) {
        const c = resolve ? resolve(l.title, l.unitCost) : l.unitCost;
        if (c == null) { missing.push(l.title); continue; }
        const unitPrice = l.quantity ? l.revenue / l.quantity : 0;
        if (unitPrice > 20 && c > unitPrice * 0.75) odd.push(`${l.title} (custo ${brl(c)} para venda média de ${brl(unitPrice)})`);
      }
      if (!missing.length && !odd.length) return { status: "ok", detail: `${sales.lines.length} produtos vendidos nos últimos 7 dias, todos com custo.` };
      const parts = [
        missing.length ? `${missing.length} sem custo: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? "…" : ""}` : "",
        odd.length ? `custo alto demais: ${odd.slice(0, 3).join("; ")}` : "",
      ].filter(Boolean);
      return { status: "aviso", detail: `${parts.join(" · ")}. Confira em Produtos e lucro.` };
    }));

    // 2. Margem dos últimos pedidos pagos
    checks.push(await safe("margem", "Margem por pedido", async () => {
      const list = (await recentOrders(25, "financial_status:paid")).filter((o) => !o.cancelled).slice(0, 15);
      orders = list.map((o) => {
        let cost = 0, unknown = false;
        for (const l of o.lines) {
          const c = resolve ? resolve(l.title, l.unitCost) : l.unitCost;
          if (c == null) unknown = true; else cost += c * l.quantity;
        }
        if (o.subtotal === 0) return { name: o.name, at: o.createdAt, sale: 0, cost, margin: null, flag: "brinde" as const };
        const profit = o.subtotal - cost - o.subtotal * rate - o.lines.reduce((a, l) => a + l.quantity, 0) * s.costs.packagingPerItem;
        const margin = profit / o.subtotal;
        const flag = unknown ? "sem custo" : margin < 0 ? "negativa" : margin < 0.25 ? "baixa" : "ok";
        return { name: o.name, at: o.createdAt, sale: o.subtotal, cost, margin, flag } as OrderMargin;
      });
      const bad = orders.filter((o) => o.flag === "negativa");
      const low = orders.filter((o) => o.flag === "baixa");
      const gifts = orders.filter((o) => o.flag === "brinde");
      if (bad.length) return { status: "falha", detail: `Pedido com prejuízo: ${bad.map((o) => `${o.name} (venda ${brl(o.sale)}, custo ${brl(o.cost)})`).join(", ")}.` };
      if (low.length || gifts.length) return { status: "aviso", detail: [low.length ? `${low.length} pedido(s) com margem abaixo de 25%: ${low.map((o) => o.name).join(", ")}` : "", gifts.length ? `${gifts.length} pedido(s) de R$ 0 (atleta ou brinde): ${gifts.map((o) => `${o.name} ${brl(o.cost)} em peças`).join(", ")}` : ""].filter(Boolean).join(" · ") + "." };
      return { status: "ok", detail: `Últimos ${orders.length} pedidos com margem normal.` };
    }));

    // 3. Shopify respondendo e pedidos chegando
    checks.push(await safe("shopify", "Vendas da Shopify", async () => {
      const last = (await recentOrders(1, ""))[0];
      if (!last) return { status: "aviso", detail: "A Shopify não devolveu nenhum pedido." };
      const h = (Date.now() - new Date(last.createdAt).getTime()) / 3600_000;
      return { status: h > 48 ? "aviso" : "ok", detail: `Último pedido ${last.name} ${ago(last.createdAt)}.${h > 48 ? " Mais de 2 dias sem pedido: vale conferir a loja e o checkout." : ""}` };
    }));

    // 4. Anúncios: gasto chegando e Meta sem contar compra a mais
    checks.push(await safe("anuncios", "Anúncios", async () => {
      const { campStats, byGroup } = await import("./meta");
      const { salesBetween } = await import("./shopify");
      const from = addDays(isoDayLocal(), -3), to = addDays(isoDayLocal(), -1);
      const camps = await campStats(from, to);
      if (!camps) return { status: "aviso", detail: "Não chegou o gasto do Meta. Confira a conexão em Integrações." };
      const g = byGroup(camps);
      const sales = await salesBetween(dayRange(from).start, dayRange(to).end);
      const extra = g.vendas.purchases > sales.orders * 1.2 + 2;
      return {
        status: extra ? "aviso" : "ok",
        detail: `Últimos 3 dias: ${brl(g.vendas.spend, 0)} em campanhas de venda, ${Math.round(g.vendas.purchases)} compras no Meta e ${sales.orders} vendas pagas na loja.${extra ? " O Meta está contando mais compras do que as vendas reais: confira os eventos de compra no Gerenciador de Eventos." : ""}`,
      };
    }));

    // 5. Club x Appmax
    checks.push(await safe("club", "Club x Appmax", async () => {
      const active = await db.clubMember.count({ where: { status: { not: "cancelado" }, subscriptionId: { not: null } } });
      if (!active) return { status: "ok", detail: "Nenhuma assinatura ativa para conferir." };
      const conf = (await db.setting.findUnique({ where: { key: "_club_reconcile" } }))?.value as { at: string; conferidos: number; corrigidos: string[]; erros: number; canceladosNaAppmax: string[] } | undefined;
      const log = ((await db.setting.findUnique({ where: { key: "_appmax_log" } }))?.value as { at: string }[] | undefined) ?? [];
      const dups = await db.clubCheckout.findMany({ where: { status: "pago", createdAt: { gte: new Date(Date.now() - 7 * 864e5) } }, select: { cpf: true } });
      const cnt = new Map<string, number>();
      for (const d of dups) cnt.set(d.cpf, (cnt.get(d.cpf) ?? 0) + 1);
      const dupN = [...cnt.values()].filter((n) => n > 1).length;
      const issues: string[] = [];
      if (!conf || Date.now() - new Date(conf.at).getTime() > 30 * 3600_000) issues.push("a conferência diária com a Appmax não rodou nas últimas 30 h");
      if (conf?.erros) issues.push(`${conf.erros} assinatura(s) sem resposta da Appmax`);
      if (conf?.canceladosNaAppmax?.length) issues.push(`cancelada na Appmax e ativa aqui: ${conf.canceladosNaAppmax.join(", ")}`);
      if (dupN) issues.push(`${dupN} pessoa(s) pagaram a assinatura duas vezes nos últimos 7 dias`);
      if (log[0] && Date.now() - new Date(log[0].at).getTime() > 4 * 864e5) issues.push(`último aviso da Appmax ${ago(log[0].at)}`);
      if (issues.length) return { status: "aviso", detail: issues.join(" · ") + "." };
      return { status: "ok", detail: `${conf?.conferidos ?? active} assinaturas conferidas${conf?.corrigidos?.length ? `, corrigidas: ${conf.corrigidos.join(", ")}` : ", tudo batendo"}.${log[0] ? ` Último aviso da Appmax ${ago(log[0].at)}.` : ""}` };
    }));
  }

  // 6. WhatsApp conectado
  checks.push(await safe("whatsapp", "WhatsApp", async () => {
    const { evolution } = await import("./evolution");
    const st = await evolution.connectionState();
    return st === "open" ? { status: "ok", detail: "Número conectado." } : { status: "falha", detail: `O número está "${st || "desconectado"}". Mensagens automáticas não saem até conectar de novo.` };
  }));

  // 7. Fila de tarefas e rotinas do dia
  checks.push(await safe("fila", "Tarefas automáticas", async () => {
    const { queue } = await import("./queue");
    const q = queue();
    const counts = await q.getJobCounts("waiting", "active", "delayed", "failed");
    const failed = (await q.getFailed(0, 200)).filter((j) => j.finishedOn && Date.now() - j.finishedOn < 24 * 3600_000);
    const names = [...new Set(failed.map((j) => j.name))];
    const marks = ((await db.setting.findUnique({ where: { key: "_marks" } }))?.value as { daily?: string } | undefined) ?? {};
    const issues: string[] = [];
    if (failed.length >= 5) issues.push(`${failed.length} tarefas falharam nas últimas 24 h (${names.slice(0, 4).join(", ")})`);
    if ((counts.waiting ?? 0) > 300) issues.push(`${counts.waiting} tarefas esperando na fila`);
    if (s.report.enabled && isoDayLocal() !== marks.daily && (await import("./time")).hhmmLocal() > s.report.time) issues.push("o relatório do dia ainda não saiu");
    if (issues.length) return { status: "aviso", detail: issues.join(" · ") + "." };
    return { status: "ok", detail: `Fila sem tarefas travadas${failed.length ? ` (${failed.length} falha(s) isolada(s) nas últimas 24 h)` : ""}.` };
  }));

  const result: HealthResult = { at: new Date().toISOString(), trigger, checks, orders };
  await db.setting.upsert({ where: { key: KEY }, create: { key: KEY, value: result as never }, update: { value: result as never } });
  await notifyNew(result).catch(() => null);
  return result;
}

// Avisa no WhatsApp só o que é novo (o mesmo problema não repete por 24 h)
async function notifyNew(r: HealthResult) {
  const row = await db.setting.findUnique({ where: { key: SENT } });
  const sent = ((row?.value as Record<string, string> | undefined) ?? {});
  const now = Date.now();
  const fresh = r.checks.filter((c) => c.status !== "ok").filter((c) => {
    const k = `${c.key}:${c.detail.replace(/há \d+ (min|h|dias)/g, "").slice(0, 160)}`;
    const last = sent[k];
    if (last && now - new Date(last).getTime() < 24 * 3600_000) return false;
    sent[k] = r.at;
    return true;
  });
  // limpa avisos antigos
  for (const [k, v] of Object.entries(sent)) if (now - new Date(v).getTime() > 7 * 864e5) delete sent[k];
  await db.setting.upsert({ where: { key: SENT }, create: { key: SENT, value: sent }, update: { value: sent } });
  if (!fresh.length) return;
  const { notifyRaw } = await import("./notify");
  const text = fresh.map((c) => `${c.status === "falha" ? "🔴" : "🟡"} ${c.label}: ${c.detail}`).join("\n");
  await notifyRaw("aviso", "Saúde da Hub", `Conferência (${r.trigger}):\n${text}`, { url: "/saude" });
}

export async function lastHealth(): Promise<HealthResult | null> {
  return ((await db.setting.findUnique({ where: { key: KEY } }))?.value as HealthResult | undefined) ?? null;
}
