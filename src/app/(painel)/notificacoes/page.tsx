import Link from "next/link";
import { Bell, CalendarClock, Crown, GraduationCap, Plus, Send, ShoppingBag, Smartphone, TriangleAlert, X } from "lucide-react";
import { Header } from "@/components/ui";
import { ToggleCard } from "@/components/fields";
import { PushSetup } from "@/components/PushSetup";
import { db } from "@/lib/db";
import { EVENTS, fill, getNotif, TPL_DEFAULT, TPL_SAMPLE, tplOf } from "@/lib/notify";
import { testEverything, pushKey, removeDevice, removeLink, saveDaily, saveDeviceEvents, saveLink, savePushSub, saveTpl, sendResumoNow, testDevice, testOneLink } from "./actions";

export const dynamic = "force-dynamic";

const OK: Record<string, string> = {
  salvo: "Salvo.", teste: "Teste enviado. Confira o celular.", "teste-app": "Teste enviado para os aparelhos com o Hub instalado.",
  "sem-aparelho": "Nenhum aparelho ativo ainda. Abra o Hub instalado no celular e toque em Ativar neste aparelho.",
  "teste-todos": "Mandei um exemplo de cada aviso e o resumo de ontem para todos os aparelhos e links.", resumo: "Resumo do dia salvo.", "resumo-enviado": "Resumo de ontem enviado.", "sem-destino": "Ninguém marcou o resumo do dia para receber.",
};
const ICON = { loja: [ShoppingBag, "t-l"], clube: [Crown, "t-s"], academy: [GraduationCap, "t-k"], recusada: [TriangleAlert, "t-c"] } as const;
const evLabel = (evs: string[]) => EVENTS.filter((e) => evs.includes(e.k)).map((e) => e.label.replace(/^Venda na |^Venda da |^Assinatura do /, "")).join(", ") || "nada marcado";
const mask = (u: string) => u.replace(/^(https:\/\/api\.pushcut\.io\/)([^/]+)/, (_, a, b) => `${a}${b.slice(0, 3)}••••••`);
const when = (d: Date | null) => (d ? new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(d) : "ainda sem envio");

export default async function Notificacoes({ searchParams }: { searchParams: Promise<{ abrir?: string; msg?: string; aparelho?: string; ok?: string; erro?: string }> }) {
  const sp = await searchParams;
  const [cfg, devices] = await Promise.all([getNotif(), db.pushSub.findMany({ orderBy: { createdAt: "asc" } })]);
  const open = sp.abrir ? (sp.abrir === "novo" ? { id: "", name: "", url: "", events: ["loja", "clube", "academy", "recusada", "resumo"], on: true } : cfg.links.find((l) => l.id === sp.abrir)) : undefined;
  const dev = sp.aparelho ? devices.find((d) => d.id === sp.aparelho) : undefined;
  const msgK = sp.msg && sp.msg in TPL_DEFAULT ? (sp.msg as keyof typeof TPL_DEFAULT) : undefined;
  const close = <div className="row" style={{ justifyContent: "flex-end", marginBottom: -28 }}><Link className="menu-b" href="/notificacoes" aria-label="Fechar"><X size={16} /></Link></div>;
  const flash = (sp.ok && OK[sp.ok]) || sp.erro ? <div className={sp.erro ? "err" : "ok"} style={{ marginBottom: 4 }}>{sp.erro ?? OK[sp.ok!]}</div> : null;

  return (
    <>
      <Header title="Notificações" lede="Quem recebe cada aviso de venda e como a mensagem aparece.">
        <form action={testEverything}><button className="btn sm" type="submit"><Send size={14} /> Testar todos os avisos</button></form>
      </Header>
      {!open && !msgK && !dev && flash}

      <h3 className="isec">Hub no celular</h3>
      <div className="igrid">
        {devices.map((d) => {
          const evs = (d.events as string[] | null) ?? EVENTS.map((e) => e.k);
          return (
            <Link key={d.id} href={sp.aparelho === d.id ? "/notificacoes" : `/notificacoes?aparelho=${d.id}`} className={`itile${sp.aparelho === d.id ? " on" : ""}`}>
              <span className="tile t-l"><Smartphone size={18} /></span>
              <div style={{ flex: 1, minWidth: 0 }}><b>{d.label ?? "Aparelho"}</b><small>{evLabel(evs).toLowerCase()} · último aviso {when(d.lastOk)}</small></div>
              <span className="chip c-l">Ativo</span>
            </Link>
          );
        })}
        <PushSetup getKey={pushKey} save={savePushSub} />
      </div>
      {dev && (
        <section className="pnl" style={{ padding: 22 }}>
          {close}
          <form action={saveDeviceEvents} className="stack">
            <input type="hidden" name="id" value={dev.id} />
            <div><h3 style={{ fontSize: 15 }}>{dev.label ?? "Aparelho"}</h3><p className="mut" style={{ fontSize: 13, marginTop: 4 }}>O que chega neste aparelho.</p></div>
            {flash}
            <div className="cols c-1-1" style={{ gap: 10 }}>
              {EVENTS.map((e) => <ToggleCard key={e.k} name={`ev_${e.k}`} title={e.label} sub={e.sub} defaultChecked={((dev.events as string[] | null) ?? EVENTS.map((x) => x.k)).includes(e.k)} />)}
            </div>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <button className="btn pri" type="submit">Salvar</button>
              <button className="btn ghost" formAction={testDevice}><Send size={14} /> Mandar teste</button>
              <button className="btn ghost" formAction={removeDevice} style={{ marginLeft: "auto" }}>Tirar este aparelho</button>
            </div>
          </form>
        </section>
      )}

      <h3 className="isec">Pushcut · {cfg.links.length} link{cfg.links.length === 1 ? "" : "s"}</h3>
      <div className="igrid">
        {cfg.links.map((l) => (
          <Link key={l.id} href={sp.abrir === l.id ? "/notificacoes" : `/notificacoes?abrir=${l.id}`} className={`itile${sp.abrir === l.id ? " on" : ""}`}>
            <span className="tile brand"><Bell size={19} color="#f87171" /></span>
            <div style={{ flex: 1, minWidth: 0 }}><b>{l.name}</b><small>{evLabel(l.events)}</small></div>
            <span className={`chip ${l.on ? "c-l" : "c-n"}`}>{l.on ? "Ligado" : "Desligado"}</span>
          </Link>
        ))}
        <Link href={sp.abrir === "novo" ? "/notificacoes" : "/notificacoes?abrir=novo"} className={`itile${sp.abrir === "novo" ? " on" : ""}`}>
          <span className="tile t-n"><Plus size={18} /></span>
          <div style={{ flex: 1, minWidth: 0 }}><b>Adicionar link</b><small>cada pessoa pode ter o seu</small></div>
        </Link>
      </div>
      {open && (
        <section className="pnl" style={{ padding: 22 }}>
          {close}
          <form action={saveLink} className="stack" autoComplete="off">
            <input type="hidden" name="id" value={open.id} />
            <div><h3 style={{ fontSize: 15 }}>{open.id ? `Pushcut · ${open.name}` : "Novo link do Pushcut"}</h3><p className="mut" style={{ fontSize: 13, marginTop: 4 }}>No app Pushcut, crie uma notificação, escolha o som e copie o link dela (Webhook).</p></div>
            {flash}
            <div className="cols c-1-1" style={{ gap: 12 }}>
              <div className="field"><label htmlFor="nl-name">Nome</label><input id="nl-name" className="in" name="name" defaultValue={open.name} placeholder="Ex.: Leonardo" /></div>
              <div className="field"><label htmlFor="nl-url">Link do Pushcut</label><input id="nl-url" className="in" name="url" placeholder={open.url ? `${mask(open.url)} (deixe vazio para manter)` : "https://api.pushcut.io/…"} /></div>
            </div>
            <div className="cols c-1-1" style={{ gap: 10 }}>
              {EVENTS.map((e) => <ToggleCard key={e.k} name={`ev_${e.k}`} title={e.label} sub={e.sub} defaultChecked={(open.events as string[]).includes(e.k)} />)}
            </div>
            <ToggleCard name="on" tone="s" title="Link ligado" sub="Desligue para pausar sem apagar" defaultChecked={open.on} />
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <button className="btn pri" type="submit">Salvar</button>
              {open.id && <button className="btn ghost" formAction={testOneLink}><Send size={14} /> Mandar teste</button>}
              {open.id && <button className="btn ghost" formAction={removeLink} style={{ marginLeft: "auto" }}>Apagar link</button>}
            </div>
          </form>
        </section>
      )}

      <h3 className="isec">Resumo do dia</h3>
      <section className="pnl" style={{ padding: 22 }}>
        {(sp.ok === "resumo" || sp.ok === "resumo-enviado" || sp.ok === "sem-destino") && flash}
        <form action={saveDaily} className="stack">
          <ToggleCard name="on" defaultChecked={cfg.daily.on} title="Resumo de ontem no celular" sub="Faturamento, lucro, ROAS e quanto falta pra pagar o mês. Toque e abre o resumo completo.">
            <div className="field" style={{ padding: "0 16px 14px", maxWidth: 220 }}><label htmlFor="rs-time">Horário</label><input id="rs-time" className="in" type="time" name="time" defaultValue={cfg.daily.time} /></div>
          </ToggleCard>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button className="btn pri" type="submit">Salvar</button>
            <button className="btn ghost" formAction={sendResumoNow}><CalendarClock size={14} /> Mandar o de ontem agora</button>
            <Link className="btn ghost" href="/resumo">Ver resumo</Link>
          </div>
        </form>
      </section>

      <h3 className="isec">Mensagem de cada aviso</h3>
      <div className="igrid">
        {(Object.keys(TPL_DEFAULT) as (keyof typeof TPL_DEFAULT)[]).map((k) => {
          const t = tplOf(cfg, k);
          const [I, tone] = ICON[k];
          return (
            <Link key={k} href={msgK === k ? "/notificacoes" : `/notificacoes?msg=${k}`} className={`itile${msgK === k ? " on" : ""}`}>
              <span className={`tile ${tone}`}><I size={17} /></span>
              <div style={{ flex: 1, minWidth: 0 }}><b>{fill(t.t, TPL_SAMPLE[k])}</b><small>{fill(t.b, TPL_SAMPLE[k])}</small></div>
              <span className="chip c-n">{cfg.tpl[k] ? "Editado" : "Editar"}</span>
            </Link>
          );
        })}
      </div>
      {msgK && (() => {
        const t = tplOf(cfg, msgK);
        return (
          <section className="pnl" style={{ padding: 22 }}>
            {close}
            <form action={saveTpl} className="stack">
              <input type="hidden" name="k" value={msgK} />
              <div><h3 style={{ fontSize: 15 }}>{EVENTS.find((e) => e.k === msgK)?.label}</h3><p className="mut" style={{ fontSize: 13, marginTop: 4 }}>Vale para o Pushcut e para o Hub no celular.</p></div>
              {flash}
              <div className="cols c-1-1" style={{ gap: 12 }}>
                <div className="field"><label htmlFor="tp-t">Título</label><input id="tp-t" className="in" name="t" defaultValue={t.t} /></div>
                <div className="field"><label htmlFor="tp-b">Texto</label><input id="tp-b" className="in" name="b" defaultValue={t.b} /></div>
              </div>
              <span className="hint">Variáveis: {"{cliente} {valor} {produtos} {plano} {motivo} {pedido} {cupom}"}</span>
              <div className="row" style={{ gap: 8 }}>
                <button className="btn pri" type="submit">Salvar</button>
                {cfg.tpl[msgK] && <button className="btn ghost" name="reset" value="1">Voltar ao padrão</button>}
              </div>
            </form>
          </section>
        );
      })()}
    </>
  );
}
