// Brindes e atletas: pedidos pagos de R$ 0 (atleta, influenciador, brinde). Ficam fora do faturamento e do lucro,
// mas as peças custam: aqui aparece quanto saiu em produto, pedido por pedido.
import { Gift, Package, Shirt } from "lucide-react";
import { DateRange } from "@/components/DateRange";
import { ErrorNote, Header, Panel } from "@/components/ui";
import { resolvePeriod } from "@/lib/periods";
import { costResolver } from "@/lib/report";
import { salesBetween } from "@/lib/shopify";
import { brl, dayRange } from "@/lib/time";

export const dynamic = "force-dynamic";

const fmt = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default async function Brindes({ searchParams }: { searchParams: Promise<{ p?: string; de?: string; ate?: string }> }) {
  const { p, de, ate } = await searchParams;
  const period = resolvePeriod(p, "mes", de, ate);
  let rows: { name: string; createdAt: string; pieces: number; cost: number; missing: number; items: string }[] = [];
  let error: unknown = null;
  try {
    const [sales, resolve] = await Promise.all([salesBetween(dayRange(period.from).start, dayRange(period.to).end), costResolver()]);
    rows = (sales.giveaways?.detail ?? []).map((o) => {
      let cost = 0, pieces = 0, missing = 0;
      for (const l of o.lines) {
        const c = resolve(l.title, l.unitCost);
        pieces += l.quantity;
        if (c == null) missing += l.quantity; else cost += c * l.quantity;
      }
      return { name: o.name, createdAt: o.createdAt, pieces, cost, missing, items: o.lines.map((l) => `${l.quantity}x ${l.title}`).join(", ") };
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (e) {
    error = e;
  }
  const total = rows.reduce((a, r) => a + r.cost, 0);
  const pieces = rows.reduce((a, r) => a + r.pieces, 0);
  return (
    <>
      <Header title="Brindes e atletas" lede="Pedidos de R$ 0 para atletas, influenciadores e brindes. Não entram no faturamento nem no lucro, mas aqui você vê quanto saiu em peça.">
        <DateRange current={period.key} from={period.from} to={period.to} label={period.label} />
      </Header>
      {error ? <ErrorNote error={error} /> : null}
      <div className="cols" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", marginBottom: 18 }}>
        <div className="ks"><small><Gift size={14} /> Custo em peças</small><b>{brl(total, 0)}</b><span className="dim">{period.label}</span></div>
        <div className="ks"><small><Package size={14} /> Pedidos</small><b>{rows.length}</b><span className="dim">de R$ 0</span></div>
        <div className="ks"><small><Shirt size={14} /> Peças</small><b>{pieces}</b><span className="dim">{rows.length ? `média de ${brl(total / rows.length, 0)} por pedido` : "nenhuma no período"}</span></div>
      </div>
      <Panel title="Pedidos" sub="custo pela mesma regra do lucro (lote, regra ou custo da Shopify)">
        {rows.length ? (
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead><tr><th>Pedido</th><th>Data</th><th>Peças</th><th>Custo</th><th>Itens</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.name}>
                    <td><b>{r.name}</b></td>
                    <td>{r.createdAt ? fmt(r.createdAt) : "–"}</td>
                    <td>{r.pieces}</td>
                    <td>{brl(r.cost, 0)}{r.missing ? <span className="dim"> · {r.missing} sem custo</span> : null}</td>
                    <td className="dim" style={{ minWidth: 260 }}>{r.items}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty">Nenhum pedido de R$ 0 no período.</div>
        )}
      </Panel>
    </>
  );
}
