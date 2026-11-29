// Visão geral: vendas da Virtual Academy (Appmax) e o faturamento separado por Loja, Clube e Academy
import { db } from "@/lib/db";
import { brl, dayRange, isoDayLocal } from "@/lib/time";
import { daysBetween } from "@/lib/periods";
import { NxRow2, NxHero, NxStat, NxBars, NxNote, NxTabsCard } from "@/components/nx";

const k = (v: number) => (v >= 1000 ? `${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : Math.round(v).toLocaleString("pt-BR"));

export async function AcademyBlock({ from, to, label, lojaNet }: { from: string; to: string; label: string; lojaNet: number }) {
  const start = dayRange(from).start, end = dayRange(to).end;
  const [sales, club, active] = await Promise.all([
    db.appSale.findMany({ where: { source: "academy", status: { in: ["aprovado", "recusado"] }, createdAt: { gte: new Date(start.getTime() - 864e5 * 2), lt: end } }, select: { status: true, value: true, plan: true, paidAt: true, createdAt: true, renewal: true } }).catch(() => []),
    db.clubEvent.aggregate({ where: { kind: { in: ["assinou", "pagou"] }, createdAt: { gte: start, lt: end } }, _sum: { value: true } }).catch(() => ({ _sum: { value: 0 } })),
    db.appSale.count({ where: { source: "academy", status: "aprovado", renewal: false, OR: [{ plan: "anual", paidAt: { gte: new Date(Date.now() - 365 * 864e5) } }, { plan: { not: "anual" }, paidAt: { gte: new Date(Date.now() - 35 * 864e5) } }] } }).catch(() => 0),
  ]);
  const inP = (d: Date) => d >= start && d < end;
  const ok = sales.filter((s) => s.status === "aprovado" && inP(s.paidAt ?? s.createdAt));
  const ref = sales.filter((s) => s.status === "recusado" && inP(s.createdAt)).length;
  const acad = ok.reduce((a, s) => a + s.value, 0);
  const clubV = club._sum.value ?? 0;
  const oneDay = from === to;
  const hourOf = (d: Date) => Number(new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", hourCycle: "h23" }).format(d));
  const bars = oneDay
    ? Array.from({ length: 24 }, (_, h) => ({ label: `${h}h`, value: ok.filter((s) => hourOf(s.paidAt ?? s.createdAt) === h).reduce((a, s) => a + s.value, 0) }))
    : daysBetween(from, to).map((d) => ({ label: `${d.slice(8)}/${d.slice(5, 7)}`, value: ok.filter((s) => isoDayLocal(s.paidAt ?? s.createdAt) === d).reduce((a, s) => a + s.value, 0) }));
  const mensal = ok.filter((s) => s.plan !== "anual").length, anual = ok.length - mensal;
  return (
    <NxRow2>
      <NxHero href="/academy" stats={<>
        <NxStat label={`Academy · ${label}`} pre="R$" value={Math.round(acad).toLocaleString("pt-BR")} sub={`${ok.length} venda${ok.length === 1 ? "" : "s"} aprovada${ok.length === 1 ? "" : "s"}`} />
        <NxStat label="Assinantes ativos" value={String(active)} sub={`${mensal} mensal · ${anual} anual no período`} tone="up" />
        <NxStat label="Recusadas" value={String(ref)} sub={ref ? "veja o motivo na Academy" : "nenhuma no período"} tone={ref ? "dn" : "mut"} />
      </>}>
        {ok.length ? <NxBars items={bars} fmt={(v) => brl(v, 0)} /> : <NxNote>Nenhuma venda da Academy {oneDay && to === isoDayLocal() ? "hoje ainda" : "no período"}.</NxNote>}
      </NxHero>
      <NxTabsCard title={`Vendas por origem · ${label}`} pre="R$" value={Math.round(lojaNet + clubV + acad).toLocaleString("pt-BR")} chip="Shopify e Appmax"
        tabs={[{ top: k(lojaNet), label: "Loja", href: "/vendas" }, { top: k(clubV), label: "Clube", href: "/clube" }, { top: k(acad), label: "Academy", href: "/academy", on: true }]}
        button={{ label: "Ver vendas da Academy", href: "/academy" }} />
    </NxRow2>
  );
}
