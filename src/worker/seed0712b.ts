// Pedido do Leonardo em 07/12 (11h49): cancelar a assinatura do Lucas Zuchin (no Hub: Lucas Lucchin Vieira). Roda uma vez.
import { db } from "../lib/db";

const KEY = "_seed_club_0712b";

export async function seed0712b() {
  if (await db.setting.findUnique({ where: { key: KEY } })) return;
  if (!(await db.setting.create({ data: { key: KEY, value: { at: new Date().toISOString() } } }).catch(() => null))) return;
  const log: string[] = [];
  const ms = await db.clubMember.findMany({ where: { name: { contains: "lucas", mode: "insensitive" }, status: "ativo", OR: ["lucchin", "luchin", "zuchin", "zucchin"].map((s) => ({ name: { contains: s, mode: "insensitive" as const } })) } });
  if (ms.length === 1) {
    const m = ms[0];
    if (m.subscriptionId) {
      try { const { cancelSubscription } = await import("../lib/appmax"); await cancelSubscription(m.subscriptionId, "Cancelado a pedido"); log.push("Appmax cancelada"); }
      catch (e) { log.push("Appmax falhou " + String(e).slice(0, 120)); }
    }
    await db.clubMember.update({ where: { id: m.id }, data: { status: "cancelado", canceledAt: new Date() } });
    const { setMemberAccess } = await import("../lib/club");
    await setMemberAccess(m, false).catch(() => null);
    await db.clubEvent.create({ data: { memberId: m.id, kind: "cancelou", text: "Assinatura cancelada pelo painel" } }).catch(() => null);
    log.push(`${m.name}: cancelado`);
  } else log.push(`Lucas Zuchin: ${ms.length} encontrados, nada mudado`);
  await db.setting.update({ where: { key: KEY }, data: { value: { at: new Date().toISOString(), log } } }).catch(() => null);
  console.log("[club 07/12b]", log.join(" | "));
}
