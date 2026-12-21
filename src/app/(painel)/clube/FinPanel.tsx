// Financeiro do club: o que já foi liberado pela Appmax, o que falta liberar e o resumo do mês.
// A Appmax não informa o saldo separado (a conta é a mesma da Virtual Academy), então o Hub calcula
// pelas mensalidades que ele mesmo registrou, com a taxa e o prazo de liberação configurados aqui.
import Link from "next/link";
import { X } from "lucide-react";
import { Panel } from "@/components/ui";
import { db } from "@/lib/db";
import { brl, isoDayLocal } from "@/lib/time";
import { isActiveAt } from "@/lib/club";
import { reconcileClub, saveClubFin } from "../acoes6";
import type { Settings } from "@/lib/settings";

type Club = Settings["club"];
const monthStart = (iso: string) => new Date(`${iso.slice(0, 7)}-01T03:00:00Z`);

export async function FinPanel({ c }: { c: Club }) {
  const now = new Date();
  const thisM = monthStart(isoDayLocal(now));
  const prevM = monthStart(isoDayLocal(new Date(thisM.getTime() - 864e5)));
  const conf = (await db.setting.findUnique({ where: { key: "_club_reconcile" } }))?.value as { at: string; conferidos: number; corrigidos: string[]; erros: number; canceladosNaAppmax: string[]; status?: Record<string, number> } | undefined;
  const [pays, members, monthEv] = await Promise.all([
    db.clubEvent.findMany({ where: { kind: { in: ["assinou", "pagou"] }, value: { gt: 0 }, createdAt: { gte: new Date(now.getTime() - 400 * 864e5) } }, orderBy: { createdAt: "desc" }, include: { member: { select: { name: true, referredById: true } } } }),
    db.clubMember.findMany({ select: { id: true, status: true, paidUntil: true, fee: true, courtesy: true, nextChargeAt: true } }),
    db.clubEvent.findMany({ where: { kind: { in: ["pagou", "falhou", "cancelou"] }, createdAt: { gte: thisM } }, select: { kind: true, memberId: true } }),
  ]);
  // cobranças em dobro: dois pagamentos de assinatura do mesmo CPF em até 3 dias
  const cks = await db.clubCheckout.findMany({ where: { status: "pago" }, orderBy: { createdAt: "asc" }, select: { cpf: true, name: true, orderId: true, createdAt: true } });
  const dup: { name: string; orders: number[]; at: Date }[] = [];
  const byCpf = new Map<string, typeof cks>();
  for (const k of cks) byCpf.set(k.cpf, [...(byCpf.get(k.cpf) ?? []), k]);
  for (const list of byCpf.values()) for (let i = 1; i < list.length; i++) if (list[i].createdAt.getTime() - list[i - 1].createdAt.getTime() < 3 * 864e5) dup.push({ name: list[i].name, orders: [list[i - 1].orderId ?? 0, list[i].orderId ?? 0], at: list[i].createdAt });
  const rows = pays.map((p) => {
    const gross = p.value ?? 0;
    const fee = (gross * c.finFeePct) / 100;
    const aff = p.member.referredById ? (gross * c.affiliatePct) / 100 : 0;
    const at = new Date(p.createdAt.getTime() + c.finReleaseDays * 864e5);
    return { id: p.id, date: p.createdAt, name: p.member.name, gross, fee, aff, net: gross - fee - aff, at, free: at <= now };
  });
  const avail = rows.filter((r) => r.free).reduce((a, r) => a + r.net, 0);
  const pend = rows.filter((r) => !r.free);
  const pendSum = pend.reduce((a, r) => a + r.net, 0);
  const next = [...pend].sort((a, b) => a.at.getTime() - b.at.getTime())[0];
  const nextSum = next ? pend.filter((r) => isoDayLocal(r.at) === isoDayLocal(next.at)).reduce((a, r) => a + r.net, 0) : 0;
  const revThis = rows.filter((r) => r.date >= thisM).reduce((a, r) => a + r.gross, 0);
  const revPrev = rows.filter((r) => r.date >= prevM && r.date < thisM).reduce((a, r) => a + r.gross, 0);
  const delta = revPrev ? Math.round(((revThis - revPrev) / revPrev) * 100) : null;
  const active = members.filter((m) => !m.courtesy && isActiveAt(m, now, c.graceDays));
  const mrr = active.reduce((a, m) => a + (m.fee || c.fee), 0);
  const in7 = active.filter((m) => m.nextChargeAt && m.nextChargeAt.getTime() >= now.getTime() && m.nextChargeAt.getTime() < now.getTime() + 7 * 864e5);
  const uniq = (k: string) => new Set(monthEv.filter((e) => e.kind === k).map((e) => e.memberId)).size;
  const fmt = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
  const mName = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", month: "long" });
  const n2 = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const big = { font: "700 30px Geist, system-ui", letterSpacing: "-.03em", margin: "4px 0 2px" } as const;
  const line = { display: "flex", justifyContent: "space-between", padding: "9px 0", borderBottom: "1px solid var(--line2)" } as const;

  return (
    <Panel title="Financeiro do club" sub="Só as mensalidades do club, pagas pela Appmax" right={<Link className="menu-b" href="/clube" aria-label="Fechar"><X size={16} /></Link>}>
      <div className="cols c-1-1-1" style={{ gap: 14 }}>
        <div className="pnl" style={{ padding: 18 }}><small className="dim">Disponível</small><div style={{ ...big, color: "var(--lagoon)" }}>{brl(avail)}</div><small className="dim">já liberado, sem a taxa e a comissão de indicação</small></div>
        <div className="pnl" style={{ padding: 18 }}><small className="dim">A liberar</small><div style={big}>{brl(pendSum)}</div><small className="dim">{next ? `próxima liberação: ${brl(nextSum)} em ${fmt.format(next.at)}` : "nada esperando liberação"}</small></div>
        <div className="pnl" style={{ padding: 18 }}><small className="dim">Receita de {mName.format(now)}</small><div style={big}>{brl(revThis)}</div><small className="dim">{delta == null ? "sem receita no mês passado para comparar" : `${delta >= 0 ? "+" : ""}${delta}% em relação ao mês passado`}</small></div>
      </div>
      <div className="cols" style={{ gridTemplateColumns: "minmax(0,1.5fr) minmax(0,1fr)", gap: 14, marginTop: 14 }}>
        <div className="pnl" style={{ padding: 18 }}>
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
            <b>Pagamentos</b>
            <form action={saveClubFin} className="row" style={{ gap: 6, alignItems: "center", fontSize: 13 }}>
              <span className="dim">Taxa</span><input className="in" name="finFeePct" defaultValue={String(c.finFeePct).replace(".", ",")} style={{ width: 70 }} /><span className="dim">%</span>
              <span className="dim">Libera em</span><input className="in" name="finReleaseDays" defaultValue={c.finReleaseDays} style={{ width: 56 }} /><span className="dim">dias</span>
              <button className="btn sm">Salvar</button>
            </form>
          </div>
          {rows.length ? (
            <div style={{ overflowX: "auto", maxHeight: 420 }}>
              <table className="tb">
                <thead><tr><th>Data</th><th>Membro</th><th className="r">Bruto</th><th className="r">Taxa</th><th className="r">Indicação</th><th className="r">Líquido</th><th>Situação</th></tr></thead>
                <tbody>
                  {rows.slice(0, 80).map((r) => (
                    <tr key={r.id}>
                      <td>{fmt.format(r.date)}</td><td>{r.name}</td><td className="r">{n2(r.gross)}</td><td className="r dim">-{n2(r.fee)}</td><td className="r dim">{r.aff ? `-${n2(r.aff)}` : "–"}</td><td className="r"><b>{n2(r.net)}</b></td>
                      <td><span className={`chip ${r.free ? "ok" : "warn"}`}>{r.free ? "liberado" : `libera ${fmt.format(r.at)}`}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <div className="dim" style={{ padding: "12px 0" }}>Nenhuma mensalidade paga pela Appmax ainda.</div>}
        </div>
        <div className="pnl" style={{ padding: 18 }}>
          <b>Resumo do mês</b>
          <div style={line}><span className="dim">Mensalidade recorrente</span><b>{brl(mrr)} <span className="dim">({active.length} em dia)</span></b></div>
          <div style={line}><span className="dim">Cobram nos próximos 7 dias</span><b>{in7.length} · {brl(in7.reduce((a, m) => a + (m.fee || c.fee), 0))}</b></div>
          <div style={line}><span className="dim">Renovaram</span><b style={{ color: "var(--lagoon)" }}>{uniq("pagou")}</b></div>
          <div style={line}><span className="dim">Cobrança falhou</span><b style={{ color: "var(--sun)" }}>{uniq("falhou")}</b></div>
          <div style={{ ...line, borderBottom: 0 }}><span className="dim">Cancelaram</span><b style={{ color: "var(--coral)" }}>{uniq("cancelou")}</b></div>
          {dup.length > 0 && (
            <div style={{ marginTop: 14, padding: 12, borderRadius: 12, background: "color-mix(in srgb, var(--sun) 12%, transparent)" }}>
              <b style={{ color: "var(--sun)" }}>Cobranças em dobro ({dup.length})</b>
              <p className="dim" style={{ fontSize: 12.5, margin: "4px 0 6px" }}>Mesma pessoa pagou a assinatura duas vezes. Cancele a assinatura repetida e devolva o valor na Appmax.</p>
              {dup.map((d, i) => <div key={i} style={{ fontSize: 13 }}>{d.name} · pedidos {d.orders.join(" e ")} · {fmt.format(d.at)}</div>)}
            </div>
          )}
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--line2)" }}>
            <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <b>Conferência com a Appmax</b>
              <form action={reconcileClub}><button className="btn sm">Conferir agora</button></form>
            </div>
            <p className="dim" style={{ fontSize: 12.5, marginTop: 6 }}>Todo dia de manhã o Hub compara cada assinatura com a Appmax. Se a Appmax cobrou e o aviso não chegou, o pagamento é registrado aqui.</p>
            {conf && (
              <p style={{ fontSize: 12.5, marginTop: 6 }}>
                Última: {new Date(conf.at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} · {conf.conferidos} conferidas
                {conf.corrigidos.length ? <> · <b style={{ color: "var(--lagoon)" }}>corrigidos: {conf.corrigidos.join(", ")}</b></> : " · tudo batendo"}
                {conf.canceladosNaAppmax.length ? <> · <b style={{ color: "var(--sun)" }}>cancelada na Appmax e ativa aqui: {conf.canceladosNaAppmax.join(", ")}</b></> : null}
                {conf.status ? <span className="dim"> · situação na Appmax: {Object.entries(conf.status).map(([k, v]) => `${k} ${v}`).join(", ")}</span> : null}
                {conf.erros ? <> · <span style={{ color: "var(--coral)" }}>{conf.erros} sem resposta da Appmax</span></> : null}
              </p>
            )}
          </div>
          <p className="dim" style={{ fontSize: 12, marginTop: 10 }}>A Appmax não mostra o saldo separado do club, porque a conta é a mesma da Virtual Academy. Por isso o saldo é calculado aqui, pela taxa e pelo prazo ao lado, e não desconta saques já feitos.</p>
        </div>
      </div>
    </Panel>
  );
}
