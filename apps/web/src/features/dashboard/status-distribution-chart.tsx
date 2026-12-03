import { Ship } from "lucide-react";
import {
  SHIPMENT_STATUSES,
  type DashboardStatusCount,
  type ShipmentStatus,
} from "@clearentry/shared";
import { EmptyState } from "@/components/empty-state";
import {
  shipmentStatusLabel,
  shipmentStatusTone,
} from "@/features/shipments/shipment-status";
import { cn } from "@/lib/utils";

const barToneClass: Record<ReturnType<typeof shipmentStatusTone>, string> = {
  neutral: "bg-slate-400",
  info: "bg-sky-500",
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  danger: "bg-rose-500",
};

interface StatusDistributionChartProps {
  distribution: DashboardStatusCount[];
}

export function StatusDistributionChart({
  distribution,
}: StatusDistributionChartProps) {
  const counts = new Map(
    distribution.map((row) => [row.status, row.count] as const),
  );
  const rows = SHIPMENT_STATUSES.map((status) => ({
    status,
    count: counts.get(status) ?? 0,
  }));
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const max = Math.max(...rows.map((row) => row.count), 1);

  if (total === 0) {
    return (
      <EmptyState
        icon={Ship}
        title="No shipment status data"
        description="Status distribution will appear once shipments are created."
        className="border-0 bg-transparent py-10 shadow-none"
      />
    );
  }

  return (
    <div className="space-y-4">
      <div
        className="flex h-3 overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label="Shipment status distribution"
      >
        {rows
          .filter((row) => row.count > 0)
          .map((row) => (
            <div
              key={row.status}
              className={cn(
                "h-full transition-[width]",
                barToneClass[shipmentStatusTone(row.status)],
              )}
              style={{ width: `${(row.count / total) * 100}%` }}
              title={`${shipmentStatusLabel(row.status)}: ${row.count}`}
            />
          ))}
      </div>

      <ul className="space-y-3">
        {rows.map((row) => {
          const percent = total === 0 ? 0 : Math.round((row.count / total) * 100);
          return (
            <li key={row.status} className="space-y-1.5">
              <div className="flex items-center justify-between gap-3 text-sm">
                <div className="flex items-center gap-2">
                  <span
                    className={cn(
                      "size-2.5 rounded-full",
                      barToneClass[shipmentStatusTone(row.status as ShipmentStatus)],
                    )}
                    aria-hidden="true"
                  />
                  <span className="font-medium text-foreground">
                    {shipmentStatusLabel(row.status)}
                  </span>
                </div>
                <span className="tabular-nums text-muted-foreground">
                  {row.count} · {percent}%
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className={cn(
                    "h-full rounded-full transition-[width]",
                    barToneClass[shipmentStatusTone(row.status)],
                  )}
                  style={{ width: `${(row.count / max) * 100}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
