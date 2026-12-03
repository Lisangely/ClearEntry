import { LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";

interface LoadingIndicatorProps {
  label?: string;
  className?: string;
  size?: "sm" | "md" | "lg";
}

const sizeClassName = {
  sm: "size-4",
  md: "size-5",
  lg: "size-7",
} as const;

export function LoadingIndicator({
  label = "Loading",
  className,
  size = "md",
}: LoadingIndicatorProps) {
  return (
    <div
      className={cn(
        "flex items-center justify-center gap-2 text-sm text-muted-foreground",
        className,
      )}
      role="status"
      aria-live="polite"
    >
      <LoaderCircle
        className={cn("animate-spin text-primary", sizeClassName[size])}
        aria-hidden="true"
      />
      <span>{label}</span>
    </div>
  );
}
