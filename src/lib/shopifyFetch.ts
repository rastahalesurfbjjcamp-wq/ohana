// Chamada à Admin GraphQL da Shopify com espera automática quando a loja limita (THROTTLED).
type Resp<T> = { data?: T; errors?: unknown; extensions?: { cost?: { requestedQueryCost?: number; throttleStatus?: { currentlyAvailable: number; restoreRate: number } } } };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function shopifyGql<T>(domain: string, token: string, version: string, query: string, variables: Record<string, unknown>, tries = 5): Promise<T> {
  for (let i = 0; ; i++) {
    const res = await fetch(`https://${domain}/admin/api/${version}/graphql.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
      body: JSON.stringify({ query, variables }),
      cache: "no-store",
    });
    const json = (await res.json().catch(() => ({}))) as Resp<T>;
    const throttled = res.status === 429 || /THROTTLED|Throttled/.test(JSON.stringify(json.errors ?? ""));
    if (throttled && i < tries) {
      const t = json.extensions?.cost;
      const need = (t?.requestedQueryCost ?? 200) - (t?.throttleStatus?.currentlyAvailable ?? 0);
      const rate = t?.throttleStatus?.restoreRate || 50;
      await sleep(Math.min(8000, Math.max(800, (need / rate) * 1000 + 300 * (i + 1))));
      continue;
    }
    if (!res.ok || json.errors) throw new Error(`Shopify: ${JSON.stringify(json.errors ?? res.status).slice(0, 300)}`);
    return json.data as T;
  }
}
