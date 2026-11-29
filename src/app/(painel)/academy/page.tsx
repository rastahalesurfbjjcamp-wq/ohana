import Link from "next/link";
import { MessageCircle, Settings2, X } from "lucide-react";
import { NxHead, NxRow2, NxHero, NxStat, NxBars, NxTabsCard, NxPanel, NxItem, NxEmpty, NxDHead, NxDNum, NxDText, NxWho, NxDCards, NxDFoot, NxBtn, NxNote } from "@/components/nx";
import { WaPhone, waHref } from "@/components/WaPhone";
import { db } from "@/lib/db";
import { academyKeywords } from "@/lib/appSale";
import { addDays, brl, dayRange, isoDayLocal } from "@/lib/time";
import { saveAcademyKeys } from "./actions";

export const dynamic = "force-dynamic";

const ST: Record<string, [string, boolean]> = { aprovado: ["Aprovado", true], recusado: ["Recusado", false], pendente: ["Aguardando", false], estornado: ["Estornado", false] };
const fmt = (d: Date) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(d);

export default async function Academy({ searchParams }: { searchParams: Promise<{ t?: string; sel?: string; cfg?: string; ok?: string }> }) {
  const sp = await searchParams;
  const today = isoDayLocal();
  const from = addDays(today, -29);
  const { start } = dayRange(from);
  const tab = sp.t === "recusado" ? "recusado" : sp.t === "todas" ? "todas" : "aprovado";
  const [all, keys, log] = await Promise.all([
    db.appSale.findMany({ where: { source: "academy", createdAt: { gte: start } }, orderBy: { createdAt: "desc" }, take: 500 }),
    academyKeywords(),
    db.setting.findUnique({ where: { key: "_appmax_log" } }),
  ]);
  const ok = all.filter((s) => s.status === "aprovado");
  const ref = all.filter((s) => s.status === "recusado");
  const list = tab === "todas" ? all : all.filter((s) => s.status === tab);
  const cur = list.find((s) => s.id === sp.sel) ?? list[0];
  const total = ok.reduce((a, s) => a + s.value, 0);
  const todayStart = dayRange(today).start;
  const okToday = ok.filter((s) => (s.paidAt ?? s.createdAt) >= todayStart);
  const anual = ok.filter((s) => s.plan === "anual" && !s.renewal).length;
  const mensal = ok.filter((s) => s.plan !== "anual" && !s.renewal).length;
  const days = Array.from({ length: 30 }, (_, i) => addDays(from, i));
  const bars = days.map((d) => ({ label: `${d.slice(8)}/${d.slice(5, 7)}`, value: ok.filter((s) => isoDayLocal(s.paidAt ?? s.createdAt) === d).reduce((a, s) => a + s.value, 0) }));
  const q = (o: Record<string, string>) => { const u = new URLSearchParams(); if (tab !== "aprovado") u.set("t", tab); for (const [k, v] of Object.entries(o)) { if (v) u.set(k, v); else u.delete(k); } const s = u.toString(); return s ? `/academy?${s}` : "/academy"; };
  const events = ((log?.value as { at: string; ev: string; r: string }[] | undefined) ?? []).slice(0, 8);

  return (
    <>
      <NxHead title="Virtual Academy 🥋"><Link className="nx-ic" href={sp.cfg ? "/academy" : "/academy?cfg=1"} aria-label="Ajustes"><Settings2 size={17} /></Link></NxHead>
      {sp.cfg && (
        <section className="pnl" style={{ padding: 22, marginBottom: 14 }}>
          <div className="row" style={{ justifyContent: "flex-end", marginBottom: -28 }}><Link className="menu-b" href="/academy" aria-label="Fechar"><X size={16} /></Link></div>
          <form action={saveAcademyKeys} className="stack">
            <div><h3 style={{ fontSize: 15 }}>Como o Hub reconhece uma venda da Academy</h3><p className="mut" style={{ fontSize: 13, marginTop: 4 }}>A Appmax é a mesma do clube e da loja. Pedido com uma destas palavras no nome ou SKU do produto conta como Academy.</p></div>
            {sp.ok && <div className="ok">Salvo.</div>}
            <div className="field"><label htmlFor="ak">Palavras (separadas por vírgula)</label><input id="ak" className="in" name="keywords" defaultValue={keys.join(", ")} /></div>
            <div><b style={{ fontSize: 13 }}>Últimos avisos da Appmax</b>
              {events.length ? <table className="tb" style={{ marginTop: 6 }}><tbody>{events.map((e, i) => <tr key={i}><td className="dim" style={{ whiteSpace: "nowrap" }}>{fmt(new Date(e.at))}</td><td>{e.ev}</td><td className="dim">{e.r}</td></tr>)}</tbody></table> : <p className="dim" style={{ fontSize: 12.5, marginTop: 4 }}>Nenhum aviso recebido ainda.</p>}
            </div>
            <div><button className="btn pri" type="submit">Salvar</button></div>
          </form>
        </section>
      )}
      <NxRow2>
        <NxHero stats={<>
          <NxStat label="Faturamento · 30 dias" pre="R$" value={Math.round(total).toLocaleString("pt-BR")} sub={`${ok.length} venda${ok.length === 1 ? "" : "s"} aprovada${ok.length === 1 ? "" : "s"}`} />
          <NxStat label="Assinaturas novas" value={String(mensal + anual)} sub={`${mensal} mensal · ${anual} anual`} tone="up" />
          <NxStat label="Hoje" pre="R$" value={Math.round(okToday.reduce((a, s) => a + s.value, 0)).toLocaleString("pt-BR")} sub={`${okToday.length} venda${okToday.length === 1 ? "" : "s"} · ${ref.filter((s) => s.createdAt >= todayStart).length} recusada(s)`} tone="up" />
        </>}>
          {ok.length ? <NxBars items={bars} fmt={(v) => brl(v, 0)} /> : <NxNote>Nenhuma venda da Academy nos últimos 30 dias. Elas aparecem aqui quando a Appmax avisar.</NxNote>}
        </NxHero>
        <NxTabsCard title="Ticket médio" pre="R$" value={ok.length ? Math.round(total / ok.length).toLocaleString("pt-BR") : "–"} chip={`${ref.length} recusada${ref.length === 1 ? "" : "s"}`}
          tabs={[{ top: ok.length, label: "Aprovadas", href: q({ t: "", sel: "" }), on: tab === "aprovado" }, { top: ref.length, label: "Recusadas", href: q({ t: "recusado", sel: "" }), on: tab === "recusado" }, { top: all.length, label: "Todas", href: q({ t: "todas", sel: "" }), on: tab === "todas" }]} />
      </NxRow2>
      <div style={{ height: 14 }} />
      <NxPanel title="Vendas da Academy"
        list={list.length ? list.slice(0, 40).map((s) => (
          <NxItem key={s.id} href={q({ sel: s.id })} name={s.name ?? "Aluno"} title={s.name ?? "Aluno"} sub={`${s.plan === "anual" ? "Anual" : "Mensal"}${s.renewal ? " · renovação" : ""} · ${fmt(s.paidAt ?? s.createdAt)}`} status={ST[s.status]?.[0] ?? s.status} ok={ST[s.status]?.[1]} value={brl(s.value, s.value % 1 ? 2 : 0)} on={cur?.id === s.id} />
        )) : <NxEmpty>Nada por aqui ainda.</NxEmpty>}
        detail={!cur ? <NxEmpty>Escolha uma venda da lista.</NxEmpty> : (<>
          <NxDHead cols={[
            { label: "Plano", node: <NxDNum chip={ST[cur.status]?.[0] ?? cur.status}>{cur.plan === "anual" ? "Anual" : "Mensal"}</NxDNum> },
            { label: "Pagamento", node: <NxDText>{cur.method === "pix" ? "Pix" : cur.method === "boleto" ? "Boleto" : "Cartão"}{cur.reason ? ` · ${cur.reason}` : ""}</NxDText> },
            { label: "Aluno", node: <NxWho name={cur.name ?? "Aluno"} sub={cur.phone ? <WaPhone phone={cur.phone} /> : cur.email ?? ""} /> },
          ]} />
          <NxDCards cols={3} items={[
            { v: brl(cur.value, 2), d: "Valor" },
            { v: cur.plan === "anual" ? brl(cur.value / 12, 2) : brl(cur.value, 2), d: "Por mês" },
            { v: `#${cur.orderId}`, d: cur.product ?? "Pedido na Appmax" },
          ]} />
          <NxDFoot vals={[{ l: "Total", v: brl(cur.value, 2) }]}>
            {cur.phone && <NxBtn href={waHref(cur.phone)} target="_blank"><MessageCircle size={16} /></NxBtn>}
          </NxDFoot>
        </>)} />
    </>
  );
}
