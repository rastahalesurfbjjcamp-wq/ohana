// Pedido do Leonardo em 21/12: mandar a mensagem de aprovação (link do painel e regras) para os embaixadores
// que já estavam aprovados antes da mensagem automática existir. Só quem tem conta no painel (e-mail e senha).
import { db } from "../lib/db";
import { enqueue } from "../lib/queue";

const KEY = "_seed_amb_2112";
const AUTO_SINCE = new Date("2026-12-20T22:30:00Z"); // aprovados depois disso já receberam pela mensagem automática

export async function seed2112() {
  if (await db.setting.findUnique({ where: { key: KEY } })) return;
  if (!(await db.setting.create({ data: { key: KEY, value: { at: new Date().toISOString() } } }).catch(() => null))) return;
  const list = await db.referral.findMany({ where: { kind: "embaixador", pendingAt: null, active: true, passwordHash: { not: null }, OR: [{ portalAt: null }, { portalAt: { lt: AUTO_SINCE } }] }, select: { id: true, name: true } });
  let i = 0;
  for (const r of list) await enqueue("amb-msg", { id: r.id, kind: "aprovado" }, { jobId: `amb-old-${r.id}`, delayMs: 60_000 + i++ * 120_000 }).catch(() => null);
  const skipped = await db.referral.count({ where: { kind: "embaixador", pendingAt: null, active: true, passwordHash: null } });
  await db.setting.update({ where: { key: KEY }, data: { value: { at: new Date().toISOString(), sent: list.map((r) => r.name), semConta: skipped } } }).catch(() => null);
  console.log(`[amb 21/12] mensagem de aprovação para ${list.length} embaixadores (${skipped} sem conta no painel ficaram de fora)`);
}
