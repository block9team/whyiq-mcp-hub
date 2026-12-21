// Unified managed OAuth broker via Composio API v3 (Free Hobby Plan, $0/mo).
// One COMPOSIO_API_KEY unlocks pre-verified managed OAuth apps for Google (GSC, GA4, GMC)
// and 9 other OAuth connectors via hosted Connect Links and server-side proxy execution.

export type FetchLike = typeof fetch;

export const COMPOSIO_TOOLKIT_SLUGS: Record<string, string> = {
  gsc: "google_search_console",
  ga4: "google_analytics",
  gmc: "google_merchant",
  klaviyo: "klaviyo",
  ahrefs: "ahrefs",
  webflow: "webflow",
  shopify: "shopify",
  hubspot: "hubspot",
  github: "github",
  slack: "slack",
  cloudflare: "cloudflare",
  vercel: "vercel",
};

export const COMPOSIO_MANAGED_OAUTH_CONNECTORS = new Set<string>([
  "gsc",
  "ga4",
  "hubspot",
  "github",
  "slack",
]);

function getComposioApiBase(): string {
  return (process.env.COMPOSIO_BASE_URL ?? "https://backend.composio.dev/api/v3").replace(/\/+$/, "");
}

export function getComposioApiKey(): string | null {
  return process.env.COMPOSIO_API_KEY?.trim() || null;
}

export function isComposioBrokerConfigured(): boolean {
  return getComposioApiKey() !== null;
}

export function isComposioFallbackAllowed(): boolean {
  return (
    process.env.ALLOW_COMPOSIO_FALLBACK?.trim().toLowerCase() === "true" &&
    isComposioBrokerConfigured()
  );
}

export function isComposioSecret(stored: Record<string, string> | null): boolean {
  return Boolean(
    stored &&
      stored.broker === "composio" &&
      stored.composio_account_id?.trim(),
  );
}

const authConfigCache = new Map<string, string>();

export function clearComposioCacheForTest(): void {
  authConfigCache.clear();
}

export async function resolveOrCreateComposioAuthConfigId(
  toolkitSlug: string,
  fetchFn: FetchLike = fetch,
): Promise<string | null> {
  const apiKey = getComposioApiKey();
  if (!apiKey) return null;
  const cacheKey = `${apiKey}:${toolkitSlug}`;
  const cached = authConfigCache.get(cacheKey);
  if (cached) return cached;

  const base = getComposioApiBase();
  const listRes = await fetchFn(
    `${base}/auth_configs?toolkit_slug=${encodeURIComponent(toolkitSlug)}`,
    {
      headers: { "x-api-key": apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    },
  );
  if (listRes.ok) {
    const listData = (await listRes.json()) as { items?: Array<{ id?: string }> };
    const existingId = listData.items?.[0]?.id?.trim();
    if (existingId) {
      authConfigCache.set(cacheKey, existingId);
      return existingId;
    }
  }

  const createRes = await fetchFn(`${base}/auth_configs`, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      toolkit: { slug: toolkitSlug },
      auth_config: { type: "use_composio_managed_auth" },
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!createRes.ok) return null;
  const created = (await createRes.json()) as { id?: string; auth_config?: { id?: string } };
  const newId = created.auth_config?.id?.trim() || created.id?.trim() || "";
  if (!newId) return null;
  authConfigCache.set(cacheKey, newId);
  return newId;
}

export async function createComposioConnectLinkResult(input: {
  userId: string;
  toolkitSlug: string;
  callbackUrl: string;
  fetchFn?: FetchLike;
}): Promise<
  | { ok: true; connectedAccountId: string; redirectUrl: string }
  | { ok: false; error: string }
> {
  const apiKey = getComposioApiKey();
  if (!apiKey) return { ok: false, error: "missing_composio_env" };
  const fetchFn = input.fetchFn ?? fetch;

  const base = getComposioApiBase();
  let authConfigId = await resolveOrCreateComposioAuthConfigId(input.toolkitSlug, fetchFn);
  if (!authConfigId) {
    return { ok: false, error: `composio_needs_custom_oauth:${input.toolkitSlug}` };
  }

  const res = await fetchFn(`${base}/connected_accounts/link`, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      auth_config_id: authConfigId,
      user_id: input.userId,
      callback_url: input.callbackUrl,
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    if (/managed|auth_config|custom/i.test(txt)) {
      return { ok: false, error: `composio_needs_custom_oauth:${input.toolkitSlug}` };
    }
    return { ok: false, error: `composio_link_http_${res.status}` };
  }
  const data = (await res.json()) as {
    connected_account_id?: string;
    redirect_url?: string;
    redirectUrl?: string;
  };
  const redirectUrl = data.redirect_url?.trim() || data.redirectUrl?.trim() || "";
  if (!redirectUrl) return { ok: false, error: "composio_missing_redirect_url" };
  authConfigId = authConfigId.trim();
  return {
    ok: true,
    connectedAccountId: data.connected_account_id?.trim() || "",
    redirectUrl,
  };
}

export async function createComposioConnectLink(input: {
  userId: string;
  toolkitSlug: string;
  callbackUrl: string;
  fetchFn?: FetchLike;
}): Promise<{ connectedAccountId: string; redirectUrl: string } | null> {
  const result = await createComposioConnectLinkResult(input);
  return result.ok
    ? { connectedAccountId: result.connectedAccountId, redirectUrl: result.redirectUrl }
    : null;
}

export async function getComposioConnectedAccount(
  connectedAccountId: string,
  fetchFn: FetchLike = fetch,
): Promise<{ id: string; status: string; label?: string } | null> {
  const apiKey = getComposioApiKey();
  if (!apiKey || !connectedAccountId) return null;
  const base = getComposioApiBase();
  const res = await fetchFn(
    `${base}/connected_accounts/${encodeURIComponent(connectedAccountId)}`,
    {
      headers: { "x-api-key": apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    id?: string;
    status?: string;
    alias?: string;
    toolkit?: { slug?: string };
  };
  if (!data.id) return null;
  return {
    id: data.id,
    status: data.status ?? "ACTIVE",
    label: data.alias?.trim() || data.toolkit?.slug,
  };
}

function headersToProxyParameters(
  input: HeadersInit | undefined,
): Array<{ name: string; value: string; type: "header" }> {
  const out: Array<{ name: string; value: string; type: "header" }> = [];
  if (!input) return out;
  const push = (k: string, v: string) => {
    const lower = k.toLowerCase();
    if (lower === "authorization" || lower === "x-shopify-access-token") return;
    out.push({ name: k, value: v, type: "header" });
  };
  if (input instanceof Headers) {
    input.forEach((v, k) => push(k, v));
  } else if (Array.isArray(input)) {
    for (const [k, v] of input) push(k, v);
  } else {
    for (const [k, v] of Object.entries(input)) {
      if (typeof v === "string") push(k, v);
    }
  }
  return out;
}

function parseOptionalJsonBody(body: BodyInit | null | undefined): unknown {
  if (typeof body !== "string" || !body.trim()) return undefined;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return body;
  }
}

export function createComposioProxyFetch(input: {
  connectedAccountId: string;
  userId?: string;
  baseFetch?: FetchLike;
}): FetchLike {
  const baseFetch = input.baseFetch ?? fetch;
  return async (reqInput: Parameters<FetchLike>[0], init?: Parameters<FetchLike>[1]): Promise<Response> => {
    const apiKey = getComposioApiKey();
    if (!apiKey) {
      throw new Error("Composio broker is not configured (missing COMPOSIO_API_KEY).");
    }
    const rawUrl =
      typeof reqInput === "string"
        ? reqInput
        : reqInput instanceof URL
          ? reqInput.toString()
          : reqInput.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const parameters = headersToProxyParameters(init?.headers);
    const body = parseOptionalJsonBody(init?.body);

    const payload: Record<string, unknown> = {
      connected_account_id: input.connectedAccountId,
      ...(input.userId?.trim() ? { user_id: input.userId.trim() } : {}),
      endpoint: rawUrl,
      method,
    };
    if (body !== undefined) payload.body = body;
    if (parameters.length > 0) payload.parameters = parameters;

    const res = await baseFetch(`${getComposioApiBase()}/tools/execute/proxy`, {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal: init?.signal ?? AbortSignal.timeout(8000),
    });

    const text = await res.text();
    let parsed: { data?: unknown; status?: number } | null = null;
    try {
      parsed = text ? (JSON.parse(text) as { data?: unknown; status?: number }) : null;
    } catch {
      parsed = null;
    }

    if (parsed && ("data" in parsed || "status" in parsed)) {
      const upstreamStatus =
        typeof parsed.status === "number" && parsed.status >= 100 && parsed.status <= 599
          ? parsed.status
          : res.status;
      const responseBody =
        typeof parsed.data === "string" ? parsed.data : JSON.stringify(parsed.data ?? {});
      return new Response(responseBody, {
        status: upstreamStatus,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(text, {
      status: res.status,
      headers: { "Content-Type": "application/json" },
    });
  };
}
