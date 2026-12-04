/**
 * Shared approval/apply lifecycle for document review pages.
 * Phases only advance on real events — no fake progress or artificial delays.
 */
export type DocumentApprovalPhase =
  | "idle"
  | "validating"
  | "approving"
  | "success"
  | "error";

export interface DocumentApprovalSnapshot {
  phase: DocumentApprovalPhase;
  error: string | null;
  isBusy: boolean;
}

function messageFromUnknown(error: unknown, fallback: string) {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  return fallback;
}

export class DocumentApprovalController {
  private phase: DocumentApprovalPhase = "idle";
  private error: string | null = null;
  private inFlight = false;
  private readonly fallbackError: string;
  private readonly onChange?: (snapshot: DocumentApprovalSnapshot) => void;

  constructor(
    fallbackError = "Unable to approve document",
    onChange?: (snapshot: DocumentApprovalSnapshot) => void,
  ) {
    this.fallbackError = fallbackError;
    this.onChange = onChange;
  }

  snapshot(): DocumentApprovalSnapshot {
    return {
      phase: this.phase,
      error: this.error,
      isBusy: this.phase === "approving" || this.phase === "validating",
    };
  }

  private emit() {
    this.onChange?.(this.snapshot());
  }

  reset() {
    this.inFlight = false;
    this.phase = "idle";
    this.error = null;
    this.emit();
  }

  /**
   * Runs the backend approval action once.
   * Duplicate in-flight calls return `{ ok: false, duplicate: true }`.
   */
  async run(
    action: () => Promise<void>,
  ): Promise<{ ok: boolean; duplicate?: boolean; error?: string | null }> {
    if (this.inFlight) return { ok: false, duplicate: true };
    this.inFlight = true;
    this.error = null;
    this.phase = "approving";
    this.emit();
    try {
      await action();
      this.phase = "success";
      this.emit();
      return { ok: true };
    } catch (err) {
      const message = messageFromUnknown(err, this.fallbackError);
      this.error = message;
      this.phase = "error";
      this.emit();
      return { ok: false, error: message };
    } finally {
      this.inFlight = false;
    }
  }
}
