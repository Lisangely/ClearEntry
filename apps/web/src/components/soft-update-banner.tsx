import { Button } from "@/components/ui/button";

interface SoftUpdateBannerProps {
  visible: boolean;
  latestLabel?: string | null;
  onReload: () => void;
  onDismiss: () => void;
}

/**
 * Soft update only — never force refresh while the user may have unsaved work.
 */
export function SoftUpdateBanner({
  visible,
  latestLabel,
  onReload,
  onDismiss,
}: SoftUpdateBannerProps) {
  if (!visible) return null;

  return (
    <div
      role="status"
      className="border-b border-sky-200 bg-sky-50 px-4 py-2 text-sm text-sky-950 sm:px-6"
    >
      <div className="mx-auto flex max-w-7xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p>
          A newer ClearEntry build is available
          {latestLabel ? ` (${latestLabel})` : ""}. Reload when you are ready —
          unsaved work will not be force-refreshed.
        </p>
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" onClick={onReload}>
            Reload
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onDismiss}>
            Later
          </Button>
        </div>
      </div>
    </div>
  );
}
