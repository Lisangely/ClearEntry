import { env } from "../../config";

export type BraveWebResult = {
  title: string;
  url: string;
  description: string;
};

export type BraveSearchResponse = {
  web?: {
    results?: Array<{
      title?: string;
      url?: string;
      description?: string;
    }>;
  };
};

/**
 * Documented Brave Search API client.
 * Endpoint: GET https://api.search.brave.com/res/v1/web/search
 * Auth: X-Subscription-Token header
 */
export function isBraveSearchConfigured() {
  return Boolean(
    env.productWebResearchEnabled && env.braveSearchApiKey?.trim(),
  );
}

export async function searchBraveWeb(input: {
  query: string;
  count?: number;
  signal?: AbortSignal;
}): Promise<BraveWebResult[]> {
  if (!isBraveSearchConfigured()) {
    throw new Error("Brave Search API is not configured");
  }

  const params = new URLSearchParams({
    q: input.query.slice(0, 400),
    count: String(
      Math.min(
        Math.max(input.count ?? env.productWebResearchMaxResults, 1),
        20,
      ),
    ),
    country: "US",
    search_lang: "en",
  });

  const response = await fetch(
    `https://api.search.brave.com/res/v1/web/search?${params.toString()}`,
    {
      method: "GET",
      headers: {
        Accept: "application/json",
        "Accept-Encoding": "gzip",
        "X-Subscription-Token": env.braveSearchApiKey!,
      },
      signal: input.signal,
    },
  );

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `Brave Search failed (${response.status}): ${body.slice(0, 200)}`,
    );
  }

  const payload = (await response.json()) as BraveSearchResponse;
  const results = payload.web?.results ?? [];
  return results
    .map((item) => ({
      title: String(item.title ?? "").trim(),
      url: String(item.url ?? "").trim(),
      description: String(item.description ?? "").trim(),
    }))
    .filter(
      (item) =>
        item.title &&
        item.url.startsWith("https://") &&
        !isBlockedHost(item.url),
    );
}

function isBlockedHost(url: string) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      host === "0.0.0.0" ||
      host.startsWith("127.") ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}
