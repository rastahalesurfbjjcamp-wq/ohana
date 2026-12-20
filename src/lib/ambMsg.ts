// Mensagens no WhatsApp para os embaixadores: aprovação (com o link do painel e as regras) e subida de nível.
import { db } from "./db";
import { ambProgram, levelOf, nextLevel, WINDOW_DAYS } from "./ambassador";

export const AMB_PORTAL = "https://embaixador.rastahale.tech/entrar";
const brl0 = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: v % 1 ? 2 : 0 });

export async function ambText(id: string, kind: "aprovado" | "nivel") {
  const r = await db.referral.findUnique({ where: { id } });
  if (!r || r.kind !== "embaixador") return null;
  const p = await ambProgram();
  const lv = levelOf(p, r.level);
  const nx = nextLevel(p, lv);
  const first = (r.name ?? "").trim().split(" ")[0] || "tudo bem";
  const off = lv.clientOff || p.clientOff;
  const perks = [lv.siteOff ? `Você tem ${lv.siteOff}% de desconto no site em peças avulsas.` : "", lv.perks ? `Benefício do nível: ${lv.perks}.` : ""].filter(Boolean);
  const rules = [
    "*Regras*",
    `• Você ganha ${lv.pct}% de comissão em cada pedido pago com o seu cupom.`,
    `• Quem usar o seu cupom ganha ${brl0(off)} de desconto.`,
    `• O saque fica liberado a partir de ${brl0(p.minWithdrawCents / 100)} de comissão.`,
    `• Você sobe de nível batendo a meta de pedidos no seu cupom em ${Math.round(WINDOW_DAYS / 30)} meses ou cumprindo os requisitos do nível. Toda subida passa pela aprovação da equipe.`,
    ...(nx && !nx.invite && nx.orders ? [`• Próximo nível: ${nx.name}, com ${nx.pct}% de comissão, a partir de ${nx.orders} pedidos em ${Math.round(WINDOW_DAYS / 30)} meses.`] : []),
  ];
  const portal = [`Acesse o seu painel para acompanhar vendas, comissão e saque:`, AMB_PORTAL, r.email ? `Entre com o e-mail ${r.email} e a senha que você criou no cadastro.` : "Entre com o e-mail e a senha que você criou no cadastro."];
  if (kind === "aprovado") {
    return [
      `Oi, ${first}! Seu cadastro de embaixador da Rasta Hale foi aprovado 🦁`,
      "",
      `Seu nível: *${lv.name}*, com ${lv.pct}% de comissão.`,
      `Seu cupom: *${r.code}*`,
      ...perks,
      "",
      ...portal,
      "",
      ...rules,
      "",
      "Qualquer dúvida é só responder aqui 🤙",
    ].join("\n");
  }
  return [
    `Parabéns, ${first}! Você subiu para o nível *${lv.name}* de embaixador da Rasta Hale.`,
    "",
    `Agora a sua comissão é de ${lv.pct}% em cada pedido com o cupom ${r.code}.`,
    ...perks,
    ...(nx && !nx.invite && nx.orders ? ["", `Próximo nível: ${nx.name}, com ${nx.pct}% de comissão, a partir de ${nx.orders} pedidos em ${Math.round(WINDOW_DAYS / 30)} meses.`] : []),
    "",
    ...portal,
  ].join("\n");
}
