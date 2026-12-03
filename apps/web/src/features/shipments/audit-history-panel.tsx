import { useCallback, useEffect, useState } from "react";
import type { AuditEvent, ShipmentDetails } from "@clearentry/shared";
import { EmptyState } from "@/components/empty-state";
import { LoadingIndicator } from "@/components/loading-indicator";
import { useToast } from "@/components/toast-provider";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ApiError } from "@/services/api";
import { getShipmentAuditHistory } from "@/services/audit";
import { DetailSection } from "@/features/shipments/shipment-detail-sections";

export function AuditHistoryPanel({
  shipment,
}: {
  shipment: ShipmentDetails;
}) {
  const { pushToast } = useToast();
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [entityType, setEntityType] = useState("");
  const [action, setAction] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [selected, setSelected] = useState<AuditEvent | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getShipmentAuditHistory(shipment.id, {
        entityType: entityType
          ? (entityType as AuditEvent["entityType"])
          : undefined,
        action: action ? (action as AuditEvent["action"]) : undefined,
        from: from || undefined,
        to: to || undefined,
        limit: 100,
      });
      setEvents(data);
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Unable to load audit history",
        description:
          err instanceof ApiError ? err.message : "Audit history failed",
      });
    } finally {
      setLoading(false);
    }
  }, [action, entityType, from, pushToast, shipment.id, to]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <DetailSection
        title="Audit History"
        description="Chronological record of important shipment-related backend events. Actor identity is omitted until authentication is implemented."
      >
        <div className="mt-4 grid gap-3 md:grid-cols-4">
          <label className="space-y-1 text-sm">
            <span className="font-medium">Entity</span>
            <Select
              value={entityType}
              onChange={(event) => setEntityType(event.target.value)}
            >
              <option value="">All</option>
              <option value="shipment">Shipment</option>
              <option value="product">Product</option>
              <option value="document">Document</option>
              <option value="compliance_report">Compliance Report</option>
              <option value="duty_estimate">Duty Estimate</option>
              <option value="hts_review">HTS Review</option>
            </Select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">Action</span>
            <Select
              value={action}
              onChange={(event) => setAction(event.target.value)}
            >
              <option value="">All</option>
              <option value="created">Created</option>
              <option value="updated">Updated</option>
              <option value="status_changed">Status Changed</option>
              <option value="generated">Generated</option>
              <option value="approved">Approved</option>
            </Select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">From</span>
            <Input
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">To</span>
            <Input
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </label>
        </div>
      </DetailSection>

      {loading ? (
        <LoadingIndicator label="Loading audit events" />
      ) : events.length === 0 ? (
        <EmptyState
          title="No audit events"
          description="Events appear after shipment changes, report generation, and other recorded backend actions."
        />
      ) : (
        <DetailSection title="Timeline">
          <ol className="mt-4 space-y-3">
            {events.map((event) => (
              <li
                key={event.id}
                className="rounded-lg border border-border px-3 py-3 text-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{event.summary}</p>
                    <p className="text-muted-foreground">
                      {event.entityType} · {event.action} ·{" "}
                      {new Date(event.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="text-xs font-medium underline underline-offset-2"
                    onClick={() =>
                      setSelected((current) =>
                        current?.id === event.id ? null : event,
                      )
                    }
                  >
                    {selected?.id === event.id ? "Hide details" : "Open details"}
                  </button>
                </div>
                {selected?.id === event.id ? (
                  <div className="mt-3 grid gap-2 md:grid-cols-2">
                    <pre className="overflow-auto rounded bg-muted/50 p-2 text-xs">
                      Previous:{" "}
                      {JSON.stringify(event.previousValues ?? {}, null, 2)}
                    </pre>
                    <pre className="overflow-auto rounded bg-muted/50 p-2 text-xs">
                      New: {JSON.stringify(event.newValues ?? {}, null, 2)}
                    </pre>
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        </DetailSection>
      )}
    </div>
  );
}
