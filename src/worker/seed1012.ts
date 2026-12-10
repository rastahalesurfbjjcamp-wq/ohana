// Pedido do Leonardo em 10/12: cupom RICARDIN como novo atleta, com convite para o portal do parceiro. Roda uma vez.
import { db } from "../lib/db";
import { createPartnerCode, discFields, findShopifyCode, ruleDisc } from "../lib/partners";

const KEY = "_seed_ricardin_1012";
const TOKEN = "fHvtAoX2Guz19civLfZFXpI8etZnRWAc";

export async function seed1012() {
  if (await db.setting.findUnique({ where: { key: KEY } })) return;
  if (!(await db.setting.create({ data: { key: KEY, value: { at: new Date().toISOString() } } }).catch(() => null))) return;
  const log: string[] = [];
  try {
    const code = "RICARDIN";
    const had = await db.referral.findFirst({ where: { code: { equals: code, mode: "insensitive" } } });
    if (had) {
      await db.referral.update({ where: { id: had.id }, data: { kind: "atleta", payout: "pix", active: true, inviteToken: had.passwordHash ? had.inviteToken : TOKEN, inviteAt: new Date() } });
      log.push("já existia, convite gerado");
    } else {
      const ex = await findShopifyCode(code);
      const disc = ex ? ex.disc : await ruleDisc();
      const discountId = ex ? ex.id : await createPartnerCode(code, disc, "Atleta Ricardin");
      await db.referral.create({ data: { name: "Ricardin", phone: `sem-${Date.now()}`, code, discountId, ...discFields(disc), kind: "atleta", payout: "pix", inviteToken: TOKEN, inviteAt: new Date() } });
      log.push(ex ? "cupom já existia na Shopify, vinculado" : "cupom criado na Shopify");
    }
  } catch (e) { log.push("erro " + String(e).slice(0, 160)); }
  await db.setting.update({ where: { key: KEY }, data: { value: { at: new Date().toISOString(), log } } }).catch(() => null);
  console.log("[ricardin 10/12]", log.join(" | "));
}
