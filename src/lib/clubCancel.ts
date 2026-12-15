// Pedidos de cancelamento do Club: o membro pede na área dele, a equipe aprova no Hub.
// A conta segue as regras de permanência (clubRules): desconto de membro no 1º mês = paga o mês seguinte;
// cupom de aniversário no 1º mês = 3 meses ou paga a diferença do desconto da compra.
import { db } from "./db";
import { gqlNew } from "./shopify";

const DAY = 864e5;
export type CancelCheck = { ok: boolean; tag: string; text: string; owe: number };

export async function cancelCheck(m: { id: string; joinedAt: Date; fee: number }, fee: number): Promise<CancelCheck> {
  const end1 = new Date(m.joinedAt.getTime() + 31 * DAY);
  const [paid, bday, buy] = await Promise.all([
    db.clubPoints.count({ where: { memberId: m.id, reason: "mensalidade" } }),
    db.clubReward.findFirst({ where: { memberId: m.id, kind: "aniversario", usedAt: { gte: m.joinedAt, lt: end1 } } }),
    db.clubPoints.findFirst({ where: { memberId: m.id, reason: "compra", createdAt: { gte: m.joinedAt, lt: new Date(end1.getTime() + 2 * DAY) } } }),
  ]);
  const price = m.fee || fee;
  const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  if (bday) {
    if (paid >= 3) return { ok: true, tag: "Pode cancelar", text: `Usou o cupom de aniversário no 1º mês e já pagou ${paid} mensalidades.`, owe: 0 };
    let disc = 0;
    if (bday.orderName) {
      const r = await gqlNew<{ orders: { nodes: { totalDiscountsSet: { shopMoney: { amount: string } } }[] } }>(
        `query($q:String!){ orders(first:1, query:$q){ nodes{ totalDiscountsSet{ shopMoney{ amount } } } } }`, { q: `name:${bday.orderName}` }).catch(() => null);
      disc = Number(r?.orders.nodes[0]?.totalDiscountsSet.shopMoney.amount ?? 0);
    }
    return { ok: false, tag: "Usou o cupom de aniversário no 1º mês", text: `Pagou ${paid} de 3 mensalidades. Para cancelar antes, paga a diferença do desconto${bday.orderName ? ` do pedido ${bday.orderName}` : ""}${disc ? `: ${brl(disc)}` : " (conferir o valor no pedido)"}.`, owe: disc };
  }
  if (buy) {
    if (paid >= 2) return { ok: true, tag: "Pode cancelar", text: `Comprou com desconto no 1º mês e já pagou ${paid} mensalidades.`, owe: 0 };
    return { ok: false, tag: "Usou desconto no 1º mês", text: `Falta pagar a mensalidade do mês seguinte (${brl(price)}) antes de cancelar.`, owe: price };
  }
  return { ok: true, tag: "Pode cancelar", text: "Não usou cupom no primeiro mês.", owe: 0 };
}

// Último pedido em aberto do membro (pedido depois de qualquer resposta ou cancelamento)
export async function openRequest(memberId: string) {
  const last = await db.clubEvent.findFirst({ where: { memberId, kind: { in: ["pediu_cancelar", "cancelou", "recusou_cancelar"] } }, orderBy: { createdAt: "desc" } });
  return last?.kind === "pediu_cancelar" ? last : null;
}

export async function openRequests() {
  const reqs = await db.clubEvent.findMany({ where: { kind: "pediu_cancelar", createdAt: { gte: new Date(Date.now() - 120 * DAY) } }, orderBy: { createdAt: "desc" }, include: { member: true } });
  const seen = new Set<string>();
  const out: { ev: (typeof reqs)[number]; m: (typeof reqs)[number]["member"] }[] = [];
  for (const r of reqs) {
    if (seen.has(r.memberId)) continue;
    seen.add(r.memberId);
    if (r.member.status === "cancelado") continue;
    const after = await db.clubEvent.findFirst({ where: { memberId: r.memberId, kind: { in: ["cancelou", "recusou_cancelar"] }, createdAt: { gt: r.createdAt } } });
    if (!after) out.push({ ev: r, m: r.member });
  }
  return out;
}
