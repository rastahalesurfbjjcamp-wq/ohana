// Saúde da Hub: resultado da última conferência automática (a cada venda, a cada atualização e de hora em hora).
import { Header, Panel } from "@/components/ui";
import { lastHealth, type HealthStatus } from "@/lib/health";
import { brl } from "@/lib/time";
import { runHealthNow } from "../acoes6";

export const dynamic = "force-dynamic";

const COLOR: Record<HealthStatus, string> = { ok: "var(--lagoon)", aviso: "var(--sun)", falha: "var(--coral)" };
const FLAG: Record<string, string> = { ok: "ok", baixa: "warn", negativa: "warn", brinde: "warn", "sem custo": "warn" };
const fmt = (iso: string, withDay = true) =>
  new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", ...(withDay ? { day: "2-digit", month: "2-digit" } : {}), hour: "2-digit", minute: "2-digit" });

export default async function Saude() {
  const h = await lastHealth();
  const warn = h?.checks.filter((c) => c.status === "aviso").length ?? 0;
  const fail = h?.checks.filter((c) => c.status === "falha").length ?? 0;
  const okN = h?.checks.filter((c) => c.status === "ok").length ?? 0;
  const big = { font: "700 32px Geist, system-ui", letterSpacing: "-.03em", margin: "4px 0 2px" } as const;
  return (
    <>
      <Header title="Saúde da Hub" lede="Conferência automática a cada venda, a cada atualização da Hub e de hora em hora. Problema novo vira aviso no WhatsApp; o que já foi avisado não repete no mesmo dia.">
        <form action={runHealthNow}><button className="btn">Conferir agora</button></form>
      </Header>
      {!h ? (
        <Panel title="Ainda sem conferência"><div className="empty">A primeira conferência roda sozinha em alguns minutos. Ou clique em Conferir agora.</div></Panel>
      ) : (
        <>
          <div className="cols c-1-1-1" style={{ gap: 14, marginBottom: 14 }}>
            <div className="pnl" style={{ padding: 18 }}><small className="dim">Situação</small><div style={{ ...big, color: fail ? "var(--coral)" : warn ? "var(--sun)" : "var(--lagoon)" }}>{fail ? `${fail} falha${fail > 1 ? "s" : ""}` : warn ? `${warn} aviso${warn > 1 ? "s" : ""}` : "Tudo certo"}</div><small className="dim">{okN} conferência{okN === 1 ? "" : "s"} ok</small></div>
            <div className="pnl" style={{ padding: 18 }}><small className="dim">Última conferência</small><div style={big}>{fmt(h.at, false)}</div><small className="dim">{fmt(h.at)} · {h.trigger}</small></div>
            <div className="pnl" style={{ padding: 18 }}><small className="dim">Quando roda</small><div style={{ ...big, fontSize: 22 }}>Venda, atualização e de hora em hora</div><small className="dim">vendas novas são vistas a cada 5 minutos</small></div>
          </div>
          <div className="cols" style={{ gridTemplateColumns: "minmax(0,1.3fr) minmax(0,1fr)", gap: 14 }}>
            <Panel title="Conferências">
              {h.checks.map((c) => (
                <div key={c.key} style={{ display: "flex", gap: 12, padding: "11px 0", borderBottom: "1px solid var(--line2)" }}>
                  <span style={{ width: 10, height: 10, borderRadius: 99, marginTop: 6, flex: "none", background: COLOR[c.status] }} />
                  <div style={{ minWidth: 0 }}><b>{c.label}</b><div className="dim" style={{ fontSize: 13.5 }}>{c.detail}</div></div>
                </div>
              ))}
            </Panel>
            <Panel title="Margem dos últimos pedidos" sub="Venda sem frete, menos custo das peças, impostos, taxas e embalagem. Sem anúncio.">
              {h.orders.length ? (
                <div style={{ overflowX: "auto" }}>
                  <table className="tb">
                    <thead><tr><th>Pedido</th><th className="r">Venda</th><th className="r">Custo</th><th className="r">Margem</th><th></th></tr></thead>
                    <tbody>
                      {h.orders.map((o) => (
                        <tr key={o.name}><td>{o.name}<div className="dim" style={{ fontSize: 12 }}>{fmt(o.at)}</div></td><td className="r">{brl(o.sale)}</td><td className="r">{brl(o.cost)}</td><td className="r">{o.margin == null ? "–" : `${Math.round(o.margin * 100)}%`}</td><td><span className={`chip ${FLAG[o.flag] ?? "ok"}`}>{o.flag === "brinde" ? "atleta/brinde" : o.flag}</span></td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <div className="empty">Sem pedidos para mostrar.</div>}
            </Panel>
          </div>
        </>
      )}
    </>
  );
}
