// Pedido do Leonardo em 14/12: cancelar as assinaturas do Club de Brendha Maia e Daniel Garcia Potther Guida. Roda uma vez.
import { db } from "../lib/db";

const KEY = "_seed_club_1412";

async function one(a: string, b: string) {
  const ms = await db.clubMember.findMany({ where: { AND: [{ name: { contains: a, mode: "insensitive" } }, { name: { contains: b, mode: "insensitive" } }], status: { not: "cancelado" } } });
  return ms.length === 1 ? ms[0] : { n: ms.length };
}

export async function seed1412() {
  if (await db.setting.findUnique({ where: { key: KEY } })) return;
  if (!(await db.setting.create({ data: { key: KEY, value: { at: new Date().toISOString() } } }).catch(() => null))) return;
  const { cancelSubscription } = await import("../lib/appmax");
  const { setMemberAccess } = await import("../lib/club");
  const log: string[] = [];
  for (const [a, b, label] of [["brendha", "maia", "Brendha Maia"], ["daniel", "guida", "Daniel Garcia Potther Guida"]] as const) {
    const m = await one(a, b);
    if (!("id" in m)) { log.push(`${label}: ${m.n} encontrados, nada mudado`); continue; }
    if (m.subscriptionId) {
      try { await cancelSubscription(m.subscriptionId, "Cancelado a pedido"); log.push(`${m.name}: Appmax cancelada`); }
      catch (e) { log.push(`${m.name}: Appmax falhou ${String(e).slice(0, 120)}`); }
    }
    await db.clubMember.update({ where: { id: m.id }, data: { status: "cancelado", canceledAt: new Date() } });
    await setMemberAccess(m, false).catch(() => null);
    await db.clubEvent.create({ data: { memberId: m.id, kind: "cancelou", text: "Assinatura cancelada pelo painel" } }).catch(() => null);
    log.push(`${m.name}: cancelado`);
  }
  await db.setting.update({ where: { key: KEY }, data: { value: { at: new Date().toISOString(), log } } }).catch(() => null);
  console.log("[club 14/12]", log.join(" | "));
}
