// Pedido do Leonardo em 20/12: deixar todas as mensagens do club ligadas (boas-vindas, pontos de cada compra,
// aniversário, nível e o lembrete de mensalidade atrasada). Roda uma vez; depois cada uma liga e desliga no painel.
import { db } from "../lib/db";
import { saveSetting } from "../lib/settings";

const KEY = "_seed_club_2012";

export async function seed2012() {
  if (await db.setting.findUnique({ where: { key: KEY } })) return;
  if (!(await db.setting.create({ data: { key: KEY, value: { at: new Date().toISOString() } } }).catch(() => null))) return;
  await saveSetting("club", { msgWelcome: true, msgPoints: true, msgBirthday: true, msgTier: true, msgLate: true });
  console.log("[club 20/12] mensagens do club ligadas");
}
