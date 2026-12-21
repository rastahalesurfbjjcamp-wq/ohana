// Tarefas da etapa 2: disparos, link de votação e boas-vindas dos leads.
import { db } from "../lib/db";
import { enqueue } from "../lib/queue";
import { env } from "../lib/env";
import { getSettings } from "../lib/settings";
import { humanDelay, quietWait, reserveBroadcastSlot, reserveSlot, sendMedia, sendText, spin } from "../lib/send";
import { redirectLink } from "../lib/redirect";

const first = (n?: string | null) => (n ?? "").trim().split(" ")[0] || "tudo bem";
const fill = (t: string, name?: string | null) => t.replace(/\{nome\}/g, first(name)).replace(/\{loja\}/g, env.storeName()).replace(/\{link\}/g, redirectLink());

export async function dueBroadcasts() {
  const due = await db.broadcast.findMany({ where: { status: "SCHEDULED", sendAt: { lte: new Date() } }, take: 5 });
  for (const b of due) {
    const r = await db.broadcast.updateMany({ where: { id: b.id, status: "SCHEDULED" }, data: { status: "SENDING" } });
    if (r.count) await enqueue("broadcast", { id: b.id }, { jobId: `bc-${b.id}-${Date.now()}` });
  }
}

// Modo seguro: uma mensagem por vez, intervalo sorteado de 25 a 60s, "digitando..." antes,
// pausa de 5 a 10 min a cada 20, só das 8h às 21h e limite por hora menor nos primeiros dias do número
const rand = (a: number, b: number) => a + Math.random() * (b - a);
export async function runBroadcast(id: string) {
  const b = await db.broadcast.findUnique({ where: { id } });
  if (!b || b.status !== "SENDING") return;
  const again = (ms: number) => enqueue("broadcast", { id }, { delayMs: Math.round(ms), jobId: `bc-${id}-${Date.now()}` });
  const quiet = quietWait();
  if (quiet > 0) return void (await again(quiet));
  const r = await db.broadcastRecipient.findFirst({ where: { broadcastId: id, status: "pendente" } });
  if (!r) {
    await db.broadcast.update({ where: { id }, data: { status: "DONE" } });
    return;
  }
  if (await db.optOut.findUnique({ where: { phone: r.phone } })) {
    await db.broadcastRecipient.update({ where: { id: r.id }, data: { status: "pulado" } });
    return void (await again(1000));
  }
  // WhatsApp caiu: segura a fila e tenta de novo em 5 min, sem queimar a lista
  const { evolution } = await import("../lib/evolution");
  const state = await evolution.connectionState().catch(() => "unknown");
  if (state !== "open") return void (await again(5 * 60_000));
  const wait = await reserveBroadcastSlot();
  if (wait > 0) return void (await again(wait));
  // "{texto}": mensagem já pronta por pessoa (ex.: códigos do Indique e ganhe)
  const body = b.text === "{texto}" ? r.name ?? "" : spin(fill(b.text, r.name));
  const text = `${body}\n\n_Para não receber mais, responda SAIR._`;
  const typing = Math.round(rand(2000, 5000));
  try {
    if (b.mediaUrl && b.mediaType) await sendMedia(r.phone, { url: b.mediaUrl, type: b.mediaType as "image" | "video" | "document", caption: text }, { delayMs: typing });
    else await sendText(r.phone, text, { delayMs: typing });
    await db.broadcastRecipient.update({ where: { id: r.id }, data: { status: "enviado", sentAt: new Date() } });
    await db.broadcast.update({ where: { id }, data: { sent: { increment: 1 } } });
  } catch (e) {
    if (/Connection Closed|Connection Failure|not connected/i.test(String(e))) return void (await again(5 * 60_000));
    await db.broadcastRecipient.update({ where: { id: r.id }, data: { status: "falhou", error: String(e).slice(0, 200) } });
    await db.broadcast.update({ where: { id }, data: { failed: { increment: 1 } } });
  }
  const done = b.sent + b.failed + 1;
  await again(done % 20 === 0 ? rand(5 * 60_000, 10 * 60_000) : rand(25_000, 60_000));
}

export async function sendPollLink(pollId: string) {
  const poll = await db.poll.findUnique({ where: { id: pollId } });
  if (!poll) return;
  const link = `${env.appUrl().replace(/\/$/, "")}/votar/${poll.id}`;
  for (const jid of await (await import("../lib/send")).sendableJids(poll.groupJids)) {
    await sendText(jid, `*${poll.question}*\n\nVotação exclusiva da comunidade. Vote aqui: ${link}`, { mentionAll: true });
    await humanDelay();
  }
}

export async function leadWelcome(leadId: string) {
  const s = await getSettings();
  if (!s.leads.welcomeEnabled) return;
  const lead = await db.lead.findUnique({ where: { id: leadId } });
  if (!lead || lead.welcomeSent || lead.status === "descadastrado") return;
  if (await db.optOut.findUnique({ where: { phone: lead.phone } })) return;
  await sendText(lead.phone, fill(s.leads.welcomeText, lead.name));
  await db.lead.update({ where: { id: lead.id }, data: { welcomeSent: true } });
}

// Avisa quem estava na lista de espera que o tamanho voltou (só quando o dono clica no botão)
export async function waitlistNotify(ids: string[]) {
  const s = await getSettings();
  for (let i = 0; i < ids.length; i++) {
    const w = await db.waitlist.findUnique({ where: { id: ids[i] } });
    if (!w || w.notifiedAt) continue;
    if (await db.optOut.findUnique({ where: { phone: w.phone } })) continue;
    const wait = await reserveSlot();
    if (wait > 0) {
      await enqueue("waitlist-notify", { ids: ids.slice(i) }, { delayMs: wait });
      return;
    }
    const nm = (w.name ?? "").split(" ")[0];
    const text = `Oi${nm ? ` ${nm}` : ""}! O ${w.product}${w.variant ? ` no tamanho ${w.variant}` : ""} que você pediu voltou para o estoque. Garante o seu aqui: ${s.postsale.storeUrl}`;
    await sendText(w.phone, text);
    await db.waitlist.update({ where: { id: w.id }, data: { notifiedAt: new Date() } });
    await humanDelay();
  }
}

// Mensagem do clube para um membro (boas-vindas, pontos da compra, resposta ao RESGATAR)
export async function clubMsg(memberId: string, kind: string, extra: { pts?: number; order?: string; tier?: number; code?: string } = {}) {
  const s = await getSettings();
  if (kind === "boasvindas" && !s.club.msgWelcome) return;
  if (kind === "pontos" && !s.club.msgPoints) return;
  if (kind === "aniversario" && !s.club.msgBirthday) return;
  if (kind === "nivel" && !s.club.msgTier) return;
  if (kind === "atraso" && !s.club.msgLate) return;
  const m = await db.clubMember.findUnique({ where: { id: memberId } });
  if (!m?.phone || m.status === "cancelado") return;
  if (await db.optOut.findUnique({ where: { phone: m.phone } })) return;
  // lembrete de atraso: não manda se a pessoa já pagou enquanto a mensagem esperava na fila
  if (kind === "atraso" && m.paidUntil && m.paidUntil.getTime() > Date.now() && (m.lastChargeStatus !== "falhou" || m.paidUntil.getTime() - Date.now() >= 3 * 864e5)) return;
  const { clubText } = await import("../lib/clubMsg");
  const text = await clubText(memberId, kind, extra);
  if (!text) return;
  const wait = await reserveSlot();
  if (wait > 0) { await enqueue("club-msg", { memberId, kind, ...extra }, { delayMs: wait }); return; }
  await sendText(m.phone, text);
  if (kind === "atraso") { await db.clubEvent.create({ data: { memberId, kind: "aviso_atraso", text: `Recebeu o lembrete da mensalidade (${extra.tier ?? 1} de 3)` } }).catch(() => null); return; }
  await db.clubEvent.create({ data: { memberId, kind: "voltou", text: kind === "boasvindas" ? "Recebeu a mensagem de boas-vindas" : kind === "pontos" ? `Recebeu o aviso de ${extra.pts ?? 0} pontos` : kind === "aniversario" ? "Recebeu o cupom de aniversário" : kind === "nivel" ? `Recebeu o aviso do nível ${extra.tier ?? ""} meses` : "Pediu para resgatar e recebeu o link" } }).catch(() => null);
}

// Aviso de lançamento para os membros em dia (só quando o dono manda pelo painel)
export async function clubLaunch(ids: string[], text: string) {
  const { clubText } = await import("../lib/clubMsg");
  for (let i = 0; i < ids.length; i++) {
    const m = await db.clubMember.findUnique({ where: { id: ids[i] } });
    if (!m?.phone || m.status === "cancelado") continue;
    if (await db.optOut.findUnique({ where: { phone: m.phone } })) continue;
    const wait = await reserveSlot();
    if (wait > 0) { await enqueue("club-launch", { ids: ids.slice(i), text }, { delayMs: wait }); return; }
    const msg = await clubText(m.id, "lancamento", { text });
    if (msg) await sendText(m.phone, msg);
    await humanDelay();
  }
}

// Mensagem para o embaixador: aprovado (link do painel + regras) ou subiu de nível
export async function ambMsg(id: string, kind: "aprovado" | "nivel") {
  const s = await getSettings();
  if (kind === "aprovado" && !s.referral.ambMsgApprove) return;
  if (kind === "nivel" && !s.referral.ambMsgLevel) return;
  const r = await db.referral.findUnique({ where: { id } });
  if (!r?.phone || r.pendingAt) return;
  if (await db.optOut.findUnique({ where: { phone: r.phone } })) return;
  const { ambText } = await import("../lib/ambMsg");
  const text = await ambText(id, kind);
  if (!text) return;
  const wait = await reserveSlot();
  if (wait > 0) { await enqueue("amb-msg", { id, kind }, { delayMs: wait }); return; }
  await sendText(r.phone, text);
}
