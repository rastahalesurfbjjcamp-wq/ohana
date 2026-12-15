// O próprio membro pede o cancelamento na área dele. A equipe aprova no Hub (Clube > Pedidos de cancelamento).
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { findMemberFor, verifyToken } from "@/lib/clubMember";
import { openRequest } from "@/lib/clubCancel";

export const dynamic = "force-dynamic";
const MOTIVOS = ["Vou parar de treinar", "Está caro para mim", "Não uso os benefícios", "Outro motivo"];

export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => ({}))) as { t?: string; motivo?: string; detalhe?: string };
  if (!b.t || !verifyToken(b.t)) return NextResponse.json({ error: "Entre de novo na sua área." }, { status: 401 });
  const m = await findMemberFor({ t: b.t });
  if (!m) return NextResponse.json({ error: "Membro não encontrado" }, { status: 404 });
  if (m.status === "cancelado") return NextResponse.json({ error: "Sua assinatura já está cancelada." }, { status: 400 });
  const prev = await openRequest(m.id);
  if (prev) return NextResponse.json({ ok: true, at: prev.createdAt.toISOString() });
  const motivo = MOTIVOS.includes(String(b.motivo)) ? String(b.motivo) : "Outro motivo";
  const detalhe = String(b.detalhe ?? "").replace(/\s+/g, " ").trim().slice(0, 400);
  const ev = await db.clubEvent.create({ data: { memberId: m.id, kind: "pediu_cancelar", text: detalhe ? `${motivo}: ${detalhe}` : motivo } });
  const { notifyRaw } = await import("@/lib/notify");
  await notifyRaw("aviso", "Pedido de cancelamento do Club", `${m.name}: ${motivo}`, { url: "/clube?cancel=1" }).catch(() => null);
  return NextResponse.json({ ok: true, at: ev.createdAt.toISOString() });
}
