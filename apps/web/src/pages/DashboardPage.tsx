import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import {
  Building2,
  ClipboardCheck,
  FileText,
  Plus,
  Ship,
} from "lucide-react";
import {
  documentTypeLabel,
  type DashboardActivityItem,
  type DashboardRecentShipment,
  type DashboardSummary,
} from "@clearentry/shared";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { LoadingIndicator } from "@/components/loading-indicator";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { SummaryCard } from "@/components/summary-card";
import { Button } from "@/components/ui/button";
import { StatusDistributionChart } from "@/features/dashboard/status-distribution-chart";
import {
  shipmentStatusLabel,
  shipmentStatusTone,
} from "@/features/shipments/shipment-status";
import { ApiError } from "@/services/api";
import { getDashboardSummary } from "@/services/dashboard";

type LoadState = "loading" | "ready" | "error";

export function DashboardPage() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [error, setError] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    setLoadState("loading");
    setError(null);

    try {
      const data = await getDashboardSummary();
      setSummary(data);
      setLoadState("ready");
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to load dashboard";
      setError(message);
      setLoadState("error");
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const recentColumns = useMemo<DataTableColumn<DashboardRecentShipment>[]>(
    () => [
      {
        id: "reference",
        header: "Reference",
        cell: (row) => (
          <Link
            to={`/shipments/${row.id}`}
            className="font-mono text-xs tracking-wide text-primary hover:underline"
          >
            {row.reference}
          </Link>
        ),
      },
      {
        id: "company",
        header: "Company",
        cell: (row) => (
          <Link
            to={`/companies/${row.company.id}`}
            className="text-primary hover:underline"
          >
            {row.company.name}
          </Link>
        ),
      },
      {
        id: "origin",
        header: "Origin",
        cell: (row) => row.originCountry,
      },
      {
        id: "destination",
        header: "Destination",
        cell: (row) => row.destinationCountry,
      },
      {
        id: "status",
        header: "Status",
        cell: (row) => (
          <StatusBadge
            label={shipmentStatusLabel(row.status)}
            tone={shipmentStatusTone(row.status)}
          />
        ),
      },
      {
        id: "created",
        header: "Created",
        cell: (row) => new Date(row.createdAt).toLocaleString(),
      },
    ],
    [],
  );

  if (loadState === "loading" && !summary) {
    return (
      <div className="rounded-xl border border-border bg-card px-6 py-16">
        <LoadingIndicator label="Loading dashboard" />
      </div>
    );
  }

  if (loadState === "error" && !summary) {
    return (
      <EmptyState
        icon={Ship}
        title="Unable to load dashboard"
        description={error ?? "Something went wrong while loading summary data."}
        action={
          <Button type="button" onClick={() => void loadSummary()}>
            Retry
          </Button>
        }
      />
    );
  }

  const totals = summary?.totals;
  const recentShipments = summary?.recentShipments ?? [];
  const recentActivity = summary?.recentActivity ?? [];
  const distribution = summary?.statusDistribution ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description="Live overview of companies, shipments, and documents from your local ClearEntry database."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {loadState === "error" ? (
              <Button type="button" variant="outline" onClick={() => void loadSummary()}>
                Retry
              </Button>
            ) : null}
            <Link
              to="/shipments"
              className="inline-flex h-8 items-center justify-center rounded-lg border border-border bg-background px-2.5 text-sm font-medium transition-colors hover:bg-muted"
            >
              View shipments
            </Link>
          </div>
        }
      />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <SummaryCard
          title="Total Companies"
          value={totals?.companies ?? 0}
          description="Companies in the local workspace"
          icon={Building2}
        />
        <SummaryCard
          title="Total Shipments"
          value={totals?.shipments ?? 0}
          description="All shipment records"
          icon={Ship}
        />
        <SummaryCard
          title="Active Shipments"
          value={totals?.activeShipments ?? 0}
          description='Status "In Progress"'
          icon={Ship}
        />
        <SummaryCard
          title="Shipments Under Review"
          value={totals?.underReviewShipments ?? 0}
          description='Status "Under Review"'
          icon={ClipboardCheck}
        />
        <SummaryCard
          title="Total Documents"
          value={totals?.documents ?? 0}
          description="Files stored for shipments"
          icon={FileText}
        />
      </section>

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-foreground">
              Recent Shipments
            </h2>
            <Link
              to="/shipments"
              className="text-xs font-medium text-primary hover:underline"
            >
              View all
            </Link>
          </div>
          <DataTable
            columns={recentColumns}
            rows={recentShipments}
            getRowId={(row) => row.id}
            emptyIcon={Ship}
            emptyTitle="No recent shipments"
            emptyDescription="Create a shipment to see the latest activity here."
          />
        </div>

        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-foreground">Quick Actions</h2>
          <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
            <ul className="space-y-2">
              <QuickAction
                to="/companies?create=1"
                label="Add Company"
                description="Create a new importer or operating company."
              />
              <QuickAction
                to="/shipments?create=1"
                label="Create Shipment"
                description="Start a new import shipment workflow."
              />
              <QuickAction
                to="/shipments"
                label="View All Shipments"
                description="Browse and filter the full shipment list."
              />
            </ul>
            <div className="mt-4 border-t border-border pt-4">
              <Link
                to="/shipments?create=1"
                className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-sm font-medium transition-colors hover:bg-muted"
              >
                <Plus className="size-4" aria-hidden="true" />
                Create shipment
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-foreground">
            Shipment Status Overview
          </h2>
          <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
            <StatusDistributionChart distribution={distribution} />
          </div>
        </div>

        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-foreground">
            Recent Activity
          </h2>
          <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
            {recentActivity.length === 0 ? (
              <EmptyState
                icon={FileText}
                title="No recent activity"
                description="Newly created shipments and uploaded documents will appear here."
                className="border-0 bg-transparent py-10 shadow-none"
              />
            ) : (
              <ul className="divide-y divide-border">
                {recentActivity.map((item) => (
                  <ActivityRow key={item.id} item={item} />
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

function QuickAction({
  to,
  label,
  description,
}: {
  to: string;
  label: string;
  description: string;
}) {
  return (
    <li>
      <Link
        to={to}
        className="block rounded-lg border border-transparent px-3 py-2.5 transition-colors hover:border-border hover:bg-muted/60"
      >
        <p className="text-sm font-medium text-foreground">{label}</p>
        <p className="text-xs text-muted-foreground">{description}</p>
      </Link>
    </li>
  );
}

function ActivityRow({ item }: { item: DashboardActivityItem }) {
  if (item.kind === "shipment_created") {
    return (
      <li className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
        <div className="mt-0.5 rounded-lg bg-primary/10 p-2 text-primary">
          <Ship className="size-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-foreground">
            Shipment{" "}
            <Link
              to={`/shipments/${item.shipmentId}`}
              className="font-medium text-primary hover:underline"
            >
              {item.reference}
            </Link>{" "}
            created for {item.companyName}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {shipmentStatusLabel(item.status)} ·{" "}
            {new Date(item.occurredAt).toLocaleString()}
          </p>
        </div>
      </li>
    );
  }

  return (
    <li className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
      <div className="mt-0.5 rounded-lg bg-primary/10 p-2 text-primary">
        <FileText className="size-4" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-foreground">
          <span className="font-medium">{item.filename}</span> uploaded to{" "}
          <Link
            to={`/shipments/${item.shipmentId}`}
            className="text-primary hover:underline"
          >
            {item.shipmentReference}
          </Link>
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {documentTypeLabel(item.documentType)} · {item.companyName} ·{" "}
          {new Date(item.occurredAt).toLocaleString()}
        </p>
      </div>
    </li>
  );
}
