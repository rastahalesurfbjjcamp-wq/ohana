// Assinatura do clube pela página pública: cria a cobrança na Appmax e, quando paga, ativa o membro no Hub.
import { db } from "./db";
import { payReason } from "./payReason";
import { getSettings } from "./settings";
import { appmax, createCustomer, createOrder, createSubscription, FAILED, orderStatus, PAID, payCard, payPix, pick } from "./appmax";
import { isoDayLocal } from "./time";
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
  // evita assinatura em dobro: clique duplo ou nova tentativa enquanto o primeiro pagamento ainda está sendo aprovado
  const busy = await db.clubCheckout.findFirst({ where: { cpf, status: { in: ["pendente", "pago"] }, method: "cartao", createdAt: { gte: new Date(Date.now() - 10 * 60_000) } } });
  if (busy && i.method === "cartao") return { error: busy.status === "pago" ? "Seu pagamento já foi aprovado. Confira seu WhatsApp e o seu e-mail." : "Seu pagamento ainda está sendo aprovado. Aguarde alguns minutos antes de tentar de novo." };
  if (!(await redis().set(`clube:start:${cpf}`, "1", "EX", 20, "NX").catch(() => "OK"))) return { error: "Seu pagamento já está sendo processado. Aguarde alguns segundos." };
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
  const wasActive = !!m && m.status !== "cancelado";
  if (!m) {
    // só e-mail e telefone aqui (rápido); o cupom é criado logo abaixo, com novas tentativas se a Shopify demorar
    const shop = await findShopifyCustomer({ email: ck.email, phone: ck.phone, cpf: null }).catch(() => null);
    m = await db.clubMember.create({ data: { name: ck.name, cpf: ck.cpf, phone: ck.phone, email: ck.email, customerId: shop?.id ?? null, fee: s.fee, provider: "appmax", payMethod: ck.method, cardLast4: ck.cardLast4 } });
  } else {
    m = await db.clubMember.update({ where: { id: m.id }, data: { status: "ativo", canceledAt: null, provider: "appmax", payMethod: ck.method, cardLast4: ck.cardLast4 ?? m.cardLast4, email: m.email ?? ck.email, phone: m.phone ?? ck.phone } });
    if (!m.codeActive) await setMemberAccess(m, true).catch(() => null);
  }
  // já é membro com assinatura ativa e acabou de pagar: é cobrança em dobro. Não cria outra assinatura na Appmax.
  if (wasActive && m.subscriptionId && m.paidUntil && m.paidUntil.getTime() > Date.now() + 10 * 864e5 && m.lastChargeAt && Date.now() - m.lastChargeAt.getTime() < 20 * 864e5) {
    await db.clubCheckout.update({ where: { id: ck.id }, data: { memberId: m.id, error: "duplicado" } });
    await event(m.id, "duplicado", `Pagou de novo (pedido ${ck.orderId}) com a assinatura já ativa. Devolver o valor desse pedido na Appmax.`, s.fee);
    await import("./notify").then((x) => x.notifyRaw("aviso", "Cobrança em dobro no club", `${m!.name} pagou de novo (pedido ${ck.orderId}) com a assinatura já ativa. Devolva esse valor na Appmax.`, { url: "/clube?fin=1" })).catch(() => null);
    return db.clubMember.findUnique({ where: { id: m.id } });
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

// Avisos da Appmax: Pix pago, pedido aprovado, cobrança mensal paga ou recusada, cancelamento
export async function handleAppmaxEvent(h: Hook) {
  // a Appmax manda tanto "order_paid_by_pix" quanto o formato antigo "OrderPaidByPix"
  const ev = String(h.event ?? "").replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().replace(/^appstore_|_appstore$/g, "");
  const d = h.data ?? {};
  const orderId = Number(d.order_id ?? (d.order as { id?: number } | undefined)?.id ?? d.id ?? 0) || null;
  const deepSub = pick<number | string>(d, "subscription_id");
  const subId = deepSub != null ? String(deepSub) : d.subscription_id != null ? String(d.subscription_id) : (d.subscription as { id?: number } | undefined)?.id != null ? String((d.subscription as { id: number }).id) : null;

  if ((ev === "order_paid_by_pix" || ev === "order_approved" || ev === "order_paid" || ev === "order_integrated") && orderId) {
    const ck = await db.clubCheckout.findFirst({ where: { orderId } });
    // não confia só no aviso: confere o pedido na Appmax antes de ativar
    if (ck) return (await checkStatus(ck.id)).status;
  }
  if (ev === "order_pix_expired" && orderId && (await db.clubCheckout.count({ where: { orderId } }))) {
    await db.clubCheckout.updateMany({ where: { orderId, status: "pendente" }, data: { status: "expirado" } });
    return "expirado";
  }
  let m = subId ? await db.clubMember.findFirst({ where: { subscriptionId: subId } }) : null;
  // renovação que chegou sem o número da assinatura: procura pelo pedido (produto do clube + CPF do cliente)
  if (!m && orderId && /^(order_|subscription_)/.test(ev) && !(await db.clubCheckout.count({ where: { orderId } }))) m = await memberByOrder(orderId, d);
  // não é do clube: pode ser venda da Virtual Academy (mesma conta da Appmax)
  if (!m) {
    if (orderId && (await db.clubCheckout.count({ where: { orderId } }))) return "ignorado";
    return (await import("./appSale")).handleAppSale(ev, d, orderId, subId);
  }
  const value = Number(d.value ?? d.total ?? 0) || undefined;
  // a Appmax às vezes avisa a renovação como pedido pago, sem o evento da assinatura
  const paidEv = ev === "subscription_charge_success" || ev === "order_paid" || ev === "order_approved" || ev === "order_integrated" || ev === "order_paid_by_pix";
  if (paidEv) {
    if (ev !== "subscription_charge_success" && orderId) {
      // confere na Appmax antes de dar como pago
      const st = await orderStatus(orderId).catch(() => "");
      if (st && !PAID.has(st)) return "ignorado";
    }
    if (orderId && !(await redis().set(`clube:pay:${m.id}:${orderId}`, "1", "EX", 120, "NX").catch(() => "OK"))) return "repetido";
    if (orderId && (await chargeDone(m.id, orderId, ev === "subscription_charge_success" ? 20 : 0))) return "repetido";
    await registerPayment(m.id, 1, "appmax", `cobranca-${orderId ?? "x"}-${isoDayLocal()}`);
    const next = d.next_charge_at ? new Date(String(d.next_charge_at)) : null;
    await db.clubMember.update({ where: { id: m.id }, data: { lastChargeAt: new Date(), lastChargeStatus: "pago", failReason: null, ...(next && !isNaN(next.getTime()) ? { nextChargeAt: next } : {}) } });
    await event(m.id, "pagou", `Mensalidade paga${orderId ? ` (pedido ${orderId})` : ""}`, value ?? m.fee ?? undefined);
    return "pago";
  }
  if (ev === "subscription_charge_failed" || ev === "order_refused" || ev === "payment_refused") {
    const reason = String(d.reason ?? d.message ?? d.status_reason ?? "cobrança recusada").slice(0, 140);
    // aviso atrasado de uma tentativa que depois passou: não marca como recusado
    if (orderId && (await chargeDone(m.id, orderId, 20))) return "ja-pago";
    if (m.lastChargeStatus === "pago" && m.lastChargeAt && Date.now() - m.lastChargeAt.getTime() < 3 * 864e5 && m.paidUntil && m.paidUntil.getTime() > Date.now() + 7 * 864e5) return "ja-pago";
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
    if (m.paidUntil && m.paidUntil.getTime() > Date.now()) return "ja-pago";
    await db.clubMember.update({ where: { id: m.id }, data: { lastChargeStatus: "falhou", failReason: "mensalidade atrasada" } });
    await event(m.id, "falhou", "Mensalidade atrasada", value);
    return "atrasado";
  }
  if (ev === "subscription_paused") { await event(m.id, "pausou", "Assinatura pausada"); return "pausado"; }
  if (ev === "subscription_resumed") { await event(m.id, "voltou", "Assinatura reativada"); return "reativado"; }
  if (ev === "subscription_payment_method_updated") { await event(m.id, "voltou", "Trocou a forma de pagamento"); return "ok"; }
  return "ignorado";
}


// Essa cobrança (pedido da Appmax) já foi registrada? Evita contar o mesmo pagamento duas vezes
// (no aviso da assinatura o número do pedido pode ser sempre o mesmo, então ali só olha os últimos 20 dias)
async function chargeDone(memberId: string, orderId: number, days = 0) {
  const since = days ? { createdAt: { gte: new Date(Date.now() - days * 864e5) } } : {};
  return (await db.clubEvent.count({ where: { memberId, kind: "pagou", text: { contains: `(pedido ${orderId})` }, ...since } })) > 0
    || (await db.clubPoints.count({ where: { memberId, ref: { startsWith: `cobranca-${orderId}-` }, ...since } })) > 0;
}

// Pedido de renovação do clube sem o número da assinatura: confere o produto e acha o membro pelo CPF ou e-mail
async function memberByOrder(orderId: number, d: Record<string, unknown>) {
  let o: unknown = pick(d, "order") ?? d;
  const txt = (x: unknown) => JSON.stringify(x ?? {}).toUpperCase();
  if (!txt(o).includes("CLUBE-MENSAL")) {
    try { const j = await appmax("GET", `/v1/orders/${orderId}`); o = pick(j, "data") ?? pick(j, "order") ?? j; } catch { return null; }
    if (!txt(o).includes("CLUBE-MENSAL")) return null;
  }
  const cpf = digits(String(pick(o, "document_number") ?? pick(o, "cpf") ?? ""));
  const email = String(pick(o, "email") ?? "").trim().toLowerCase();
  return (cpf.length === 11 ? await db.clubMember.findUnique({ where: { cpf } }) : null) ?? (email ? await db.clubMember.findFirst({ where: { email } }) : null);
}

/* ---------- Conferência com a Appmax ---------- */
// Para cada assinatura ativa, compara a próxima cobrança da Appmax com o "pago até" do Hub.
// Se a Appmax já cobrou (próxima cobrança andou) e o Hub não registrou, registra o pagamento.
export async function reconcileAppmax() {
  const s = (await getSettings()).club;
  const members = await db.clubMember.findMany({ where: { status: { not: "cancelado" }, subscriptionId: { not: null }, provider: "appmax" } });
  const out = { conferidos: 0, corrigidos: [] as string[], erros: 0, canceladosNaAppmax: [] as string[], status: {} as Record<string, number> };
  for (const m of members) {
    try {
      const j = await appmax("GET", `/v1/subscriptions/${m.subscriptionId}`);
      const sub = pick(j, "data") ?? pick(j, "subscription") ?? j;
      out.conferidos++;
      const st = String(pick(sub, "status") ?? "").toLowerCase();
      out.status[st || "vazio"] = (out.status[st || "vazio"] ?? 0) + 1;
      if (/cancel/.test(st)) { out.canceladosNaAppmax.push(m.name); continue; }
      // só corrige assinatura ativa: na Appmax, a "próxima cobrança" de quem está em atraso também anda (é a nova tentativa)
      if (!/^(1|active|ativ)/.test(st)) continue;
      const nx = pick<string>(sub, "next_charge_at", "next_charge_date", "next_billing_at");
      const next = nx ? new Date(nx) : null;
      if (!next || isNaN(next.getTime())) continue;
      let paidUntil = m.paidUntil;
      let fixed = 0;
      // a Appmax já está esperando a cobrança seguinte, mas o Hub ainda acha que venceu: faltou registrar pagamento
      while (fixed < 3 && (!paidUntil || next.getTime() - paidUntil.getTime() > 10 * 864e5)) {
        const ref = `conferencia-${isoDayLocal(next)}-${fixed}`;
        if (await db.clubPoints.count({ where: { memberId: m.id, ref: { startsWith: ref } } })) break;
        const before = paidUntil;
        paidUntil = await registerPayment(m.id, 1, "appmax", ref);
        await event(m.id, "pagou", `Mensalidade paga (conferida na Appmax; antes pago até ${before ? isoDayLocal(before) : "nada"})`, m.fee || s.fee);
        fixed++;
      }
      await db.clubMember.update({ where: { id: m.id }, data: { nextChargeAt: next, ...(fixed ? { lastChargeStatus: "pago", failReason: null, lastChargeAt: new Date() } : {}) } });
      if (fixed) out.corrigidos.push(`${m.name} (${fixed})`);
    } catch {
      out.erros++;
    }
  }
  await db.setting.upsert({ where: { key: "_club_reconcile" }, create: { key: "_club_reconcile", value: { at: new Date().toISOString(), ...out } }, update: { value: { at: new Date().toISOString(), ...out } } }).catch(() => null);
  return out;
}
