import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type StatusTone =
  | "neutral"
  | "info"
  | "success"
  | "warning"
  | "danger";

const toneClassName: Record<StatusTone, string> = {
  neutral: "border-border bg-muted text-muted-foreground",
  info: "border-primary/20 bg-primary/10 text-primary",
  success: "border-emerald-200 bg-emerald-50 text-emerald-700",
  warning: "border-amber-200 bg-amber-50 text-amber-700",
  danger: "border-red-200 bg-red-50 text-red-700",
};

interface StatusBadgeProps {
  label?: string;
  children?: ReactNode;
  tone?: StatusTone;
  className?: string;
  title?: string;
}

export function StatusBadge({
  label,
  children,
  tone = "neutral",
  className,
  title,
}: StatusBadgeProps) {
  return (
    <Badge
      variant="outline"
      title={title}
      className={cn("rounded-full font-medium", toneClassName[tone], className)}
    >
      {children ?? label}
    </Badge>
  );
}
