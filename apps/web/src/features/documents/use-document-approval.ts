import { useCallback, useMemo, useState } from "react";
import {
  DocumentApprovalController,
  type DocumentApprovalPhase,
  type DocumentApprovalSnapshot,
} from "./document-approval-state";

export type { DocumentApprovalPhase, DocumentApprovalSnapshot };

export interface DocumentApprovalRunResult {
  ok: boolean;
  duplicate?: boolean;
  error?: string | null;
}

export interface DocumentApprovalState extends DocumentApprovalSnapshot {
  runApproval: (action: () => Promise<void>) => Promise<DocumentApprovalRunResult>;
  reset: () => void;
}

export function useDocumentApproval(
  fallbackError = "Unable to approve document",
): DocumentApprovalState {
  const [snapshot, setSnapshot] = useState<DocumentApprovalSnapshot>({
    phase: "idle",
    error: null,
    isBusy: false,
  });

  const controller = useMemo(
    () => new DocumentApprovalController(fallbackError, setSnapshot),
    [fallbackError],
  );

  const runApproval = useCallback(
    (action: () => Promise<void>) => controller.run(action),
    [controller],
  );

  const reset = useCallback(() => {
    controller.reset();
  }, [controller]);

  return {
    ...snapshot,
    runApproval,
    reset,
  };
}
