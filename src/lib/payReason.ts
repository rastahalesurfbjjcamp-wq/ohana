// Traduz a resposta da Appmax para um motivo curto (para a equipe) e uma frase clara (para o cliente)

export type Reason = { short: string; customer: string; ours: boolean };

function appmaxText(raw: string) {
  // "Appmax 400: {"message":"...","reason":100}" ou {"message":{"campo":["..."]}}
  const m = raw.match(/\{[\s\S]*\}$/);
  if (!m) return raw;
  try {
    const j = JSON.parse(m[0]) as { message?: unknown; text?: unknown };
    const msg = j.message ?? j.text;
    if (typeof msg === "string") return msg;
    if (msg && typeof msg === "object") return JSON.stringify(msg);
  } catch { /* segue com o texto cru */ }
  return raw;
}

export function payReason(raw: string | null | undefined, status?: string): Reason {
  const t = appmaxText(raw ?? "").toLowerCase();
  const has = (...w: string[]) => w.some((x) => t.includes(x));
  if (has("saldo", "limite", "insufficient")) return { short: "Saldo ou limite insuficiente", customer: "Seu banco recusou por saldo ou limite insuficiente. Tente outro cartão.", ours: false };
  if (has("expiration", "validade", "expirad", "expired")) return { short: "Validade do cartão inválida", customer: "A validade do cartão não confere. Confira o mês e o ano (MM/AA).", ours: false };
  if (has("cvv", "security code", "código de segurança", "codigo de seguranca")) return { short: "CVV incorreto", customer: "O código de segurança (CVV) não confere. Confira o número no verso do cartão.", ours: false };
  if (has("card number", "número do cartão", "numero do cartao", "invalid card", "cartão inválido", "cartao invalido", "credit_card.number")) return { short: "Número do cartão inválido", customer: "O número do cartão não confere. Confira e tente de novo.", ours: false };
  if (has("bloquead", "blocked", "restrit", "cancelad")) return { short: "Cartão bloqueado ou cancelado", customer: "Seu banco informou que o cartão está bloqueado ou cancelado. Tente outro cartão.", ours: false };
  if (has("fraud", "suspeit", "antifraude", "risco")) return { short: "Barrado pela análise de segurança", customer: "O pagamento foi barrado pela análise de segurança. Tente outro cartão.", ours: false };
  if (has("401", "credenciais", "unauthorized", "appmax_nao_configurada")) return { short: "Falha na conexão com a Appmax (credenciais)", customer: "Tivemos um problema do nosso lado. Tente de novo em alguns minutos.", ours: true };
  if (has("500", "processing error", "timeout", "timed out", "fetch failed", "econn")) return { short: "Instabilidade na Appmax", customer: "O sistema de pagamento ficou instável. Tente de novo em instantes.", ours: true };
  if (has("não autorizado", "nao autorizado", "recusad", "denied", "declined") || status === "recusado") return { short: "Recusado pelo banco", customer: "Seu banco não autorizou a compra. Fale com o banco ou tente outro cartão.", ours: false };
  return { short: "Pagamento não aprovado", customer: "O pagamento não foi aprovado. Confira os dados ou tente outro cartão.", ours: false };
}
