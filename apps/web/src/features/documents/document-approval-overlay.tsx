import { LoaderCircle } from "lucide-react";
import type { DocumentApprovalPhase } from "./use-document-approval";

interface DocumentApprovalOverlayProps {
  phase: DocumentApprovalPhase;
  /** Shown while phase is approving/validating. */
  label?: string;
}

/**
 * Full-viewport blocking overlay used while a document approve/apply call is in flight.
 */
export function DocumentApprovalOverlay({
  phase,
  label = "Approving Document...",
}: DocumentApprovalOverlayProps) {
  if (phase !== "approving" && phase !== "validating") return null;

  const text = phase === "validating" ? "Validating Document..." : label;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-background/70 backdrop-blur-[1px]"
      role="alertdialog"
      aria-modal="true"
      aria-busy="true"
      aria-live="assertive"
      aria-label={text}
      data-testid="document-approval-overlay"
    >
      <div className="flex min-w-[240px] flex-col items-center gap-3 rounded-xl border border-border bg-card px-8 py-6 shadow-lg">
        <LoaderCircle
          className="size-8 animate-spin text-primary"
          aria-hidden="true"
        />
        <p className="text-sm font-medium text-foreground">{text}</p>
        <p className="text-xs text-muted-foreground">
          Please wait — do not close this page.
        </p>
      </div>
    </div>
  );
}
