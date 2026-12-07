import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Context, Next } from "hono";
import { getMimeType } from "hono/utils/mime";

/**
 * Serve the Vite production build from the same origin as the API.
 * Enables a single Render Free Web Service for private beta.
 */
export function resolveWebDistRoot(repoRoot: string) {
  const candidates = [
    path.join(repoRoot, "apps/web/dist"),
    path.join(path.dirname(fileURLToPath(import.meta.url)), "../../web/dist"),
  ];
  return candidates.find((candidate) => fs.existsSync(path.join(candidate, "index.html"))) ?? null;
}

function safeJoin(root: string, requestPath: string) {
  const decoded = decodeURIComponent(requestPath.split("?")[0] || "/");
  const normalized = path.normalize(decoded).replace(/^([/\\])+/, "");
  const absolute = path.join(root, normalized);
  if (!absolute.startsWith(root)) {
    return null;
  }
  return absolute;
}

export function createStaticWebMiddleware(options: {
  repoRoot: string;
  enabled?: boolean;
}) {
  const distRoot =
    options.enabled === false ? null : resolveWebDistRoot(options.repoRoot);

  return async (context: Context, next: Next) => {
    if (!distRoot) {
      await next();
      return;
    }

    const method = context.req.method.toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      await next();
      return;
    }

    const pathname = new URL(context.req.url).pathname;
    if (pathname.startsWith("/api")) {
      await next();
      return;
    }

    const filePath =
      pathname === "/"
        ? path.join(distRoot, "index.html")
        : safeJoin(distRoot, pathname);

    if (filePath && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const body = fs.readFileSync(filePath);
      const mime = getMimeType(filePath) || "application/octet-stream";
      return context.body(body, 200, {
        "Content-Type": mime,
        "Cache-Control": pathname.startsWith("/assets/")
          ? "public, max-age=31536000, immutable"
          : "no-cache",
      });
    }

    // SPA fallback — never force-refresh; the soft-update banner handles new builds.
    const indexPath = path.join(distRoot, "index.html");
    if (fs.existsSync(indexPath)) {
      const body = fs.readFileSync(indexPath);
      return context.body(body, 200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache",
      });
    }

    await next();
  };
}
