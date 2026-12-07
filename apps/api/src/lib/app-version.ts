import { type AppVersionInfo } from "@clearentry/shared";
import { env } from "../config";

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function formatBuildDate(date = new Date()) {
  return `${date.getUTCFullYear()}.${pad(date.getUTCMonth() + 1)}.${pad(date.getUTCDate())}`;
}

/**
 * Resolves the visible beta/local build label.
 * Prefer APP_BUILD_ID / APP_BUILD_DATE from the deploy environment so soft-update
 * banners can detect a new release without forcing a refresh.
 */
export function resolveAppVersion(envLike: {
  appBuildId?: string | null;
  appBuildDate?: string | null;
  appChannel?: string | null;
  nodeEnv?: string | null;
} = {}): AppVersionInfo {
  const buildDate =
    envLike.appBuildDate?.trim() ||
    env.appBuildDate ||
    process.env.APP_BUILD_DATE?.trim() ||
    formatBuildDate();
  const buildId =
    envLike.appBuildId?.trim() ||
    env.appBuildId ||
    process.env.APP_BUILD_ID?.trim() ||
    `build-${buildDate}`;
  const rawChannel =
    envLike.appChannel?.trim().toLowerCase() ||
    env.appChannel ||
    process.env.APP_CHANNEL?.trim().toLowerCase() ||
    (envLike.nodeEnv === "production" || process.env.NODE_ENV === "production"
      ? "beta"
      : "local");
  const channel: AppVersionInfo["channel"] =
    rawChannel === "production" || rawChannel === "beta" || rawChannel === "local"
      ? rawChannel
      : "local";

  return {
    label: `ClearEntry ${channel === "local" ? "Local" : "Beta"} — Build ${buildDate}`,
    buildId,
    buildDate,
    channel,
  };
}
