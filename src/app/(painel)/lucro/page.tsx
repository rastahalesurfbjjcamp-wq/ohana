import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { NxHead, NxRow2, NxHero, NxStat, NxTracks, NxTrack, NxTabsCard, NxPanel, NxItem, NxEmpty, NxNote } from "@/components/nx";
import { db } from "@/lib/db";
import { computeMetrics } from "@/lib/report";
import { getSettings } from "@/lib/settings";
import { brl, dayRange, isoDayLocal } from "@/lib/time";

export const dynamic = "force-dynamic";

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const shift = (ym: string, n: number) => { const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const lastDay = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10);
const k = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : Math.round(v).toLocaleString("pt-BR"));
const GROUP: [string, RegExp][] = [["Equipe", /nunes|atleta|tr[aá]fego|gestor|sal[aá]rio|funcion|equipe|pro.?labore|designer|social/i], ["Estrutura", /aluguel|contab|luz|energia|internet|[aá]gua|condom|escrit|loja|seguro/i], ["Ferramentas", /site|claude|canva|shopify|app|software|sistema|dom[ií]nio|google|chatgpt|assinatura|hub/i]];
const SRC: Record<string, string> = { shopify: "Shopify", lote: "Lote", sigla: "Pela sigla", kit: "Soma do kit", regra: "Regra de custo", sem: "Sem custo" };
const pct = (r: number) => `${(r * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
const groupOf = (d: string) => GROUP.find(([, r]) => r.test(d))?.[0] ?? "Outros";

export default async function Lucro({ searchParams }: { searchParams: Promise<{ m?: string; v?: string; sel?: string }> }) {
  const sp = await searchParams;
  const today = isoDayLocal();
  const cur = today.slice(0, 7);
  const ym = sp.m && /^\d{4}-\d{2}$/.test(sp.m) && sp.m <= cur ? sp.m : cur;
  const from = `${ym}-01`;
  const to = ym === cur ? today : lastDay(ym);
  const view = sp.v === "fixos" ? "fixos" : sp.v === "estoque" ? "estoque" : sp.v === "produtos" ? "produtos" : "operacao";
  const { start } = dayRange(from), { end } = dayRange(to);
  const [s, m, extra, waba, club, acad, fixed, lots] = await Promise.all([
    getSettings(),
    computeMetrics(from, to, { monthMode: true }).catch(() => null),
    import("@/lib/adsExtra").then((x) => x.extraSpend(from, to)).catch(() => null),
    import("@/lib/waba").then((x) => x.wabaCost(from, to)).catch((e) => ({ err: String(e).replace(/^Error: /, "").slice(0, 90) })),
    db.clubEvent.aggregate({ where: { kind: { in: ["assinou", "pagou"] }, createdAt: { gte: start, lt: end } }, _sum: { value: true }, _count: true }),
    db.appSale.aggregate({ where: { source: "academy", status: "aprovado", paidAt: { gte: start, lt: end } }, _sum: { value: true }, _count: true }),
    db.cost.findMany({ where: { kind: "FIXED", OR: [{ recurring: true }, { month: ym }] }, orderBy: { amount: "desc" } }),
    db.cost.findMany({ where: { kind: "STOCK_LOT", createdAt: { gte: start, lt: end } }, orderBy: { createdAt: "desc" } }),
  ]);
  // gasto total do Meta (todas as campanhas) e lançamentos manuais do mês (Google/TikTok enquanto não conectam)
  const [metaAll, vars] = await Promise.all([
    import("@/lib/meta").then((x) => x.metaSpend(from, to)).catch(() => null),
    db.cost.findMany({ where: { kind: "VARIABLE", month: ym } }).catch(() => []),
  ]);
  // comissões de atletas, influenciadores e embaixadores (livro de comissões do mês)
  const earn = await db.partnerEarning.findMany({ where: { month: ym }, select: { kind: true, key: true, amountCents: true } }).catch(() => []);
  const commV = earn.filter((e) => e.kind === "venda" || e.kind === "estorno").reduce((a, e) => a + e.amountCents, 0) / 100;
  const bonusV = earn.filter((e) => e.kind === "bonus" || (e.kind === "ajuste" && !e.key.startsWith("fixo:"))).reduce((a, e) => a + e.amountCents, 0) / 100;
  const fixoParc = earn.filter((e) => e.key.startsWith("fixo:")).reduce((a, e) => a + e.amountCents, 0) / 100;
  if (!m) return <><NxHead title="Lucro líquido" /><NxNote>Não deu para ler os números da loja agora. Confira a Shopify em Integrações.</NxNote></>;

  const clubV = club._sum.value ?? 0, acadV = acad._sum.value ?? 0;
  const revenue = m.net + clubV + acadV;
  const rate = s.costs.taxRate + s.costs.paymentFeeRate;
  const taxes = m.taxesFees + (clubV + acadV) * rate; // clube e academy também pagam imposto e taxa da Appmax
  const gApi = extra?.google ?? 0, tApi = extra?.tiktok ?? 0;
  const metaVendas = Math.max(0, (m.ads ?? 0) - gApi - tApi);
  const meta = metaAll ?? metaVendas;
  const manual = (re: RegExp) => vars.filter((c) => re.test(c.description)).reduce((a, c) => a + Number(c.amount), 0);
  const gMan = manual(/google/i), tMan = manual(/tik ?tok/i);
  // enquanto a integração não traz o gasto, vale o valor lançado à mão
  const google = gApi || gMan, tiktok = tApi || tMan;
  const otherVars = vars.filter((c) => !/google|tik ?tok/i.test(c.description)).reduce((a, c) => a + Number(c.amount), 0);
  const wabaErr = waba && "err" in waba ? waba.err : null;
  const wc = waba && !("err" in waba) ? waba : null;
  const api = wc?.total ?? 0;
  type L = { k: string; t: string; sub: string; v: number; tag: string };
  const lines: L[] = [
    { k: "prod", t: "Produtos", sub: m.missingCost.length ? `custo das peças · ${m.missingCost.length} sem custo cadastrado` : "custo das peças vendidas", v: m.cogs, tag: "Custo" },
    { k: "tax", t: "Impostos", sub: `${pct(s.costs.taxRate)} sobre loja, clube e academy`, v: taxes * (rate ? s.costs.taxRate / rate : 0), tag: "Imposto" },
    { k: "fee", t: "Taxas do pagamento", sub: `${pct(s.costs.paymentFeeRate)} em média (Pix e cartão da Appmax)`, v: taxes * (rate ? s.costs.paymentFeeRate / rate : 0), tag: "Taxa" },
    { k: "emb", t: "Embalagem", sub: `${brl(s.costs.packagingPerItem)} por peça`, v: m.packaging, tag: "Custo" },
    { k: "meta", t: "Meta Ads", sub: metaAll != null ? `todas as campanhas · vendas ${brl(metaVendas, 0)}` : "só campanhas de venda", v: meta, tag: "Anúncio" },
    { k: "google", t: "Google Ads", sub: gApi ? "pela integração" : gMan ? "lançado à mão até conectar" : "conecte em Integrações", v: google, tag: "Anúncio" },
    { k: "tiktok", t: "TikTok Ads", sub: tApi ? "pela integração" : tMan ? "lançado à mão até conectar" : "conecte em Integrações", v: tiktok, tag: "Anúncio" },
    { k: "api", t: "WhatsApp API", sub: wc ? `disparos e recuperação ${brl(wc.marketing, 0)} · avisos ${brl(wc.utility + wc.other, 0)}` : wabaErr ? `não deu para ler: ${wabaErr}` : "conecte o Meta em Integrações", v: api, tag: "API" },
    { k: "com", t: "Comissões de parceiros", sub: `atletas, influenciadores e embaixadores pelo cupom${bonusV ? ` · bônus ${brl(bonusV, 0)}` : ""}${fixoParc ? ` · fixo dos atletas ${brl(fixoParc, 0)} fica nos custos fixos` : ""}`, v: commV + bonusV, tag: "Comissão" },
    ...(otherVars ? [{ k: "var", t: "Outros custos do mês", sub: "lançados em Custos e impostos", v: otherVars, tag: "Custo" }] : []),
  ];
  const op = revenue - lines.reduce((a, l) => a + l.v, 0);
  const fx = fixed.reduce((a, c) => a + Number(c.amount), 0);
  const net = op - fx;
  const pc = (v: number) => (revenue ? Math.round((v / revenue) * 100) : 0);
  const groups = new Map<string, number>();
  for (const c of fixed) groups.set(groupOf(c.description), (groups.get(groupOf(c.description)) ?? 0) + Number(c.amount));
  const gl = [...groups.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const q = (o: Record<string, string>) => { const u = new URLSearchParams(); if (ym !== cur) u.set("m", ym); if (view !== "operacao") u.set("v", view); for (const [a, b] of Object.entries(o)) { if (b) u.set(a, b); else u.delete(a); } const t = u.toString(); return t ? `/lucro?${t}` : "/lucro"; };
  const label = `${MONTHS[Number(ym.slice(5)) - 1]}${ym.slice(0, 4) !== today.slice(0, 4) ? ` de ${ym.slice(0, 4)}` : ""}`;

  // estoque: quanto tem parado em peças (custo) e o que entrou no mês
  let stockV = 0, stockN = 0;
  if (view === "estoque") {
    const prods = await import("@/lib/store").then((x) => x.products()).catch(() => []);
    for (const p of prods) if (!p.bundle) for (const v of p.variants) if (v.stock > 0) { stockN += v.stock; stockV += v.stock * (v.unitCost ?? 0); }
  }

  return (
    <>
      <NxHead title="Lucro líquido">
        <div className="row" style={{ gap: 6 }}>
          <Link className="nx-ic" href={q({ m: shift(ym, -1) })} aria-label="Mês anterior"><ChevronLeft size={17} /></Link>
          <span className="nx-pill on" style={{ textTransform: "capitalize" }}>{label}</span>
          {ym < cur && <Link className="nx-ic" href={q({ m: shift(ym, 1) === cur ? "" : shift(ym, 1) })} aria-label="Próximo mês"><ChevronRight size={17} /></Link>}
        </div>
      </NxHead>
      <NxRow2>
        <NxHero stats={<>
          <NxStat label={`Faturamento · ${label}`} pre="R$" value={Math.round(revenue).toLocaleString("pt-BR")} sub={`loja ${k(m.net)} · clube ${k(clubV)} · academy ${k(acadV)}`} />
          <NxStat label="Lucro da operação" pre="R$" value={Math.round(op).toLocaleString("pt-BR")} sub={`margem de ${pc(op)}% · antes dos fixos`} tone={op < 0 ? "dn" : "up"} />
          <NxStat label="Lucro líquido" pre="R$" value={Math.round(net).toLocaleString("pt-BR")} sub={`margem de ${pc(net)}% · já sem os fixos`} tone={net < 0 ? "dn" : "up"} />
        </>}>
          <NxTracks>
            {lines.filter((l) => l.v > 0).map((l) => <NxTrack key={l.k} l={`${l.t} · ${brl(l.v, 0)}`} r={`${pc(l.v)}%`} pct={pc(l.v) * 3} />)}
            {fx > 0 && <NxTrack l={`Custos fixos · ${brl(fx, 0)}`} r={`${pc(fx)}%`} pct={pc(fx) * 3} />}
          </NxTracks>
        </NxHero>
        <NxTabsCard title="Custos fixos · mês inteiro" pre="R$" value={Math.round(fx).toLocaleString("pt-BR")} chip={`${fixed.length} lançado${fixed.length === 1 ? "" : "s"}`}
          tabs={gl.length ? gl.map(([g, v], i) => ({ top: brl(v, 0), label: g, href: q({ v: "fixos" }), on: i === 0 })) : [{ top: "–", label: "Nenhum" }]}
          button={{ label: "Editar custos fixos", href: "/custos" }} />
      </NxRow2>
      <div style={{ height: 14 }} />
      <NxPanel title={view === "fixos" ? "Custos fixos do mês" : view === "estoque" ? "Estoque" : view === "produtos" ? "Custo de cada produto" : "Para onde foi o dinheiro"}
        tabs={[{ label: "Operação", count: lines.length, href: q({ v: "" }), on: view === "operacao" }, { label: "Produtos", count: m.costLines.length, href: q({ v: "produtos" }), on: view === "produtos" }, { label: "Custos fixos", count: fixed.length, href: q({ v: "fixos" }), on: view === "fixos" }, { label: "Estoque", href: q({ v: "estoque" }), on: view === "estoque" }]}
        list={view === "operacao" ? (<>
          <NxItem href={q({})} name="Faturamento" title="Faturamento" sub={`loja ${brl(m.net, 0)} · clube ${brl(clubV, 0)} · academy ${brl(acadV, 0)} · só pagos`} status="Entrada" ok value={brl(revenue, 0)} on />
          {lines.map((l) => <NxItem key={l.k} href={q({})} name={l.t} title={l.t} sub={l.sub} status={l.tag} value={l.v ? `- ${brl(l.v, 0)}` : brl(0, 0)} />)}
          <NxItem href={q({})} name="Lucro" title="Lucro da operação" sub="o que sobra antes dos fixos" status={`${pc(op)}%`} ok={op >= 0} value={brl(op, 0)} />
          <NxItem href={q({ v: "fixos" })} name="Fixos" title="Custos fixos do mês" sub="mês inteiro, nunca proporcional" status="Fixo" value={`- ${brl(fx, 0)}`} />
          <NxItem href={q({})} name="Liquido" title="Lucro líquido" sub="quanto de fato sobrou" status={`${pc(net)}%`} ok={net >= 0} value={brl(net, 0)} />
        </>) : view === "produtos" ? (<>
          <NxItem href={q({})} name="Total" title="Custo das peças vendidas" sub={`${m.costLines.reduce((a, l) => a + l.quantity, 0)} peças · bate com a linha Produtos`} status="Total" value={brl(m.cogs, 0)} on />
          {[...m.costLines].sort((a, b) => b.total - a.total || b.quantity - a.quantity).map((l) => (
            <NxItem key={l.title} href={q({})} name={l.title} title={l.title} sub={l.unit == null ? `${l.quantity} peça${l.quantity === 1 ? "" : "s"} · sem custo cadastrado` : `${l.quantity} peça${l.quantity === 1 ? "" : "s"} × ${brl(l.unit)} · vendeu ${brl(l.revenue, 0)}`} status={SRC[l.src]} ok={l.src === "shopify" || l.src === "lote" || l.src === "regra"} value={l.unit == null ? "–" : `- ${brl(l.total, 0)}`} />
          ))}
        </>) : view === "fixos" ? (fixed.length ? fixed.map((c) => (
          <NxItem key={c.id} href="/custos" name={c.description} title={c.description} sub={`${groupOf(c.description)} · ${c.recurring ? "todo mês" : "só este mês"}`} status={`${pc(Number(c.amount))}%`} value={`- ${brl(Number(c.amount), 0)}`} />
        )) : <NxEmpty>Nenhum custo fixo lançado. Adicione em Custos e impostos.</NxEmpty>) : (<>
          <NxItem href="/estoque" name="Estoque" title="Parado em peças" sub={`${stockN.toLocaleString("pt-BR")} peças na loja, pelo custo`} status="Estoque" ok value={brl(stockV, 0)} on />
          <NxItem href="/custos" name="Compras" title={`Compras de estoque em ${MONTHS[Number(ym.slice(5)) - 1]}`} sub="lotes lançados no mês · não sai do lucro de novo, o custo entra quando a peça vende" status={`${lots.length} lote${lots.length === 1 ? "" : "s"}`} value={brl(lots.reduce((a, c) => a + Number(c.amount), 0), 0)} />
          {lots.slice(0, 12).map((c) => <NxItem key={c.id} href="/custos" name={c.description} title={c.description} sub={`${c.units ?? "?"} peças · ${c.unitCost != null ? brl(Number(c.unitCost)) : "–"} cada`} value={brl(Number(c.amount), 0)} />)}
        </>)} />
      {ym === cur && <div className="nx-sub mut" style={{ marginTop: 10 }}>Mês em andamento: o faturamento vai até hoje e os custos fixos já entram inteiros.</div>}
    </>
  );
}
