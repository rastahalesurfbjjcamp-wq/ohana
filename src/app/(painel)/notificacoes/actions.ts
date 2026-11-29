"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { ALL_EVENTS, getNotif, saveNotif, testAll, testDevices, testLink, TPL_DEFAULT, vapid, type NotifEvent } from "@/lib/notify";

async function admin() {
  const s = await getSession();
  if (!s) redirect("/login");
  if (s.role !== "ADMIN") throw new Error("Só o administrador mexe nas notificações");
  return s;
}
const back = (q = "") => { revalidatePath("/notificacoes"); redirect(`/notificacoes${q}`); };

export async function saveLink(f: FormData) {
  await admin();
  const cfg = await getNotif();
  const id = String(f.get("id") ?? "") || `l${Date.now().toString(36)}`;
  const name = String(f.get("name") ?? "").trim().slice(0, 40) || "Sem nome";
  const url = String(f.get("url") ?? "").trim();
  const events = ALL_EVENTS.filter((k) => f.get(`ev_${k}`) === "on") as NotifEvent[];
  const on = f.get("on") === "on";
  const cur = cfg.links.find((l) => l.id === id);
  if (!cur && !/^https:\/\/api\.pushcut\.io\//.test(url)) back(`?abrir=novo&erro=${encodeURIComponent("Cole o link de notificação do Pushcut (começa com https://api.pushcut.io/)")}`);
  if (url && !/^https:\/\/api\.pushcut\.io\//.test(url)) back(`?abrir=${id}&erro=${encodeURIComponent("O link precisa começar com https://api.pushcut.io/")}`);
  const link = { id, name, url: url || cur?.url || "", events, on };
  cfg.links = cur ? cfg.links.map((l) => (l.id === id ? link : l)) : [...cfg.links, link];
  await saveNotif(cfg);
  back(`?abrir=${id}&ok=salvo`);
}
export async function removeLink(f: FormData) {
  await admin();
  const cfg = await getNotif();
  cfg.links = cfg.links.filter((l) => l.id !== String(f.get("id")));
  await saveNotif(cfg);
  back();
}
export async function testOneLink(f: FormData) {
  await admin();
  const id = String(f.get("id"));
  try { await testLink(id); } catch (e) { back(`?abrir=${id}&erro=${encodeURIComponent(String(e).replace(/^Error: /, ""))}`); }
  back(`?abrir=${id}&ok=teste`);
}

export async function saveTpl(f: FormData) {
  await admin();
  const k = String(f.get("k")) as keyof typeof TPL_DEFAULT;
  if (!(k in TPL_DEFAULT)) return;
  const cfg = await getNotif();
  if (f.get("reset") === "1") delete cfg.tpl[k];
  else cfg.tpl[k] = { t: String(f.get("t") ?? "").slice(0, 120), b: String(f.get("b") ?? "").slice(0, 240) };
  await saveNotif(cfg);
  back(`?msg=${k}&ok=salvo`);
}

export async function saveDaily(f: FormData) {
  await admin();
  const cfg = await getNotif();
  const t = String(f.get("time") ?? "11:59");
  cfg.daily = { on: f.get("on") === "on", time: /^\d{2}:\d{2}$/.test(t) ? t : "11:59" };
  await saveNotif(cfg);
  back("?ok=resumo");
}
export async function sendResumoNow() {
  await admin();
  const n = await (await import("@/lib/resumo")).sendDailyResumo();
  back(`?ok=${n ? "resumo-enviado" : "sem-destino"}`);
}

/* Hub instalado no celular */
export async function pushKey() {
  await admin();
  return (await vapid()).publicKey;
}
export async function savePushSub(sub: { endpoint: string; keys: { p256dh: string; auth: string } }, label: string) {
  const s = await admin();
  if (!sub?.endpoint?.startsWith("https://") || !sub.keys?.p256dh || !sub.keys?.auth) throw new Error("Inscrição inválida");
  await db.pushSub.upsert({ where: { endpoint: sub.endpoint }, create: { endpoint: sub.endpoint, keys: sub.keys, label: label.slice(0, 60), userId: s.userId }, update: { keys: sub.keys, label: label.slice(0, 60), userId: s.userId } });
  revalidatePath("/notificacoes");
}
export async function removeDevice(f: FormData) {
  await admin();
  await db.pushSub.delete({ where: { id: String(f.get("id")) } }).catch(() => null);
  back();
}
export async function saveDeviceEvents(f: FormData) {
  await admin();
  const events = ALL_EVENTS.filter((k) => f.get(`ev_${k}`) === "on");
  await db.pushSub.update({ where: { id: String(f.get("id")) }, data: { events } }).catch(() => null);
  back(`?aparelho=${String(f.get("id"))}&ok=salvo`);
}
export async function testDevice() {
  await admin();
  const n = await testDevices();
  back(`?ok=${n ? "teste-app" : "sem-aparelho"}`);
}

export async function testEverything() {
  await admin();
  const n = await testAll();
  const r = await (await import("@/lib/resumo")).sendDailyResumo().catch(() => 0);
  back(`?ok=${n + r ? "teste-todos" : "sem-destino"}`);
}
