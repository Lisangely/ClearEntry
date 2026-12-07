import { getAccessToken } from "@/auth/access-token";
import { notifyUnauthorized } from "@/auth/unauthorized";

export class ApiError extends Error {
  readonly status: number;
  readonly details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
  }
}

interface ApiErrorBody {
  error?: string;
  details?: unknown;
}

/** Paths that may return 401 without meaning the SPA session is invalid. */
function shouldIgnoreUnauthorized(path: string) {
  return (
    path === "/api/auth/config" ||
    path.startsWith("/api/auth/config?") ||
    path === "/auth/config" ||
    path.startsWith("/auth/config?")
  );
}

/** Attach the current Supabase access token when present. */
export function withAuthHeaders(init?: HeadersInit): Headers {
  const headers = new Headers(init);
  const accessToken = getAccessToken();
  if (accessToken && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }
  return headers;
}

export async function authorizedFetch(path: string, init?: RequestInit) {
  const response = await fetch(path, {
    ...init,
    headers: withAuthHeaders(init?.headers),
  });

  if (response.status === 401 && !shouldIgnoreUnauthorized(path)) {
    notifyUnauthorized();
  }

  return response;
}

export async function apiRequest<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const headers = withAuthHeaders(init?.headers);
  if (!headers.has("Content-Type") && !(init?.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  const response = await authorizedFetch(path, {
    ...init,
    headers,
  });

  if (!response.ok) {
    let body: ApiErrorBody = {};
    try {
      body = (await response.json()) as ApiErrorBody;
    } catch {
      body = {};
    }

    throw new ApiError(
      response.status,
      body.error ?? `Request failed (${response.status})`,
      body.details,
    );
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}
