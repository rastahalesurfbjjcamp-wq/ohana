// Mensagens do clube no WhatsApp: boas-vindas, pontos de cada compra, resposta ao RESGATAR e aviso de lançamento.
import { db } from "./db";
import { getSettings } from "./settings";
import { memberLink } from "./clubMember";

const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const ptsTxt = (n: number) => `${n.toLocaleString("pt-BR")} ponto${n === 1 ? "" : "s"}`;

export const LAUNCH_DEFAULT = "Oi, {nome}! Vem lançamento aí e, como membro do {clube}, você compra {horas} horas antes de todo mundo.\n\nVocê tem {pontos} pontos, que valem {valor} de desconto e somam com os seus {pct}% do clube.\n\nSeus pontos e resgates: {link}";

export async function clubText(memberId: string, kind: string, extra: { pts?: number; order?: string; text?: string; tier?: number; code?: string } = {}) {
  const [m, s] = await Promise.all([db.clubMember.findUnique({ where: { id: memberId } }), getSettings()]);
  if (!m || !m.phone) return null;
  const c = s.club;
  const first = m.name.split(" ")[0];
  const value = Math.floor(m.points / 100) * c.valuePer100;
  const link = memberLink(m.id);
  if (kind === "boasvindas") {
    return [
      `*Parabéns, ${first}! Agora você é ${c.name} 🦁*`,
      "",
      `Sua assinatura tá confirmada. Seu desconto de ${c.discountPct}% já entra sozinho no checkout quando você compra ${m.email ? `com o e-mail ${m.email}` : "com a sua conta da loja"}.`,
      "",
      ...(c.groupLink ? ["Entra no grupo dos membros do club no WhatsApp:", c.groupLink, ""] : []),
      "No seu painel tem tudo do clube: seus pontos, cupons, brindes, lançamentos antecipados e como resgatar 👇",
      link,
      "",
      "Qualquer dúvida é só responder aqui 🤙",
    ].join("\n");
  }
  if (kind === "pontos") {
    const fmt = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
    const RS: Record<string, string> = { compra: "Compra", estorno: "Estorno", mensalidade: "Mensalidade", resgate: "Resgate", evento: "Evento", ajuste: "Ajuste", bonus: "Bônus" };
    const hist = await db.clubPoints.findMany({ where: { memberId }, orderBy: { createdAt: "desc" }, take: 6 });
    const lines = hist.map((h) => `${fmt.format(h.createdAt)} · ${RS[h.reason] ?? h.reason}${h.reason === "compra" ? (h.note?.match(/#\S+/)?.[0] ? ` ${h.note.match(/#\S+/)![0]}` : "") : ""} · ${h.delta > 0 ? "+" : ""}${h.delta.toLocaleString("pt-BR")}`);
    return [
      `Oi, ${first}! Sua compra${extra.order ? ` ${extra.order}` : ""} somou ${ptsTxt(extra.pts ?? 0)} no ${c.name}.`,
      `Saldo: ${ptsTxt(m.points)}${value ? ` (valem ${money(value)})` : ""}.`,
      ...(lines.length ? ["", "Seu histórico:", ...lines] : []),
      "",
      m.points >= c.minRedeem ? `Quer trocar por desconto? Responda RESGATAR ou acesse ${link}` : `Com ${c.minRedeem} pontos você já troca por desconto. Acompanhe aqui: ${link}`,
      "Se preferir juntar mais, não precisa fazer nada.",
    ].join("\n");
  }
  if (kind === "atraso") {
    const step = extra.tier ?? 1;
    if (step === 1) return [`Oi, ${first}! A mensalidade do ${c.name} não passou no cartão.`, "", `Se quiser continuar com seu desconto de ${c.discountPct}% e os seus pontos, confere se o cartão está com limite ou responde aqui que a gente te ajuda.`].join("\n");
    if (step === 2) return [`Oi, ${first}, passando só para lembrar da mensalidade do ${c.name}.`, "", "Você quer continuar no club? Responde aqui que a gente resolve com você."].join("\n");
    return [`${first}, esse é o último lembrete da mensalidade do ${c.name}.`, "", `Se ela não for paga, o seu desconto de membro de ${c.discountPct}% vai ser desligado. Se quiser continuar, é só responder aqui.`, "", `Se preferir sair, tudo certo também. Obrigado por ter feito parte do ${c.name}.`].join("\n");
  }
  if (kind === "resgatar") {
    return m.points >= c.minRedeem
      ? `${first}, você tem ${ptsTxt(m.points)}, que valem ${money(value)}. Escolha o valor ou a peça e o cupom sai na hora: ${link}`
      : `${first}, você tem ${ptsTxt(m.points)}. A partir de ${c.minRedeem} pontos já dá para trocar por desconto. Acompanhe aqui: ${link}`;
  }
  if (kind === "aniversario") {
    return [`Feliz aniversário, ${first}! 🎉`, "", `Como membro do ${c.name}, você ganhou ${c.birthdayPct}% de desconto em uma compra este mês.`, `Seu cupom: ${extra.code ?? ""}`, `Vale até o fim do mês: ${s.postsale.storeUrl.replace(/\/$/, "")}/discount/${extra.code ?? ""}`].join("\n");
  }
  if (kind === "nivel") {
    const t = extra.tier ?? 0;
    const lk = t === 12 ? c.t12Link : t === 6 ? c.t6Link : c.t3Link;
    const gift = t === 3 ? c.t3Gift : t === 12 ? c.t12Gift : "";
    return [`${first}, você completou ${t} meses de ${c.name}! Obrigado por estar com a gente.`, "", gift ? `Seu brinde (${gift.replace(/\s*\(.*\)$/, "")}) já está separado e vai para o seu endereço.` : "", t === 6 ? `A partir de agora cada R$ 1 em compras vale ${c.t6Points} pontos.` : "", lk ? `Você liberou a coleção exclusiva de ${t} meses: ${lk}` : "", "", `Seus pontos e benefícios: ${link}`].filter((x, i, a) => x !== "" || a[i - 1] !== "").join("\n");
  }
  if (kind === "lancamento") {
    return (extra.text || LAUNCH_DEFAULT)
      .replaceAll("{nome}", first).replaceAll("{clube}", c.name).replaceAll("{horas}", String(c.earlyHours))
      .replaceAll("{pontos}", m.points.toLocaleString("pt-BR")).replaceAll("{valor}", money(value)).replaceAll("{pct}", String(c.discountPct)).replaceAll("{link}", link);
  }
  return null;
}
