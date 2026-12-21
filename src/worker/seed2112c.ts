// 21/12: a conferência marcou como paga a mensalidade de dois membros que estão EM ATRASO na Appmax
// (Mario Jose de Menezes Braga e Leonardo Germano Beta, ambos no Pix). Desfaz: tira os pontos e o aviso
// lançados pela conferência e volta o "pago até" e a situação de antes.
import { db } from "../lib/db";
import { setMemberAccess } from "../lib/club";

const KEY = "_seed_club_2112c";
const FIX: { name: string; until: string }[] = [
  { name: "Mario Jose de Menezes Braga", until: "2026-12-11T15:00:00Z" },
  { name: "Leonardo Germano Beta", until: "2026-11-29T15:00:00Z" },
];

export async function seed2112c() {
  if (await db.setting.findUnique({ where: { key: KEY } })) return;
  if (!(await db.setting.create({ data: { key: KEY, value: { at: new Date().toISOString() } } }).catch(() => null))) return;
  for (const f of FIX) {
    const ms = await db.clubMember.findMany({ where: { name: f.name } });
    if (ms.length !== 1) { console.log(`[club 21/12c] ${f.name}: ${ms.length} encontrados, nada feito`); continue; }
    const m = ms[0];
    const pts = await db.clubPoints.findMany({ where: { memberId: m.id, ref: { startsWith: "conferencia-" } } });
    const sum = pts.reduce((a, p) => a + p.delta, 0);
    await db.$transaction([
      db.clubPoints.deleteMany({ where: { id: { in: pts.map((p) => p.id) } } }),
      db.clubEvent.deleteMany({ where: { memberId: m.id, kind: "pagou", text: { startsWith: "Mensalidade paga (conferida na Appmax" } } }),
      db.clubMember.update({ where: { id: m.id }, data: { points: { decrement: sum }, paidUntil: new Date(f.until), lastChargeStatus: "falhou", failReason: "mensalidade atrasada" } }),
    ]);
    await setMemberAccess(m, false).catch(() => null);
    await db.clubEvent.create({ data: { memberId: m.id, kind: "falhou", text: "Mensalidade em atraso na Appmax (correção da conferência)" } }).catch(() => null);
    console.log(`[club 21/12c] ${f.name}: desfeito (${sum} pontos)`);
  }
}
