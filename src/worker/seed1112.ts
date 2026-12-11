// Pedido do Leonardo em 11/12: mandar o link do grupo do club para os membros em dia que ainda não receberam
// (quem não estava no disparo "Disparo para o club"). Roda uma vez.
import { db } from "../lib/db";
import { getSettings } from "../lib/settings";
import { enqueue } from "../lib/queue";

const KEY = "_seed_club_grupo_1112";
const tail = (p: string) => p.replace(/\D/g, "").slice(-11);

export async function seed1112() {
  if (await db.setting.findUnique({ where: { key: KEY } })) return;
  if (!(await db.setting.create({ data: { key: KEY, value: { at: new Date().toISOString() } } }).catch(() => null))) return;
  const s = (await getSettings()).club;
  const camps = await db.automation.findMany({ where: { name: { contains: "club", mode: "insensitive" } }, select: { id: true, name: true, config: true } });
  const ids = camps.filter((c) => (c.config as { campaign?: boolean })?.campaign).map((c) => c.id);
  const runs = ids.length ? await db.automationRun.findMany({ where: { automationId: { in: ids }, sent: { gt: 0 } }, select: { phone: true } }) : [];
  const got = new Set(runs.map((r) => tail(r.phone)));
  const members = await db.clubMember.findMany({ where: { status: { not: "cancelado" }, phone: { not: null } }, select: { id: true, phone: true, paidUntil: true } });
  const todo = members.filter((m) => m.paidUntil && m.paidUntil.getTime() + s.graceDays * 864e5 >= Date.now() && !got.has(tail(m.phone!))).map((m) => m.id);
  const text = `Oi, {nome}! Você é membro do {clube} e ainda não está no grupo dos membros no WhatsApp.\n\nEntra por aqui: ${s.groupLink}\n\nSeus pontos e benefícios: {link}`;
  if (todo.length && s.groupLink) await enqueue("club-launch", { ids: todo, text }).catch(() => null);
  const log = { campanhas: camps.map((c) => c.name), jaReceberam: got.size, membros: members.length, enviando: todo.length };
  await db.setting.update({ where: { key: KEY }, data: { value: { at: new Date().toISOString(), ...log } } }).catch(() => null);
  console.log("[club grupo 11/12]", JSON.stringify(log));
}
