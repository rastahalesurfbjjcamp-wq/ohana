// Pedido do Leonardo em 10/12: Ricardin (cupom RICARDIN) entra como embaixador no nível Rasta Hale Professional Team. Roda uma vez.
import { db } from "../lib/db";
import { ambProgram, levelOf } from "../lib/ambassador";

const KEY = "_seed_ricardin_team_1012";

export async function seed1012b() {
  if (await db.setting.findUnique({ where: { key: KEY } })) return;
  const r = await db.referral.findFirst({ where: { code: { equals: "RICARDIN", mode: "insensitive" } } });
  if (!r) return; // espera o cadastro do cupom
  if (!(await db.setting.create({ data: { key: KEY, value: { at: new Date().toISOString() } } }).catch(() => null))) return;
  const pct = levelOf(await ambProgram(), "team").pct;
  await db.referral.update({ where: { id: r.id }, data: { kind: "embaixador", level: "team", commissionPct: pct, active: true, pendingAt: null } });
  console.log("[ricardin team 10/12] nível Professional Team", pct);
}
