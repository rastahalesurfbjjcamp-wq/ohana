// Assinatura do clube pela página pública: cria a cobrança na Appmax e, quando paga, ativa o membro no Hub.
import { db } from "./db";
import { payReason } from "./payReason";
import { getSettings } from "./settings";
import { createCustomer, createOrder, createSubscription, FAILED, orderStatus, PAID, payCard, payPix } from "./appmax";
import { cpfValid, digits, ensureMemberCode, findShopifyCustomer, registerPayment, setMemberAccess } from "./club";
import { enqueue, redis } from "./queue";
import { memberLink, memberToken } from "./clubMember";
import { normalizePhone } from "./segments";

export type Extra = { birth?: string; instagram?: string; size?: string; zip?: string; street?: string; number?: string; extra?: string; district?: string; city?: string; state?: string; ref?: string };
export type StartInput = { name: string; cpf: string; phone: string; email: string; method: "pix" | "cartao"; ip?: string; card?: { number: string; cvv: string; month: string; year: string; holder: string }; extra?: Extra };

// dd/mm/aaaa -> Date (meio-dia UTC, para não mudar de dia com o fuso)
export function parseBirth(v?: string): Date | null {
  const m = (v ?? "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]), 12));
  const age = (Date.now() - d.getTime()) / (365.25 * 864e5);
  return d.getUTCDate() === Number(m[1]) && age >= 10 && age <= 100 ? d : null;
}

export function validate(i: StartInput): string | null {
  if (i.name.trim().split(/\s+/).length < 2) return "Coloque nome e sobrenome";
  if (!cpfValid(digits(i.cpf))) return "CPF inválido";
  if (!normalizePhone(i.phone)) return "WhatsApp inválido";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(i.email.trim())) return "E-mail inválido";
  const x = i.extra;
  if (x) {
    if (!parseBirth(x.birth)) return "Data de nascimento inválida";
    if (!x.size) return "Escolha o tamanho da camiseta";
    if ((x.zip ?? "").replace(/\D/g, "").length !== 8 || !x.street?.trim() || !x.number?.trim() || !x.city?.trim() || !x.state?.trim()) return "Confira o endereço para receber o kit";
  }
  if (i.method === "cartao") {
    const c = i.card;
    if (!c || digits(c.number).length < 13 || digits(c.cvv).length < 3 || !c.month || !c.year || !c.holder.trim()) return "Confira os dados do cartão";
    const mm = Number(digits(c.month)), yy = Number(digits(c.year).slice(-2));
    const now = new Date(), cy = now.getFullYear() % 100, cm = now.getMonth() + 1;
    if (!(mm >= 1 && mm <= 12) || digits(c.year).length < 2 || yy < cy || (yy === cy && mm < cm)) return "Confira a validade do cartão (MM/AA)";
  }
  return null;
}

export async function startCheckout(i: StartInput) {
  // assinatura só no cartão quando o Pix está desligado no Hub
  // com o Pix desligado, ele só aparece para quem já teve o cartão recusado 2 vezes
  if (i.method === "pix" && !(await (await import("./settings")).getSettings()).club.acceptPix) {
    const fails = await db.clubCheckout.count({ where: { cpf: digits(i.cpf), method: "cartao", status: { in: ["recusado", "erro"] }, createdAt: { gte: new Date(Date.now() - 864e5) } } });
    if (fails < 2) return { error: "No momento a assinatura é só no cartão de crédito." };
  }
  const s = (await getSettings()).club;
  const cpf = digits(i.cpf);
  const phone = normalizePhone(i.phone)!;
  const email = i.email.trim().toLowerCase();
  const already = await db.clubMember.findUnique({ where: { cpf } });
  if (already && already.status !== "cancelado" && already.paidUntil && already.paidUntil.getTime() > Date.now()) {
    return { error: "Esse CPF já é membro do clube e está em dia." };
  }
  const ck = await db.clubCheckout.create({ data: { name: i.name.trim(), cpf, phone, email, method: i.method, cardLast4: i.card ? digits(i.card.number).slice(-4) : null, extra: i.extra ? (i.extra as object) : undefined } });
  try {
    const customerId = await createCustomer({ name: ck.name, email, phone, cpf, ip: i.ip });
    const orderId = await createOrder(customerId, { sku: "CLUBE-MENSAL", name: `${s.name} - mensalidade`, value: s.fee });
    await db.clubCheckout.update({ where: { id: ck.id }, data: { orderId } });
    if (i.method === "pix") {
      const pix = await payPix(orderId, cpf, 30);
      await db.clubCheckout.update({ where: { id: ck.id }, data: { pixEmv: pix.emv, pixQr: pix.qr, pixExpires: pix.expires } });
      return { id: ck.id, pix: { emv: pix.emv, qr: pix.qr, expires: pix.expires.toISOString() } };
    }
    const c = i.card!;
    const r = await payCard(orderId, customerId, { number: digits(c.number), cvv: digits(c.cvv), month: c.month.padStart(2, "0"), year: c.year.slice(-2), holder: c.holder.trim(), cpf });
    if (PAID.has(r.status)) {
      const m = await activate(ck.id);
      return { id: ck.id, paid: true, code: m?.code ?? null, gerando: !m?.code };
    }
    if (FAILED.has(r.status)) {
      const why = JSON.stringify(r.raw ?? {}).slice(0, 400);
      await db.clubCheckout.update({ where: { id: ck.id }, data: { status: "recusado", error: `Recusado ${why}` } });
      await import("./notify").then((x) => x.notify("recusada", { cliente: ck.name, motivo: payReason(why, "recusado").short, plano: "Clube", valor: s.fee.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) }, { url: "/clube" })).catch(() => null);
      return { id: ck.id, error: payReason(why, "recusado").customer, declined: true };
    }
    return { id: ck.id, waiting: true }; // em análise: a Appmax avisa pelo webhook
  } catch (e) {
    const msg = String(e).replace(/^Error: /, "").slice(0, 200);
    // recusa do banco ou dado errado do cartão conta como recusado; falha do nosso lado ou da Appmax fica como erro
    await db.clubCheckout.update({ where: { id: ck.id }, data: { status: payReason(msg).ours ? "erro" : "recusado", error: msg } });
    if (i.method === "cartao") await import("./notify").then((x) => x.notify("recusada", { cliente: ck.name, motivo: payReason(msg).short, plano: "Clube", valor: s.fee.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) }, { url: "/clube" })).catch(() => null);
    return { id: ck.id, error: payReason(msg).customer, declined: i.method === "cartao" };
  }
}

// Confere o pedido na Appmax (o webhook também chama activate)
export async function checkStatus(id: string) {
  const ck = await db.clubCheckout.findUnique({ where: { id } });
  if (!ck) return { status: "nao-encontrado" as const };
  if (ck.status === "pago") {
    const m = ck.memberId ? await db.clubMember.findUnique({ where: { id: ck.memberId } }) : null;
    const code = m?.code ?? (m ? await ensureMemberCode(m.id).catch(() => null) : null);
    return { status: "pago" as const, code, gerando: !code, area: m ? `/assinar/meu?t=${memberToken(m.id)}` : null };
  }
  if (ck.status !== "pendente" || !ck.orderId) return { status: ck.status };
  if (ck.pixExpires && ck.pixExpires.getTime() < Date.now() - 60_000) {
    await db.clubCheckout.update({ where: { id }, data: { status: "expirado" } });
    return { status: "expirado" as const };
  }
  // muita gente esperando ao mesmo tempo: no máximo uma consulta à Appmax a cada 5 s por pedido (o aviso da Appmax também ativa)
  const fresh = await redis().set(`clube:chk:${id}`, "1", "EX", 5, "NX").catch(() => "OK");
  if (!fresh) return { status: "pendente" as const };
  try {
    const st = await orderStatus(ck.orderId);
    if (PAID.has(st)) { const m = await activate(ck.id); return { status: "pago" as const, code: m?.code ?? null, gerando: !m?.code }; }
    if (FAILED.has(st)) { await db.clubCheckout.update({ where: { id }, data: { status: "recusado" } }); return { status: "recusado" as const }; }
  } catch {
    // tenta de novo no próximo pedido de status
  }
  return { status: "pendente" as const };
}

async function event(memberId: string, kind: string, text: string, value?: number) {
  await db.clubEvent.create({ data: { memberId, kind, text, value } }).catch(() => null);
}

// Pagamento confirmado: cria ou reativa o membro, cupom de membro, assinatura mensal e pontos do mês
export async function activate(checkoutId: string) {
  const ck = await db.clubCheckout.findUnique({ where: { id: checkoutId } });
  if (!ck) return null;
  if (ck.status === "pago" && ck.memberId) return db.clubMember.findUnique({ where: { id: ck.memberId } });
  // trava contra duas ativações ao mesmo tempo (webhook + consulta da página)
  const lock = await db.clubCheckout.updateMany({ where: { id: ck.id, status: { not: "pago" } }, data: { status: "pago" } });
  if (!lock.count) { const again = await db.clubCheckout.findUnique({ where: { id: ck.id } }); return again?.memberId ? db.clubMember.findUnique({ where: { id: again.memberId } }) : null; }
  const s = (await getSettings()).club;
  let m = await db.clubMember.findUnique({ where: { cpf: ck.cpf } });
  if (!m) {
    // só e-mail e telefone aqui (rápido); o cupom é criado logo abaixo, com novas tentativas se a Shopify demorar
    const shop = await findShopifyCustomer({ email: ck.email, phone: ck.phone, cpf: null }).catch(() => null);
    m = await db.clubMember.create({ data: { name: ck.name, cpf: ck.cpf, phone: ck.phone, email: ck.email, customerId: shop?.id ?? null, fee: s.fee, provider: "appmax", payMethod: ck.method, cardLast4: ck.cardLast4 } });
  } else {
    m = await db.clubMember.update({ where: { id: m.id }, data: { status: "ativo", canceledAt: null, provider: "appmax", payMethod: ck.method, cardLast4: ck.cardLast4 ?? m.cardLast4, email: m.email ?? ck.email, phone: m.phone ?? ck.phone } });
    if (!m.codeActive) await setMemberAccess(m, true).catch(() => null);
  }
  await registerPayment(m.id, 1, "assinatura", `pedido-${ck.orderId}`);
  try {
    const sub = await createSubscription(ck.orderId!);
    await db.clubMember.update({ where: { id: m.id }, data: { subscriptionId: sub.id, nextChargeAt: sub.next, lastChargeAt: new Date(), lastChargeStatus: "pago", failReason: null } });
  } catch (e) {
    await event(m.id, "falhou", `Pagamento recebido, mas a assinatura mensal não foi criada na Appmax: ${String(e).replace(/^Error: /, "").slice(0, 120)}`);
  }
  await db.clubCheckout.update({ where: { id: ck.id }, data: { memberId: m.id } });
  // dados novos da assinatura: nascimento, Instagram, tamanho, endereço do kit e quem indicou
  const x = (ck.extra ?? {}) as Extra;
  const ref = x.ref ? await db.clubMember.findFirst({ where: { refCode: x.ref.toUpperCase() }, select: { id: true } }) : null;
  await db.clubMember.update({ where: { id: m.id }, data: {
    birthDate: parseBirth(x.birth) ?? undefined, instagram: x.instagram ? x.instagram.replace(/^@+/, "").trim().toLowerCase().slice(0, 40) || undefined : undefined, shirtSize: x.size || undefined,
    address: x.zip ? { zip: x.zip.replace(/\D/g, ""), street: x.street, number: x.number, extra: x.extra, district: x.district, city: x.city, state: x.state } : undefined,
    referredById: ref && ref.id !== m.id && !m.referredById ? ref.id : undefined,
  } }).catch(() => null);
  const { ensureRefCode } = await import("./clubPlus");
  await ensureRefCode(m.id).catch(() => null);
  if (!m.code) await ensureMemberCode(m.id).catch(() => null);
  if (s.msgWelcome) await enqueue("club-msg", { memberId: m.id, kind: "boasvindas" }, { jobId: `cw-${m.id}-${ck.id}`, delayMs: 60_000 }).catch(() => null);
  await import("./automations").then((a) => a.automationEvent("assinou_club", `club-${m!.id}`, m!.phone, { nome: m!.name, link: memberLink(m!.id) })).catch(() => null);
  await event(m.id, "assinou", `Assinou o clube pelo ${ck.method === "pix" ? "Pix" : `cartão final ${ck.cardLast4 ?? ""}`}`, s.fee);
  const fee = s.fee.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  await import("./notify").then((x) => x.notify("clube", { cliente: m!.name, valor: fee, plano: ck.method === "pix" ? "Mensal no Pix" : "Mensal no cartão" }, { url: "/clube" })).catch(() => null);
  return db.clubMember.findUnique({ where: { id: m.id } });
}

type Hook = { event?: string; data?: Record<string, unknown> };

const PAID_EVENTS = new Set(["order_paid_by_pix", "order_approved", "order_paid", "order_integrated"]);

// Registra a mensalidade uma vez só por pedido da Appmax: o mesmo pagamento pode chegar em mais de um aviso
// (cobrança da assinatura + pedido pago por Pix) e cada registro soma um mês
async function payOnce(memberId: string, orderId: number | null, by: string) {
  if (orderId) {
    const first = await db.setting.create({ data: { key: `_club_paid_${orderId}`, value: { memberId, at: new Date().toISOString() } } }).catch(() => null);
    if (!first) return false;
  }
  await registerPayment(memberId, 1, by, `cobranca-${orderId ?? Date.now()}`);
  return true;
}

// Pedido pago na Appmax que é mensalidade do clube mas não veio como cobrança da assinatura
async function renewalByOrder(orderId: number, d: Record<string, unknown>, known: { id: string } | null) {
  const { products, customerOf } = await import("./appSale");
  const { appmax, pick } = await import("./appmax");
  const s = (await getSettings()).club;
  const clubName = `${s.name} - mensalidade`.toLowerCase();
  const isClub = (o: unknown) => products(o).some((p) => p.sku === "CLUBE-MENSAL" || p.name.toLowerCase().includes(clubName));
  let order: unknown = pick(d, "order") ?? d;
  if (!products(order).length) {
    try { const j = await appmax("GET", `/v1/orders/${orderId}`); order = pick(j, "data") ?? pick(j, "order") ?? j; } catch { /* sem acesso ao pedido */ }
  }
  if (!isClub(order)) return null;
  // acha o membro: assinatura do pedido, depois CPF, depois e-mail
  let m = known;
  const sub = pick<number | string>(order, "subscription_id") ?? pick<number | string>(pick(order, "subscription"), "id");
  if (!m && sub != null) m = await db.clubMember.findFirst({ where: { subscriptionId: String(sub) }, select: { id: true } });
  const c = customerOf(order);
  const cpf = digits(String(pick(pick(order, "customer") ?? order, "document_number", "cpf", "document") ?? ""));
  if (!m && cpf.length === 11) m = await db.clubMember.findUnique({ where: { cpf }, select: { id: true } });
  if (!m && c.email) m = await db.clubMember.findFirst({ where: { email: { equals: c.email.trim(), mode: "insensitive" } }, orderBy: { joinedAt: "desc" }, select: { id: true } });
  if (!m) return "clube-sem-membro";
  // não confia só no aviso: confere o pedido na Appmax antes de renovar
  const st = await orderStatus(orderId).catch(() => "");
  if (!PAID.has(st)) return "clube-nao-pago";
  if (!(await payOnce(m.id, orderId, "appmax-pix"))) return "repetido";
  await db.clubMember.update({ where: { id: m.id }, data: { lastChargeAt: new Date(), lastChargeStatus: "pago", failReason: null } }).catch(() => null);
  await event(m.id, "pagou", "Mensalidade paga fora da cobrança automática", Number(pick(order, "total", "total_value", "value") ?? 0) || undefined);
  return "pago";
}

// Avisos da Appmax: Pix pago, pedido aprovado, cobrança mensal paga ou recusada, cancelamento
export async function handleAppmaxEvent(h: Hook) {
  // a Appmax manda tanto "order_paid_by_pix" quanto o formato antigo "OrderPaidByPix"
  const ev = String(h.event ?? "").replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().replace(/^appstore_|_appstore$/g, "");
  const d = h.data ?? {};
  const orderId = Number(d.order_id ?? (d.order as { id?: number } | undefined)?.id ?? d.id ?? 0) || null;
  const subId = d.subscription_id != null ? String(d.subscription_id) : (d.subscription as { id?: number } | undefined)?.id != null ? String((d.subscription as { id: number }).id) : null;

  if ((ev === "order_paid_by_pix" || ev === "order_approved" || ev === "order_paid" || ev === "order_integrated") && orderId) {
    const ck = await db.clubCheckout.findFirst({ where: { orderId } });
    // não confia só no aviso: confere o pedido na Appmax antes de ativar
    if (ck) return (await checkStatus(ck.id)).status;
  }
  if (ev === "order_pix_expired" && orderId && (await db.clubCheckout.count({ where: { orderId } }))) {
    await db.clubCheckout.updateMany({ where: { orderId, status: "pendente" }, data: { status: "expirado" } });
    return "expirado";
  }
  const m = subId ? await db.clubMember.findFirst({ where: { subscriptionId: subId } }) : null;
  // mensalidade paga fora da cobrança automática (ex.: Pix da renovação pago com atraso):
  // a Appmax manda "pedido pago" sem o número da assinatura, então procura o membro pelo pedido
  if (PAID_EVENTS.has(ev) && orderId) {
    const r = await renewalByOrder(orderId, d, m);
    if (r) return r;
  }
  // não é do clube: pode ser venda da Virtual Academy (mesma conta da Appmax)
  if (!m) {
    if (orderId && (await db.clubCheckout.count({ where: { orderId } }))) return "ignorado";
    return (await import("./appSale")).handleAppSale(ev, d, orderId, subId);
  }
  const value = Number(d.value ?? d.total ?? 0) || undefined;
  if (ev === "subscription_charge_success") {
    if (!(await payOnce(m.id, orderId, "appmax"))) return "repetido";
    const next = d.next_charge_at ? new Date(String(d.next_charge_at)) : null;
    await db.clubMember.update({ where: { id: m.id }, data: { lastChargeAt: new Date(), lastChargeStatus: "pago", failReason: null, ...(next ? { nextChargeAt: next } : {}) } });
    await event(m.id, "pagou", "Mensalidade paga", value);
    return "pago";
  }
  if (ev === "subscription_charge_failed") {
    const reason = String(d.reason ?? d.message ?? d.status_reason ?? "cobrança recusada").slice(0, 140);
    await db.clubMember.update({ where: { id: m.id }, data: { lastChargeAt: new Date(), lastChargeStatus: "falhou", failReason: reason } });
    await event(m.id, "falhou", `Cobrança recusada: ${reason}`, value);
    return "falhou";
  }
  if (ev === "subscription_cancelation" || ev === "subscription_canceled" || ev === "subscription_cancelled") {
    await db.clubMember.update({ where: { id: m.id }, data: { status: "cancelado", canceledAt: new Date() } });
    await setMemberAccess(m, false).catch(() => null);
    await event(m.id, "cancelou", "Cancelou a assinatura");
    return "cancelado";
  }
  if (ev === "subscription_delayed" || ev === "subscription_late") {
    await db.clubMember.update({ where: { id: m.id }, data: { lastChargeStatus: "falhou", failReason: "mensalidade atrasada" } });
    await event(m.id, "falhou", "Mensalidade atrasada", value);
    return "atrasado";
  }
  if (ev === "subscription_paused") { await event(m.id, "pausou", "Assinatura pausada"); return "pausado"; }
  if (ev === "subscription_resumed") { await event(m.id, "voltou", "Assinatura reativada"); return "reativado"; }
  if (ev === "subscription_payment_method_updated") { await event(m.id, "voltou", "Trocou a forma de pagamento"); return "ok"; }
  return "ignorado";
}


// "15/07/2026" ou "2026-07-15 00:00:00" -> Date
function chargeDate(v: unknown): Date | null {
  const s = String(v ?? "");
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  const d = br ? new Date(Date.UTC(Number(br[3]), Number(br[2]) - 1, Number(br[1]), 12)) : new Date(s.replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? null : d;
}

// Conferência com a Appmax: lê as cobranças pagas de cada assinatura do clube e registra a mensalidade que o aviso
// (webhook) não trouxe. O aviso pode se perder: a Appmax desiste depois de 4 tentativas e espera resposta em 5 s.
// Cobrança que já está coberta pelo "pago até" (registrada pelo aviso ou à mão no painel) só é marcada, sem somar mês.
export async function syncClubCharges() {
  const { appmax, pick } = await import("./appmax");
  const members = await db.clubMember.findMany({ where: { status: { not: "cancelado" }, subscriptionId: { not: null } } });
  let added = 0;
  for (const mem of members) {
    let j: unknown;
    try { j = await appmax("GET", `/v1/subscriptions/${mem.subscriptionId}`); } catch { continue; }
    const charges = ((pick<unknown[]>(pick(j, "data") ?? j, "charges") ?? []) as unknown[])
      .map((ch) => ({ orderId: Number(pick(ch, "order_id")) || null, status: String(pick(ch, "status") ?? "").toLowerCase(), at: chargeDate(pick(ch, "charged_at", "paid_at", "created_at")) }))
      .filter((ch) => ch.orderId && ["paid", "pago", "aprovado", "approved", "success", "integrado"].includes(ch.status))
      .sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
    for (const ch of charges) {
      const key = `_club_paid_${ch.orderId}`;
      if (await db.setting.findUnique({ where: { key } })) continue;
      const m = await db.clubMember.findUnique({ where: { id: mem.id } });
      if (!m) break;
      // já contada antes desta conferência existir: pontos da mensalidade com o número do pedido
      const counted = await db.clubPoints.count({ where: { memberId: m.id, reason: "mensalidade", ref: { in: [`cobranca-${ch.orderId}-0`, `pedido-${ch.orderId}-0`] } } });
      // coberta: o "pago até" já vai até perto de um mês depois dessa cobrança
      // (sem data na cobrança: só conta se o membro estiver vencido agora)
      const covered = !!m.paidUntil && (ch.at ? m.paidUntil.getTime() >= ch.at.getTime() + 25 * 864e5 : m.paidUntil.getTime() > Date.now());
      if (counted || covered) {
        await db.setting.create({ data: { key, value: { memberId: m.id, at: new Date().toISOString(), skip: counted ? "contada" : "coberta" } } }).catch(() => null);
        continue;
      }
      if (await payOnce(m.id, ch.orderId, "appmax-conferencia")) {
        await db.clubMember.update({ where: { id: m.id }, data: { lastChargeAt: ch.at ?? new Date(), lastChargeStatus: "pago", failReason: null } }).catch(() => null);
        await event(m.id, "pagou", "Mensalidade paga (achada na conferência com a Appmax)");
        added++;
      }
    }
  }
  return { added };
}
