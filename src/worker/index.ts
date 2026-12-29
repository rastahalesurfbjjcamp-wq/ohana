// Worker do Hub: agendamentos, relatórios, mensagem de volta e comandos do grupo de resultados.
// Roda num serviço separado do painel (npm run worker).
import { Worker, type Job } from "bullmq";
import { db } from "../lib/db";
import { redis, queue, enqueue } from "../lib/queue";
import { syncGroups, sendWinback } from "../lib/groups";
import { dailyReport, weeklyReport } from "../lib/report";
import { handleCommand } from "../lib/commands";
import { transcribe } from "../lib/ai";
import { evolution } from "../lib/evolution";
import { getSettings } from "../lib/settings";
import { humanDelay, reserveSlot, sendMedia, sendText, sentByBot, sendableJids } from "../lib/send";
import { ensureClubAutoDiscount, ensureMemberCode, scanClub } from "../lib/club";
import { hhmmLocal, isoDayLocal, nowLocal } from "../lib/time";
import { dueBroadcasts, leadWelcome, runBroadcast, sendPollLink, waitlistNotify, clubMsg, clubLaunch, ambMsg } from "./jobs2";
import { scanFirstPurchases, scanRecovery, scanRepurchase, sendDueRecovery } from "../lib/recovery";
import { runFunnels } from "../lib/funnels";
import { assistantReply } from "../lib/assistant";
import { refreshReferralUsage } from "../lib/referral";

type Marks = { payday?: string; daily?: string; weekly?: string; sync?: number; scan?: number; repurchase?: string; referral?: number; club?: number; clubDay?: string; perks?: number; autoScan?: number; lists?: number; wa?: number; monthly?: string; autoDisc?: number; resumoPush?: string; health?: number; healthOrder?: string; healthScan?: number };

async function getMarks(): Promise<Marks> {
  const r = await db.setting.findUnique({ where: { key: "_marks" } });
  return (r?.value as Marks) ?? {};
}
async function setMarks(m: Marks) {
  const cur = await getMarks();
  const value = { ...cur, ...m };
  await db.setting.upsert({ where: { key: "_marks" }, create: { key: "_marks", value }, update: { value } });
}

async function resultsGroups() {
  return db.group.findMany({ where: { isResults: true, archived: false } });
}

// Relatório vai para o grupo de resultados ou para o privado dos admins com número cadastrado
async function postToResults(text: string) {
  const s = await getSettings();
  if (s.report.target === "privado") {
    const users = await db.user.findMany({ where: { phone: { not: null }, role: "ADMIN" } });
    if (users.length) {
      for (const u of users) await sendText(u.phone!, text);
      return;
    }
  }
  for (const g of await resultsGroups()) await sendText(g.jid, text);
}

// Roda a cada minuto
async function tick() {
  // 1. Agendamentos que chegaram na hora
  const due = await db.scheduledMessage.findMany({ where: { status: "SCHEDULED", sendAt: { lte: new Date() } }, take: 20 });
  for (const m of due) {
    const r = await db.scheduledMessage.updateMany({ where: { id: m.id, status: "SCHEDULED" }, data: { status: "SENDING" } });
    if (r.count) await enqueue("send-scheduled", { id: m.id }, { jobId: `send-${m.id}-${m.sendAt.getTime()}` });
  }

  await dueBroadcasts();
  await (await import("../lib/polls")).duePolls().catch((e) => console.error("[votações]", e));
  // Automações: passos que chegaram na hora (a cada minuto) e gatilhos de pedido/carrinho (a cada 5 minutos)
  {
    const A = await import("../lib/automations");
    await A.runDue().catch((e) => console.error("[automações]", e));
    const mk = await getMarks();
    if (!mk.autoScan || Date.now() - mk.autoScan > 5 * 60_000) { await setMarks({ autoScan: Date.now() }); await A.scanAutomationEvents().catch((e) => console.error("[automações gatilhos]", e)); }
    // Campanhas agendadas e listas por regra (atualizam a cada 6 horas)
    await (await import("../lib/campaigns")).runCampaigns().catch((e) => console.error("[campanhas]", e));
    await (await import("../lib/chatSchedule")).runChatSchedules().catch((e) => console.error("[agendadas atendimento]", e));
    if (!mk.lists || Date.now() - mk.lists > 6 * 3600_000) { await setMarks({ lists: Date.now() }); await (await import("../lib/audience")).refreshAllLists().catch((e) => console.error("[listas]", e)); }
  }
  const lite = process.env.HUB_LITE === "1"; // Hub simples: só WhatsApp, sem loja
  // Saúde da Hub: confere tudo quando entra venda nova (olha a cada 5 min) e de hora em hora
  if (process.env.DEMO_MODE !== "1") {
    const hm = await getMarks();
    if (!hm.healthScan || Date.now() - hm.healthScan > 5 * 60_000) {
      await setMarks({ healthScan: Date.now() });
      let newest: string | undefined;
      if (!lite) newest = (await import("../lib/store").then((x) => x.recentOrders(1, "financial_status:paid")).catch(() => []))[0]?.name;
      if (newest && newest !== hm.healthOrder) {
        await setMarks({ healthOrder: newest, health: Date.now() });
        if (hm.healthOrder) await enqueue("health", { trigger: `venda ${newest}` }, { jobId: `health-${newest}` });
      } else if (!hm.health || Date.now() - hm.health > 3600_000) {
        await setMarks({ health: Date.now() });
        await enqueue("health", { trigger: "de hora em hora" }, { jobId: `health-h-${Math.floor(Date.now() / 3600_000)}` });
      }
    }
  }
  if (!lite) await sendDueRecovery().catch((e) => console.error("[recuperação]", e));
  await runFunnels().catch((e) => console.error("[funis]", e));
  if (!lite) await import("../lib/ledger").then((m) => m.syncLedger()).catch((e) => console.error("[comissoes]", e));
  // histórico dos cupons: guarda meses fechados aos poucos (não muda mais, então só busca uma vez)
  if (!lite && process.env.DEMO_MODE !== "1") await import("../lib/couponHistory").then((m) => m.syncCouponHistory(4)).catch((e) => console.error("[cupons]", e));

  // demonstração: volta tudo ao original de madrugada
  if (process.env.DEMO_MODE === "1" && hhmmLocal() >= "03:00") await (await import("../lib/demo/seed")).ensureDemoSeed().catch((e) => console.error("[demo]", e));
  const s = await getSettings();
  const marks = await getMarks();
  const today = isoDayLocal();
  const hhmm = hhmmLocal();

  // 2. Relatório diário
  if (s.report.enabled && hhmm >= s.report.time && marks.daily !== today) {
    await setMarks({ daily: today });
    await enqueue("daily-report", { day: today }, { jobId: `daily-${today}` });
  }

  // 3. Resumo semanal
  if (s.report.weeklyEnabled && nowLocal().getDay() === s.report.weeklyDay && hhmm >= s.report.weeklyTime && marks.weekly !== today) {
    await setMarks({ weekly: today });
    await postToResults(await weeklyReport());
  }
  // 4. Fechamento do mês anterior, todo dia 1
  if (s.report.monthlyEnabled && today.slice(8) === "01" && hhmm >= s.report.monthlyTime && marks.monthly !== today) {
    await setMarks({ monthly: today });
    const { monthlyClosing } = await import("../lib/monthly");
    await postToResults(await monthlyClosing()).catch((e) => console.error("[fechamento]", e));
  }
  // Dia 1: lembrete para pagar as comissões dos atletas do mês anterior
  if (!lite && today.slice(8) === "01" && hhmm >= "09:00" && marks.payday !== today) {
    await setMarks({ payday: today });
    const partners = await db.referral.count({ where: { kind: { in: ["atleta", "influenciador"] }, active: true } });
    if (partners) {
      const prev = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
      await db.task.create({ data: { title: `Pagar comissões dos atletas de ${prev.slice(5)}/${prev.slice(0, 4)}`, description: "Veja os valores em Atletas e influenciadores e marque cada um como pago.", priority: "alta", dueDate: new Date() } });
      await postToResults(`*Dia de pagar os atletas*\nAs comissões de ${prev.slice(5)}/${prev.slice(0, 4)} estão em Atletas e influenciadores, no painel.`).catch(() => {});
    }
  }

  // Custos fixos que o Leonardo passou (lança uma vez; depois ele edita em Custos e impostos)
  if (!lite && process.env.DEMO_MODE !== "1" && !(await db.setting.findUnique({ where: { key: "_seed_fixed_2611" } })) && (await db.setting.create({ data: { key: "_seed_fixed_2611", value: { at: new Date().toISOString() } } }).catch(() => null))) {
    const have = (await db.cost.findMany({ where: { kind: "FIXED" }, select: { description: true } })).map((c) => c.description.trim().toLowerCase());
    for (const [description, amount] of [["Nunes", 3500], ["Atletas", 2200], ["Aluguel", 1500], ["Tráfego", 2000], ["Contabilidade", 560], ["Site", 297], ["Claude", 550], ["Canva", 35]] as const) {
      if (!have.includes(description.toLowerCase())) await db.cost.create({ data: { kind: "FIXED", description, amount, recurring: true, source: "painel", createdBy: "Hub" } }).catch(() => null);
    }
  }
  // Nível de embaixador que o Leonardo pediu (06/12): Gabriel Alves para Ouro, Kauan Arrila para Prata. Roda uma vez.
  if (!lite && process.env.DEMO_MODE !== "1" && !(await db.setting.findUnique({ where: { key: "_seed_amb_0612" } })) && (await db.setting.create({ data: { key: "_seed_amb_0612", value: { at: new Date().toISOString() } } }).catch(() => null))) {
    const { ambProgram } = await import("../lib/ambassador");
    const p = await ambProgram();
    const log: string[] = [];
    for (const [a, b, key] of [["gabriel", "alves", "ouro"], ["kauan", "arril", "prata"]] as const) {
      const lv = p.levels.find((l) => l.key === key);
      const found = await db.referral.findMany({ where: { AND: [{ name: { contains: a, mode: "insensitive" } }, { name: { contains: b, mode: "insensitive" } }] }, select: { id: true, name: true } });
      if (lv && found.length === 1) { await db.referral.update({ where: { id: found[0].id }, data: { level: lv.key, commissionPct: lv.pct } }); log.push(`${found[0].name}: ${lv.name}`); }
      else log.push(`${a} ${b}: ${found.length} encontrados, nada mudado`);
    }
    await db.setting.update({ where: { key: "_seed_amb_0612" }, data: { value: { at: new Date().toISOString(), log } } }).catch(() => null);
    console.log("[embaixadores]", log.join(" | "));
  }
  if (!lite && process.env.DEMO_MODE !== "1") await import("./seed0712").then((m) => m.seed0712()).catch((e) => console.error("[club 07/12]", e));
  if (!lite && process.env.DEMO_MODE !== "1") await import("./seed0712b").then((m) => m.seed0712b()).catch((e) => console.error("[club 07/12b]", e));
  if (!lite && process.env.DEMO_MODE !== "1") await import("./seed1012").then((m) => m.seed1012()).catch((e) => console.error("[ricardin 10/12]", e));
  if (!lite && process.env.DEMO_MODE !== "1") await import("./seed1012b").then((m) => m.seed1012b()).catch((e) => console.error("[ricardin team 10/12]", e));
  if (!lite && process.env.DEMO_MODE !== "1") await import("./seed1112").then((m) => m.seed1112()).catch((e) => console.error("[club grupo 11/12]", e));
  if (!lite && process.env.DEMO_MODE !== "1") await import("./seed1412").then((m) => m.seed1412()).catch((e) => console.error("[club 14/12]", e));
  if (!lite && process.env.DEMO_MODE !== "1") await import("./seed2012").then((m) => m.seed2012()).catch((e) => console.error("[club 20/12]", e));
  if (!lite && process.env.DEMO_MODE !== "1") await import("./seed2112").then((m) => m.seed2112()).catch((e) => console.error("[amb 21/12]", e));
  if (!lite && process.env.DEMO_MODE !== "1") await import("./seed2112c").then((m) => m.seed2112c()).catch((e) => console.error("[club 21/12c]", e));
  // Aviso no celular de venda nova na loja (a cada minuto) e resumo do dia anterior (11h59)
  if (!lite && process.env.DEMO_MODE !== "1") {
    const R = await import("../lib/resumo");
    await R.notifyNewOrders().catch((e) => console.error("[aviso de venda]", e));
    const nc = await (await import("../lib/notify")).getNotif().catch(() => null);
    if (nc?.daily.on && hhmm >= nc.daily.time && marks.resumoPush !== today) {
      await setMarks({ resumoPush: today });
      await R.sendDailyResumo().catch((e) => console.error("[resumo do dia]", e));
    }
  }
  // Recuperação e primeira compra a cada 5 minutos
  if (!lite && (!marks.scan || Date.now() - marks.scan > 5 * 60_000)) {
    await setMarks({ scan: Date.now() });
    await enqueue("recovery-scan", {}, { jobId: `scan-${Date.now()}` });
  }
  // Recompra uma vez por dia, às 11h
  if (!lite && hhmm >= "11:00" && marks.repurchase !== today) {
    await setMarks({ repurchase: today });
    await scanRepurchase().catch((e) => console.error("[recompra]", e));
  }
  // Estado real da conexão do WhatsApp a cada 2 minutos (o aviso da Evolution às vezes não chega)
  if (!marks.wa || Date.now() - marks.wa > 2 * 60_000) {
    await setMarks({ wa: Date.now() });
    const state = await evolution.connectionState().catch(() => null);
    if (state && state !== "unknown") await db.setting.upsert({ where: { key: "_whatsapp" }, create: { key: "_whatsapp", value: { state, at: new Date().toISOString() } }, update: { value: { state, at: new Date().toISOString() } } }).catch(() => null);
  }
  // Desconto automático do clube na loja (cria uma vez; tenta de novo a cada 10 minutos se falhar)
  if (!lite && s.club.enabled && !s.club.autoDiscountId && (!marks.autoDisc || Date.now() - marks.autoDisc > 10 * 60_000)) {
    await setMarks({ autoDisc: Date.now() });
    await ensureClubAutoDiscount().catch((e) => console.error("[clube desconto automático]", e));
  }
  // Membros que pagaram e ainda estão sem cupom: tenta criar de novo a cada minuto
  if (!lite) {
    const semCupom = await db.clubMember.findMany({ where: { code: null, status: { not: "cancelado" } }, select: { id: true }, take: 10 }).catch(() => []);
    for (const m of semCupom) await ensureMemberCode(m.id).catch(() => null);
  }
  // Clube de fidelidade: pontos das compras e cupom de quem atrasou, a cada 30 minutos
  if (!lite && (!marks.club || Date.now() - marks.club > 15 * 60_000)) {
    await setMarks({ club: Date.now() });
    await scanClub().catch((e) => console.error("[clube]", e));
  }
  // Club: níveis por tempo e cupom de aniversário uma vez por dia; brindes (pedido R$ 0) a cada 10 minutos
  if (!lite && s.club.enabled && hhmm >= "08:00" && marks.clubDay !== today) {
    await setMarks({ clubDay: today });
    await (await import("../lib/clubPlus")).clubDaily();
  }
  if (!lite && s.club.enabled && (!marks.perks || Date.now() - marks.perks > 10 * 60_000)) {
    await setMarks({ perks: Date.now() });
    await (await import("../lib/clubPlus")).processPerks().catch((e) => console.error("[club brindes]", e));
  }
  // Uso dos cupons do Indique e ganhe a cada 6 horas
  if (!lite && (!marks.referral || Date.now() - marks.referral > 6 * 3600_000)) {
    await setMarks({ referral: Date.now() });
    await refreshReferralUsage().catch(() => {});
  }

  // 4. Sincroniza os grupos a cada 6 horas (pega quem saiu com o sistema fora do ar)
  if (!marks.sync || Date.now() - marks.sync > 6 * 3600_000) {
    await setMarks({ sync: Date.now() });
    await enqueue("sync-groups", {}, { jobId: `sync-tick-${today}-${hhmm}` });
  }
}

async function sendScheduled(id: string, job: Job) {
  const m = await db.scheduledMessage.findUnique({ where: { id } });
  if (!m || m.status !== "SENDING") return;
  const done = new Set<string>(((job.data as { done?: string[] }).done ?? []) as string[]);
  try {
    for (const jid of await sendableJids(m.groupJids)) {
      if (done.has(jid)) continue;
      const wait = await reserveSlot();
      if (wait > 0) {
        // passou do limite da hora: continua depois, sem repetir os grupos que já receberam
        await enqueue("send-scheduled", { id, done: [...done] }, { delayMs: wait, jobId: `send-${id}-${Date.now()}` });
        return;
      }
      // sequência: a primeira marca todos, as seguintes vão logo depois, na ordem
      const seq = [{ text: m.text, mediaUrl: m.mediaUrl, mediaType: m.mediaType }, ...(((m.parts ?? []) as { text: string; mediaUrl?: string | null; mediaType?: string | null }[]))];
      for (const [i, part] of seq.entries()) {
        if (i > 0) await new Promise((r) => setTimeout(r, 2500));
        const mention = i === 0 && m.mentionAll && jid.endsWith("@g.us"); // contato no privado não tem "marcar todos"
        if (part.mediaUrl && part.mediaType) await sendMedia(jid, { url: part.mediaUrl, type: part.mediaType as "image" | "video" | "document", caption: part.text }, { mentionAll: mention });
        else if (part.text) await sendText(jid, part.text, { mentionAll: mention });
      }
      done.add(jid);
      await job.updateData({ ...job.data, done: [...done] });
      await humanDelay();
    }
    if (m.repeat === "daily" || m.repeat === "weekly") {
      const next = new Date(m.sendAt.getTime() + (m.repeat === "daily" ? 1 : 7) * 864e5);
      await db.scheduledMessage.update({ where: { id }, data: { status: "SCHEDULED", sendAt: next, sentCount: { increment: done.size }, error: null } });
    } else {
      await db.scheduledMessage.update({ where: { id }, data: { status: "SENT", sentCount: { increment: done.size }, error: null } });
    }
  } catch (e) {
    await db.scheduledMessage.update({ where: { id }, data: { status: "FAILED", error: String(e).slice(0, 500) } });
    throw e;
  }
}

type CommandJob = {
  groupJid: string;
  messageId: string;
  fromMe: boolean;
  fromPhone: string;
  text: string;
  audio: { mimetype: string; base64: string | null } | null;
};

async function runCommand(d: CommandJob) {
  if (d.fromMe && (await sentByBot(d.messageId))) return; // foi o próprio sistema que mandou

  // Só números autorizados (cadastrados nos acessos) ou o próprio número conectado
  if (!d.fromMe) {
    const users = await db.user.findMany({ where: { phone: { not: null } }, select: { phone: true } });
    const ok = users.some((u) => u.phone && (u.phone === d.fromPhone || u.phone.endsWith(d.fromPhone.slice(-8))));
    if (!ok) return;
  }
  const from = d.fromMe ? "dono" : d.fromPhone;

  let text = d.text;
  if (d.audio) {
    try {
      const b64 = d.audio.base64 ?? (await evolution.mediaBase64(d.messageId)).base64;
      text = await transcribe(b64, d.audio.mimetype);
    } catch (e) {
      console.error("[transcrição]", e);
      await sendText(d.groupJid, "Não consegui ouvir esse áudio. Pode mandar por escrito?");
      return;
    }
  }

  try {
    const reply = await handleCommand(from, text, !!d.audio);
    if (reply) await sendText(d.groupJid, reply);
  } catch (e) {
    console.error("[comando]", e);
    await db.commandLog.create({ data: { fromPhone: from, input: text, wasAudio: !!d.audio, status: "error", reply: String(e).slice(0, 500) } });
    await sendText(d.groupJid, "Deu um erro ao fazer isso. Tente de novo em alguns minutos.");
  }
}

async function main() {
  // demonstração: respostas fictícias no lugar de Shopify, Meta e WhatsApp
  if (process.env.DEMO_MODE === "1") (await import("../lib/demo/patch")).installDemoFetch();
  // Atualiza os eventos do webhook da Evolution quando a lista muda (ex.: entregue/lida)
  void import("../lib/funnelMigrate").then((m) => m.migrateFunnels()).catch((e) => console.error("[funis-migrar]", e));
  void (async () => {
    try {
      const { evolution, WEBHOOK_VERSION } = await import("../lib/evolution");
      const { db } = await import("../lib/db");
      const cur = await db.setting.findUnique({ where: { key: "_webhook_v" } });
      if ((cur?.value as { v?: number } | undefined)?.v !== WEBHOOK_VERSION && process.env.DEMO_MODE !== "1") {
        await evolution.setWebhook();
        await db.setting.upsert({ where: { key: "_webhook_v" }, create: { key: "_webhook_v", value: { v: WEBHOOK_VERSION } }, update: { value: { v: WEBHOOK_VERSION } } });
      }
    } catch (e) {
      console.error("[webhook-set]", String(e).slice(0, 200));
    }
  })();
  // toda atualização da Hub (novo deploy reinicia o worker): confere o sistema 2 minutos depois de subir
  if (process.env.DEMO_MODE !== "1") void enqueue("health", { trigger: "atualização da Hub" }, { delayMs: 120_000, jobId: `health-boot-${Date.now()}` }).catch(() => null);
  const worker = new Worker(
    "hub",
    async (job) => {
      switch (job.name) {
        case "tick":
          return tick();
        case "send-scheduled":
          return sendScheduled(job.data.id, job);
        case "winback":
          return sendWinback(job.data.eventId);
        case "sync-groups":
          return syncGroups();
        case "daily-report":
          return postToResults(await dailyReport(job.data.day, { withTip: true }));
        case "command":
          return runCommand(job.data as CommandJob);
        case "broadcast":
          return runBroadcast(job.data.id);
        case "poll-link":
          return sendPollLink(job.data.pollId);
        case "lead-welcome":
          return leadWelcome(job.data.leadId);
        case "recovery-scan":
          await scanRecovery();
          return scanFirstPurchases();
        case "assistant":
          return assistantReply(job.data.phone, job.data.audioId);
        case "waitlist-notify":
          return waitlistNotify(job.data.ids);
        case "club-msg":
          return clubMsg(job.data.memberId, job.data.kind, { pts: job.data.pts, order: job.data.order, tier: job.data.tier, code: job.data.code });
        case "health":
          return (await import("../lib/health")).runHealth(String(job.data.trigger ?? "manual"));
        case "amb-msg":
          return ambMsg(job.data.id, job.data.kind);
        case "club-launch":
          return clubLaunch(job.data.ids, job.data.text);
      }
    },
    { connection: redis(), concurrency: 4 },
  );

  worker.on("failed", (job, err) => console.error(`[job ${job?.name}]`, err.message));

  await queue().upsertJobScheduler("tick-every-minute", { every: 60_000 }, { name: "tick" });
  console.log("Worker do Hub rodando");

  const stop = async () => {
    await worker.close();
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
