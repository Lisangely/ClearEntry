import { cn } from "@/lib/utils";

interface VersionBadgeProps {
  label: string;
  channel?: "local" | "beta" | "production";
  className?: string;
}

export function VersionBadge({ label, channel = "local", className }: VersionBadgeProps) {
  const tone =
    channel === "beta"
      ? "border-sky-200 bg-sky-50 text-sky-800"
      : channel === "production"
        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
        : "border-emerald-200 bg-emerald-50 text-emerald-700";
  const dot =
    channel === "beta"
      ? "bg-sky-500"
      : channel === "production"
        ? "bg-emerald-600"
        : "bg-emerald-500";

  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium",
        tone,
        className,
      )}
      title={label}
    >
      <span className={cn("size-1.5 shrink-0 rounded-full", dot)} aria-hidden="true" />
      <span className="truncate">{label}</span>
    </span>
  );
}
