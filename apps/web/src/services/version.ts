import type { AppVersionInfo } from "@clearentry/shared";

export async function getAppVersion(): Promise<AppVersionInfo> {
  const response = await fetch("/api/version", { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Version check failed (${response.status})`);
  }
  return response.json() as Promise<AppVersionInfo>;
}
