import { useEffect, useState } from "react";
import type { HealthResponse } from "@clearentry/shared";
import { getHealth } from "@/services/health";

type HealthState =
  | { status: "loading"; health: null; error: null }
  | { status: "ready"; health: HealthResponse; error: null }
  | { status: "error"; health: null; error: string };

export function useHealth(): HealthState {
  const [state, setState] = useState<HealthState>({
    status: "loading",
    health: null,
    error: null,
  });

  useEffect(() => {
    let cancelled = false;

    getHealth()
      .then((health) => {
        if (!cancelled) {
          setState({ status: "ready", health, error: null });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          const message =
            error instanceof Error ? error.message : "Unable to reach the API";
          setState({ status: "error", health: null, error: message });
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
