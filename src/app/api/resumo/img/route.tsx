// Imagem do resumo do dia que vai junto na notificação do Pushcut (link assinado, sem login)
import { ImageResponse } from "next/og";
import { getResumo, imgSig, dayName, mood } from "@/lib/resumo";
import { brl } from "@/lib/time";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const d = u.searchParams.get("d") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || u.searchParams.get("k") !== imgSig(d)) return new Response("não encontrado", { status: 404 });
  const r = await getResumo(d);
  if (!r) return new Response("não encontrado", { status: 404 });
  const max = Math.max(1, ...r.hours);
  const left = Math.max(0, r.fixed - r.paidSoFar);
  const pct = r.fixed ? Math.min(100, Math.round((r.paidSoFar / r.fixed) * 100)) : 0;
  const lime = "#c6f432";
  const stat = (label: string, v: string, sub: string, bad = false) => (
    <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
      <div style={{ fontSize: 26, color: "#9aa0aa" }}>{label}</div>
      <div style={{ fontSize: 64, color: "#fff", marginTop: 6 }}>{v}</div>
      <div style={{ fontSize: 24, color: bad ? "#f87171" : lime, marginTop: 4 }}>{sub}</div>
    </div>
  );
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#1b1e25", padding: 56, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontSize: 44, color: "#fff" }}>{`Resumo de ${dayName(d).toLowerCase()}`}</div>
          <div style={{ fontSize: 26, color: "#9aa0aa" }}>{`${d.slice(8)}/${d.slice(5, 7)} · Rasta Hale`}</div>
        </div>
        <div style={{ display: "flex", marginTop: 40, gap: 30 }}>
          {stat("Faturamento", brl(r.net, 0), r.vsLastWeek == null ? `${r.orders} pedidos` : `${r.vsLastWeek >= 0 ? "▲" : "▼"} ${Math.abs(Math.round(r.vsLastWeek * 100))}% vs semana passada`, (r.vsLastWeek ?? 0) < 0)}
          {stat("Lucro", brl(r.profit, 0), "antes dos custos fixos", r.profit < 0)}
          {stat("ROAS", r.roas != null ? r.roas.toFixed(1).replace(".", ",") : "–", r.ads != null ? `${brl(r.ads, 0)} em anúncios` : "", mood(r) === "fraco")}
        </div>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 8, height: 170, marginTop: 40 }}>
          {r.hours.map((v, i) => <div key={i} style={{ flex: 1, height: `${Math.max(3, (v / max) * 100)}%`, background: v ? lime : "#2c313a", borderRadius: 6 }} />)}
        </div>
        {r.fixed > 0 && (
          <div style={{ display: "flex", flexDirection: "column", marginTop: 36 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 26, color: "#cfd3da" }}><span>Custos fixos do mês</span><span>{left ? `faltam ${brl(left, 0)}` : "pagos ✓"}</span></div>
            <div style={{ display: "flex", height: 18, background: "#2c313a", borderRadius: 9, marginTop: 12 }}><div style={{ width: `${pct}%`, background: lime, borderRadius: 9 }} /></div>
          </div>
        )}
      </div>
    ),
    { width: 1200, height: 760 },
  );
}
