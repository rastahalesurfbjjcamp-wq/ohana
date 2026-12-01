// Exporta a base inteira de clientes da Shopify em planilha (CSV), com todos os telefones conhecidos. Só para quem está logado.
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { gql } from "@/lib/store";
import { normalizePhone } from "@/lib/segments";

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

export async function GET() {
  if (!(await getSession())) return new NextResponse("Entre no painel primeiro", { status: 401 });
  const all: Node[] = [];
  let after: string | null = null;
  do {
    const d: Page = await gql<Page>(Q, { after });
    all.push(...d.customers.nodes);
    after = d.customers.pageInfo.hasNextPage ? d.customers.pageInfo.endCursor : null;
  } while (after && all.length < 50000);

  const fmt = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short" });
  const q = (v: string | null | undefined) => `"${(v ?? "").replace(/"/g, '""')}"`;
  const num = (n: number) => n.toFixed(2).replace(".", ",");
  const yes = (s?: string | null) => (s === "SUBSCRIBED" ? "sim" : "não");
  const lines = [["Nome", "WhatsApp", "Outros telefones", "E-mail", "Pedidos", "Total gasto", "Cidade", "UF", "Cliente desde", "Último pedido", "Data do último pedido", "Aceita e-mail", "Situação da conta", "Tags"].join(";")];
  for (const c of all) {
    const raw = [c.defaultPhoneNumber?.phoneNumber, c.defaultAddress?.phone, c.lastOrder?.phone, c.lastOrder?.shippingAddress?.phone, c.lastOrder?.billingAddress?.phone, ...c.addressesV2.nodes.map((a) => a.phone)];
    const phones = [...new Set(raw.map((p) => normalizePhone(p)).filter((p): p is string => !!p))];
    const name = [c.firstName, c.lastName].filter(Boolean).join(" ") || c.displayName;
    lines.push([
      q(name), phones[0] ?? "", q(phones.slice(1).join(" ")), q(c.defaultEmailAddress?.emailAddress), c.numberOfOrders, num(Number(c.amountSpent.amount)),
      q(c.defaultAddress?.city), c.defaultAddress?.provinceCode ?? "", fmt.format(new Date(c.createdAt)),
      c.lastOrder?.name ?? "", c.lastOrder ? fmt.format(new Date(c.lastOrder.createdAt)) : "",
      yes(c.defaultEmailAddress?.marketingState), c.state === "ENABLED" ? "com conta" : c.state === "DISABLED" ? "sem conta" : c.state, q(c.tags.join(", ")),
    ].join(";"));
  }
  return new NextResponse("﻿" + lines.join("\n"), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="base-clientes-shopify.csv"` } });
}
