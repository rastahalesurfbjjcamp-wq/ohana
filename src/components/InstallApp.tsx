"use client";
// Botão "Instalar app" no menu: no Android instala direto; no iPhone mostra o passo a passo.
import { useEffect, useState } from "react";
import { Smartphone } from "lucide-react";

type BIP = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

export function InstallApp() {
  const [evt, setEvt] = useState<BIP | null>(null);
  const [standalone, setStandalone] = useState(true);
  const [ios, setIos] = useState(false);
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const sa = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
    setStandalone(sa);
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent));
    const on = (e: Event) => { e.preventDefault(); setEvt(e as BIP); };
    window.addEventListener("beforeinstallprompt", on);
    return () => window.removeEventListener("beforeinstallprompt", on);
  }, []);
  if (standalone || (!evt && !ios)) return null;
  return (
    <div className="inst">
      <button type="button" className="inst-b" onClick={async () => { if (evt) { await evt.prompt(); setEvt(null); } else setHelp((h) => !h); }}>
        <Smartphone size={16} /> Instalar app no celular
      </button>
      {help && <p className="inst-h">No Safari, toque em Compartilhar (o quadrado com a seta) e depois em <b>Adicionar à Tela de Início</b>.</p>}
    </div>
  );
}
