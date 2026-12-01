// Exporta a base inteira: clientes da Shopify, comunidade do WhatsApp, leads e club, um contato por linha. Só para quem está logado.
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { gql } from "@/lib/store";
import { normalizePhone } from "@/lib/segments";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Node = {
  firstName: string | null; lastName: string | null; displayName: string;
  defaultEmailAddress: { emailAddress: string | null; marketingState: string | null } | null; defaultPhoneNumber: { phoneNumber: string | null } | null;
  numberOfOrders: string; amountSpent: { amount: string }; createdAt: string; tags: string[]; state: string;
  defaultAddress: { phone: string | null; city: string | null; provinceCode: string | null } | null;
  addressesV2: { nodes: { phone: string | null }[] };
  lastOrder: { name: string; createdAt: string; phone: string | null; billingAddress: { phone: string | null } | null; shippingAddress: { phone: string | null } | null } | null;
};
type Page = { customers: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Node[] } };

const Q = `query($after:String){ customers(first:100, after:$after, sortKey:CREATED_AT){ pageInfo{hasNextPage endCursor}
  nodes{ firstName lastName displayName defaultEmailAddress{ emailAddress marketingState } defaultPhoneNumber{ phoneNumber } numberOfOrders amountSpent{amount} createdAt tags state
    defaultAddress{ phone city provinceCode } addressesV2(first:3){ nodes{ phone } }
    lastOrder{ name createdAt phone billingAddress{phone} shippingAddress{phone} } } } }`;

export async function GET(req: NextRequest) {
  const reportana = req.nextUrl.searchParams.get("formato") === "reportana";
  if (!(await getSession())) return new NextResponse("Entre no painel primeiro", { status: 401 });
  const all: Node[] = [];
  let after: string | null = null;
  do {
    const d: Page = await gql<Page>(Q, { after });
    all.push(...d.customers.nodes);
    after = d.customers.pageInfo.hasNextPage ? d.customers.pageInfo.endCursor : null;
  } while (after && all.length < 50000);

  // comunidade (grupos marcados como comunidade, quem ainda está), leads e club
  const [members, leads, club] = await Promise.all([
    db.membership.findMany({ where: { leftAt: null, group: { isCommunity: true } }, select: { contact: { select: { phone: true, name: true } }, group: { select: { name: true } } } }),
    db.lead.findMany({ select: { phone: true, name: true, email: true } }),
    db.clubMember.findMany({ where: { status: "ativo" }, select: { phone: true } }),
  ]);
  const norm = (p: string | null | undefined) => normalizePhone(p) ?? (p && /^\d{10,13}$/.test(p.replace(/\D/g, "")) ? p.replace(/\D/g, "") : null);
  const groupsOf = new Map<string, Set<string>>();
  const commName = new Map<string, string>();
  for (const m of members) {
    const p = norm(m.contact.phone);
    if (!p) continue;
    if (!groupsOf.has(p)) groupsOf.set(p, new Set());
    groupsOf.get(p)!.add(m.group.name);
    if (m.contact.name) commName.set(p, m.contact.name);
  }
  const leadOf = new Map<string, { name: string | null; email: string | null }>();
  for (const l of leads) { const p = norm(l.phone); if (p) leadOf.set(p, { name: l.name, email: l.email }); }
  const clubSet = new Set(club.map((c) => norm(c.phone)).filter(Boolean) as string[]);

  const fmt = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short" });
  const q = (v: string | null | undefined) => `"${(v ?? "").replace(/"/g, '""')}"`;
  const num = (n: number) => n.toFixed(2).replace(".", ",");
  const yes = (s?: string | null) => (s === "SUBSCRIBED" ? "sim" : "não");
  const sn = (b: boolean) => (b ? "sim" : "não");
  const lines = [["Nome", "WhatsApp", "Outros telefones", "E-mail", "Origem", "Cliente da loja", "Na comunidade", "Grupos da comunidade", "Membro do club", "Lead", "Pedidos", "Total gasto", "Cidade", "UF", "Cadastro na loja", "Último pedido", "Data do último pedido", "Aceita e-mail", "Situação da conta", "Tags"].join(";")];
  const used = new Set<string>();
  const rep: string[] = ["nome,telefone,email,tags"];
  const repSeen = new Set<string>();
  const c2 = (v: string | null | undefined) => `"${(v ?? "").replace(/"/g, '""').replace(/[\r\n]+/g, " ")}"`;
  const tagsOf = (o: { bought: boolean; comm: boolean; club: boolean; lead: boolean }) => [o.bought && "cliente", o.comm && "comunidade", o.club && "club", o.lead && "lead"].filter(Boolean).join(";");
  const extra = (phones: string[]) => {
    const p = phones.find((x) => groupsOf.has(x)) ?? phones[0] ?? "";
    const comm = phones.some((x) => groupsOf.has(x));
    const gs = [...new Set(phones.flatMap((x) => [...(groupsOf.get(x) ?? [])]))].join(", ");
    return { p, comm, gs, club: phones.some((x) => clubSet.has(x)), lead: phones.some((x) => leadOf.has(x)) };
  };
  for (const c of all) {
    const raw = [c.defaultPhoneNumber?.phoneNumber, c.defaultAddress?.phone, c.lastOrder?.phone, c.lastOrder?.shippingAddress?.phone, c.lastOrder?.billingAddress?.phone, ...c.addressesV2.nodes.map((a) => a.phone)];
    const phones = [...new Set(raw.map((p) => normalizePhone(p)).filter((p): p is string => !!p))];
    phones.forEach((x) => used.add(x));
    const name = [c.firstName, c.lastName].filter(Boolean).join(" ") || c.displayName;
    const x = extra(phones);
    const bought = Number(c.numberOfOrders) > 0;
    lines.push([
      q(name), phones[0] ?? "", q(phones.slice(1).join(" ")), q(c.defaultEmailAddress?.emailAddress), x.comm ? "Shopify + comunidade" : "Shopify", sn(bought), sn(x.comm), q(x.gs), sn(x.club), sn(x.lead),
      c.numberOfOrders, num(Number(c.amountSpent.amount)),
      q(c.defaultAddress?.city), c.defaultAddress?.provinceCode ?? "", fmt.format(new Date(c.createdAt)),
      c.lastOrder?.name ?? "", c.lastOrder ? fmt.format(new Date(c.lastOrder.createdAt)) : "",
      yes(c.defaultEmailAddress?.marketingState), c.state === "ENABLED" ? "com conta" : c.state === "DISABLED" ? "sem conta" : c.state, q(c.tags.join(", ")),
    ].join(";"));
    if (x.p && !repSeen.has(x.p) && repSeen.add(x.p)) rep.push([c2(name), `+${x.p}`, c2(c.defaultEmailAddress?.emailAddress), c2(tagsOf({ bought, comm: x.comm, club: x.club, lead: x.lead }))].join(","));
  }
  // quem está na comunidade ou é lead mas não aparece na Shopify
  const rest = new Set<string>([...groupsOf.keys(), ...leadOf.keys(), ...clubSet]);
  for (const p of rest) {
    if (used.has(p)) continue;
    const x = extra([p]);
    const l = leadOf.get(p);
    lines.push([q(commName.get(p) ?? l?.name ?? ""), p, "", q(l?.email), x.comm ? "Comunidade" : x.lead ? "Lead" : "Club", "não", sn(x.comm), q(x.gs), sn(x.club), sn(x.lead), "0", num(0), "", "", "", "", "", "", "", ""].join(";"));
    rep.push([c2(commName.get(p) ?? l?.name ?? ""), `+${p}`, c2(l?.email), c2(tagsOf({ bought: false, comm: x.comm, club: x.club, lead: x.lead }))].join(","));
  }
  if (reportana) return new NextResponse(rep.join("\n"), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="contatos-reportana.csv"` } });
  return new NextResponse("﻿" + lines.join("\n"), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="base-completa-rasta-hale.csv"` } });
}
