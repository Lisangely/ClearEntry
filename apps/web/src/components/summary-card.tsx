import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface SummaryCardProps {
  title: string;
  value?: string | number | null;
  description?: string;
  icon?: LucideIcon;
  unavailable?: boolean;
  className?: string;
}

export function SummaryCard({
  title,
  value,
  description,
  icon: Icon,
  unavailable = false,
  className,
}: SummaryCardProps) {
  const displayValue =
    unavailable || value === null || value === undefined ? "—" : value;

  return (
    <article
      className={cn(
        "rounded-xl border border-border bg-card p-5 shadow-sm",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-3">
          <p className="text-sm font-medium text-muted-foreground">{title}</p>
          <p className="text-3xl font-semibold tracking-tight text-foreground">
            {displayValue}
          </p>
          <p className="text-xs text-muted-foreground">
            {unavailable
              ? "Unavailable until backend is connected"
              : (description ?? "Ready for live data")}
          </p>
        </div>
        {Icon ? (
          <div className="rounded-lg bg-primary/10 p-2.5 text-primary">
            <Icon className="size-5" aria-hidden="true" />
          </div>
        ) : null}
      </div>
    </article>
  );
}
