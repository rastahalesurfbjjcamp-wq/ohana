// Avisos da Appmax (Pix pago, cobrança mensal, cancelamento). Responde rápido e é seguro repetir.
import { NextResponse } from "next/server";
import { handleAppmaxEvent } from "@/lib/clubSubscribe";

export async function POST(req: Request) {
  let body: { event?: string; data?: Record<string, unknown> } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  try {
    const r = await handleAppmaxEvent(body);
    // últimos avisos recebidos, para conferir na tela da Academy se a Appmax está mandando tudo
    await (async () => {
      const { db } = await import("@/lib/db");
      const row = await db.setting.findUnique({ where: { key: "_appmax_log" } });
      const list = ((row?.value as { at: string; ev: string; r: string }[] | undefined) ?? []).slice(0, 29);
      list.unshift({ at: new Date().toISOString(), ev: String(body.event ?? ""), r: String(r) });
      await db.setting.upsert({ where: { key: "_appmax_log" }, create: { key: "_appmax_log", value: list }, update: { value: list } });
    })().catch(() => null);
    return NextResponse.json({ ok: true, r });
  } catch (e) {
    console.error("[appmax webhook]", body.event, String(e).slice(0, 200));
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
