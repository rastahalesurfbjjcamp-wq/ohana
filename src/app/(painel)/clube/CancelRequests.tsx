// Pedidos de cancelamento que os membros mandaram pela área do membro, com a conta da regra de permanência
import { Panel } from "@/components/ui";
import { cancelCheck, openRequests } from "@/lib/clubCancel";
import { approveCancel, refuseCancel } from "../acoes6";

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const when = (d: Date) => d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" });
const months = (d: Date) => Math.max(0, Math.floor((Date.now() - d.getTime()) / (30 * 864e5)));

export async function CancelRequests({ fee, club }: { fee: number; club: string }) {
  const reqs = await openRequests().catch(() => []);
  if (!reqs.length) return null;
  const rows = await Promise.all(reqs.map(async (r) => ({ ...r, chk: await cancelCheck(r.m, fee) })));
  return (
    <Panel title="Pedidos de cancelamento" sub={`${rows.length} esperando sua resposta`}>
      <div className="stack" style={{ gap: 10 }}>
        {rows.map(({ ev, m, chk }) => {
          const first = m.name.split(" ")[0];
          const wa = (m.phone ?? "").replace(/\D/g, "");
          const cobranca = `Oi, ${first}! Recebemos seu pedido de cancelamento do ${club}. ${chk.text} Assim que o pagamento cair, a gente cancela por aqui.`;
          return (
            <div key={ev.id} style={{ border: "1px solid var(--line2)", borderRadius: 12, padding: 12, display: "grid", gap: 8 }}>
              <div className="row" style={{ justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <b>{m.name}</b>
                <span className="dim" style={{ fontSize: 12.5 }}>pedido em {when(ev.createdAt)} · membro há {months(m.joinedAt)} {months(m.joinedAt) === 1 ? "mês" : "meses"}</span>
              </div>
              <span className={chk.ok ? "chip ok" : "chip warn"} style={{ justifySelf: "start" }}>{chk.tag}</span>
              <p className="dim" style={{ fontSize: 13, margin: 0 }}>{chk.text} Motivo: {ev.text}</p>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                {!chk.ok && wa && <a className="btn sm" href={`https://wa.me/${wa}?text=${encodeURIComponent(cobranca)}`} target="_blank" rel="noopener">Mandar cobrança{chk.owe ? ` de ${brl(chk.owe)}` : ""} no WhatsApp</a>}
                <form action={approveCancel}><input type="hidden" name="id" value={m.id} /><button className={chk.ok ? "btn pri sm" : "btn sm"} type="submit">{chk.ok ? "Aprovar e cancelar" : "Cancelar assim mesmo"}</button></form>
                <form action={refuseCancel}><input type="hidden" name="id" value={m.id} /><button className="btn ghost sm" type="submit">Recusar</button></form>
              </div>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
