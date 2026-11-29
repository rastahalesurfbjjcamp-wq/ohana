import Link from "next/link";
import { NxHead, NxHero, NxStat, NxBars, NxTracks, NxTrack, NxDCards, NxQuote, NxPill, NxNote } from "@/components/nx";
import { addDays, brl, isoDayLocal } from "@/lib/time";
import { buildResumo, dayName, getResumo, mood } from "@/lib/resumo";

export const dynamic = "force-dynamic";

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

export default async function Resumo({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  const sp = await searchParams;
  const yest = addDays(isoDayLocal(), -1);
  const day = sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) && sp.d <= yest ? sp.d : yest;
  const r = (await getResumo(day)) ?? (await buildResumo(day).catch(() => null));
  if (!r) return <><NxHead title="Resumo do dia" back="/" /><NxNote>Não deu para montar o resumo agora. Tente de novo em instantes.</NxNote></>;
  const md = mood(r);
  const left = Math.max(0, r.fixed - r.paidSoFar);
  const pct = r.fixed ? Math.round((Math.min(r.paidSoFar, r.fixed) / r.fixed) * 100) : 0;
  const vs = r.vsLastWeek;
  const lines = [
    `${r.orders} pedido${r.orders === 1 ? "" : "s"} na loja${r.club.n ? `, ${r.club.n} do clube` : ""}${r.academy.n ? ` e ${r.academy.n} da Academy` : ""}.`,
    r.champion ? `O campeão do dia foi o ${r.champion.title}, ${r.champion.quantity} vendido${r.champion.quantity === 1 ? "" : "s"}.` : "",
    md === "bom" ? "Dia de onda boa." : md === "fraco" ? "Dia flat. Vale olhar as campanhas e os carrinhos." : "",
  ].filter(Boolean).join("\n");
  return (
    <>
      <NxHead title={`Resumo de ${dayName(day).toLowerCase()} 🦁`} back="/">
        <div className="row" style={{ gap: 6 }}>
          <Link className="nx-pill" href={`/resumo?d=${addDays(day, -1)}`}>‹ Dia anterior</Link>
          {day < yest && <Link className="nx-pill" href={`/resumo?d=${addDays(day, 1)}`}>Próximo ›</Link>}
        </div>
      </NxHead>
      <NxHero stats={<>
        <NxStat label={`Faturamento · ${day.slice(8)}/${day.slice(5, 7)}`} pre="R$" value={Math.round(r.net).toLocaleString("pt-BR")} sub={vs == null ? `${r.orders} pedidos pagos` : `${vs >= 0 ? "▲" : "▼"} ${Math.abs(Math.round(vs * 100))}% vs ${dayName(day).toLowerCase()} passado`} tone={vs != null && vs < 0 ? "dn" : "up"} />
        <NxStat label="Lucro" pre="R$" value={Math.round(r.profit).toLocaleString("pt-BR")} sub="antes dos custos fixos" tone={r.profit < 0 ? "dn" : "up"} />
        <NxStat label="ROAS" value={r.roas != null ? r.roas.toFixed(1).replace(".", ",") : "–"} sub={r.ads != null ? `${brl(r.ads, 0)} em anúncios de venda` : "sem gasto lido"} tone={r.roas != null && r.roas < 1.8 ? "dn" : "up"} />
      </>}>
        <NxBars items={r.hours.map((v, h) => ({ label: `${h}h`, value: v }))} ticks={6} fmt={(v) => brl(v, 0)} />
      </NxHero>
      {r.fixed > 0 && (
        <section className="nx-card" style={{ padding: 18, marginTop: 12 }}>
          <div className="nx-lab" style={{ marginBottom: 10 }}>Custos fixos de {MONTHS[Number(r.month.slice(5)) - 1]}</div>
          <NxTracks><NxTrack l={`${brl(Math.min(r.paidSoFar, r.fixed), 0)} de ${brl(r.fixed, 0)} já pagos`} r={`${pct}%`} pct={pct} /></NxTracks>
          <div className={`nx-sub ${left ? "mut" : "up"}`} style={{ marginTop: 10 }}>{left ? `Faltam ${brl(left, 0)}.${md === "bom" ? " Mais uns dias desses e o resto do mês é lucro." : ""}` : "Custos do mês pagos. Daqui pra frente é lucro."}</div>
        </section>
      )}
      <div style={{ marginTop: 12 }}><NxQuote>{lines}</NxQuote></div>
      <div style={{ marginTop: 12 }}>
        <NxDCards cols={2} items={[
          { v: r.orders ? brl(r.aov, 0) : "–", d: "Ticket médio", href: "/historico" },
          { v: r.topCoupon?.code ?? "–", d: r.topCoupon ? `Cupom que mais vendeu · ${r.topCoupon.n} pedido${r.topCoupon.n === 1 ? "" : "s"}` : "Nenhum cupom usado", href: "/atletas" },
          { v: brl(r.academy.v, 0), d: `Academy · ${r.academy.n} venda${r.academy.n === 1 ? "" : "s"}`, href: "/academy" },
          { v: brl(r.club.v, 0), d: `Clube · ${r.club.n} pagamento${r.club.n === 1 ? "" : "s"}`, href: "/clube" },
        ]} />
      </div>
      {day === yest && <div className="nx-sub mut" style={{ marginTop: 10 }}>Hoje até {new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(new Date(r.at))}: {brl(r.todaySoFar, 0)} na loja.</div>}
      <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 14 }}>
        <NxPill href="/pedidos" on>Ver pedidos</NxPill>
        <NxPill href="/campanhas">Ver campanhas</NxPill>
        <NxPill href="/historico">Comparar semana</NxPill>
      </div>
    </>
  );
}
