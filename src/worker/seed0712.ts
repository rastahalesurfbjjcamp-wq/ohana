// Ajustes pedidos pelo Leonardo em 07/12, rodam uma vez:
// - Lucas Otávio: 3 meses a mais já pagos; cancela a cobrança automática na Appmax para não cobrar o cartão nesse tempo.
// - Gabriel Avellar: cancela a assinatura (Appmax e cupom de membro).
import { db } from "../lib/db";

const KEY = "_seed_club_0712";

async function one(a: string, b: string) {
  const ms = await db.clubMember.findMany({ where: { AND: [{ name: { contains: a, mode: "insensitive" } }, { name: { contains: b, mode: "insensitive" } }], status: "ativo" } });
  return ms.length === 1 ? ms[0] : { n: ms.length };
}

export async function seed0712() {
  if (await db.setting.findUnique({ where: { key: KEY } })) return;
  if (!(await db.setting.create({ data: { key: KEY, value: { at: new Date().toISOString() } } }).catch(() => null))) return;
  const { cancelSubscription } = await import("../lib/appmax");
  const { setMemberAccess } = await import("../lib/club");
  const log: string[] = [];

  const lucas = await one("lucas", "costa gomes");
  if ("id" in lucas) {
    if (lucas.subscriptionId) {
      try { await cancelSubscription(lucas.subscriptionId, "3 meses pagos à parte"); log.push("Lucas: Appmax cancelada"); }
      catch (e) { log.push("Lucas: Appmax falhou " + String(e).slice(0, 120)); }
    }
    const base = lucas.paidUntil && lucas.paidUntil > new Date() ? lucas.paidUntil : new Date();
    const until = new Date(base); until.setMonth(until.getMonth() + 3);
    await db.clubMember.update({ where: { id: lucas.id }, data: { paidUntil: until, provider: "manual", subscriptionId: null, nextChargeAt: null, note: [lucas.note, "3 meses pagos à parte (07/12)"].filter(Boolean).join(" · ") } });
    await db.clubEvent.create({ data: { memberId: lucas.id, kind: "pagou", text: "3 meses de mensalidade registrados como pagos" } }).catch(() => null);
    log.push(`${lucas.name}: em dia até ${until.toISOString().slice(0, 10)}`);
  } else log.push(`Lucas Otávio: ${lucas.n} encontrados, nada mudado`);

  const gab = await one("gabriel", "avellar");
  if ("id" in gab) {
    if (gab.subscriptionId) {
      try { await cancelSubscription(gab.subscriptionId, "Cancelado a pedido"); log.push("Gabriel: Appmax cancelada"); }
      catch (e) { log.push("Gabriel: Appmax falhou " + String(e).slice(0, 120)); }
    }
    await db.clubMember.update({ where: { id: gab.id }, data: { status: "cancelado", canceledAt: new Date() } });
    await setMemberAccess(gab, false).catch(() => null);
    await db.clubEvent.create({ data: { memberId: gab.id, kind: "cancelou", text: "Assinatura cancelada pelo painel" } }).catch(() => null);
    log.push(`${gab.name}: cancelado`);
  } else log.push(`Gabriel Avellar: ${gab.n} encontrados, nada mudado`);

  await db.setting.update({ where: { key: KEY }, data: { value: { at: new Date().toISOString(), log } } }).catch(() => null);
  console.log("[club 07/12]", log.join(" | "));
}
