"use client";
// Botão "Ativar neste aparelho": inscreve o celular para receber as notificações do Hub
import { useEffect, useState } from "react";
import { Plus, Smartphone } from "lucide-react";

function b64ToBytes(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Celular Android";
  if (/Mac/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Computador Windows";
  return "Aparelho";
}

export function PushSetup({ getKey, save }: { getKey: () => Promise<string>; save: (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, label: string) => Promise<void> }) {
  const [st, setSt] = useState<"carregando" | "sem-suporte" | "instalar" | "pronto" | "ativo" | "negado" | "ativando">("carregando");
  const [err, setErr] = useState("");
  useEffect(() => {
    (async () => {
      const ios = /iPhone|iPad/.test(navigator.userAgent);
      const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) return setSt(ios && !standalone ? "instalar" : "sem-suporte");
      if (Notification.permission === "denied") return setSt("negado");
      const reg = await navigator.serviceWorker.register("/sw.js");
      const sub = await reg.pushManager.getSubscription();
      setSt(sub && Notification.permission === "granted" ? "ativo" : "pronto");
    })().catch(() => setSt("sem-suporte"));
  }, []);
  async function ativar() {
    setErr(""); setSt("ativando");
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { setSt(perm === "denied" ? "negado" : "pronto"); return; }
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const key = await getKey();
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) }));
      const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      await save({ endpoint: j.endpoint, keys: j.keys }, deviceName());
      setSt("ativo");
      new Audio("/coin.mp3").play().catch(() => null);
    } catch (e) {
      setErr(String(e).replace(/^Error: /, "").slice(0, 140)); setSt("pronto");
    }
  }
  const sub = st === "instalar" ? "No iPhone: toque em Compartilhar › Adicionar à Tela de Início e abra o Hub pelo ícone"
    : st === "negado" ? "As notificações foram bloqueadas. Libere nos Ajustes do celular, em Rasta Hale"
    : st === "sem-suporte" ? "Este navegador não recebe notificações. Use o Hub instalado no celular"
    : st === "ativo" ? "Este aparelho já recebe as notificações"
    : err || "Recebe as vendas aprovadas com o ícone do leão";
  const chip = st === "ativo" ? <span className="chip c-l">Ativo</span> : st === "pronto" || st === "ativando" ? <span className="chip c-s">{st === "ativando" ? "Ativando…" : "Ativar"}</span> : <span className="chip c-n">Desligado</span>;
  return (
    <button type="button" className="itile" onClick={st === "pronto" ? ativar : undefined} style={{ textAlign: "left", cursor: st === "pronto" ? "pointer" : "default", width: "100%" }}>
      <span className={`tile ${st === "ativo" ? "t-l" : "t-n"}`}>{st === "ativo" ? <Smartphone size={18} /> : <Plus size={18} />}</span>
      <div style={{ flex: 1, minWidth: 0 }}><b>{st === "ativo" ? "Este aparelho" : "Ativar neste aparelho"}</b><small>{sub}</small></div>
      {chip}
    </button>
  );
}

// Fica no painel: mantém o serviço de notificação ligado e toca a moeda quando chega venda com o Hub aberto
export function CoinListener() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => null);
    const audio = typeof Audio !== "undefined" ? new Audio("/coin.mp3") : null;
    const on = (e: MessageEvent) => { if ((e.data as { type?: string })?.type === "coin" && audio) { audio.currentTime = 0; audio.play().catch(() => null); } };
    navigator.serviceWorker.addEventListener("message", on);
    return () => navigator.serviceWorker.removeEventListener("message", on);
  }, []);
  return null;
}
