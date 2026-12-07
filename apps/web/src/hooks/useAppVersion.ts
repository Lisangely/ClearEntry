import { useEffect, useState } from "react";
import type { AppVersionInfo } from "@clearentry/shared";
import { getAppVersion } from "@/services/version";

const POLL_MS = 60_000;

type VersionState =
  | { status: "loading"; version: null; error: null }
  | { status: "ready"; version: AppVersionInfo; error: null }
  | { status: "error"; version: null; error: string };

export function useAppVersion(): VersionState {
  const [state, setState] = useState<VersionState>({
    status: "loading",
    version: null,
    error: null,
  });

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const version = await getAppVersion();
        if (!cancelled) {
          setState({ status: "ready", version, error: null });
        }
      } catch (error: unknown) {
        if (!cancelled) {
          setState({
            status: "error",
            version: null,
            error:
              error instanceof Error ? error.message : "Unable to load version",
          });
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}

/**
 * Soft update detection: polls /api/version and surfaces a new buildId.
 * Never force-refreshes; callers show a dismissible banner.
 */
export function useSoftUpdateBanner(currentBuildId: string | null) {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [latest, setLatest] = useState<AppVersionInfo | null>(null);
  const [dismissedBuildId, setDismissedBuildId] = useState<string | null>(null);

  useEffect(() => {
    if (!currentBuildId) return;

    let cancelled = false;

    async function poll() {
      try {
        const version = await getAppVersion();
        if (cancelled) return;
        setLatest(version);
        if (
          version.buildId !== currentBuildId &&
          version.buildId !== dismissedBuildId
        ) {
          setUpdateAvailable(true);
        }
      } catch {
        // Ignore transient poll failures.
      }
    }

    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, POLL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [currentBuildId, dismissedBuildId]);

  return {
    updateAvailable,
    latest,
    dismiss() {
      if (latest) {
        setDismissedBuildId(latest.buildId);
      }
      setUpdateAvailable(false);
    },
    reload() {
      window.location.reload();
    },
  };
}
