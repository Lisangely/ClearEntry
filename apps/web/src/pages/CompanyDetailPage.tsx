import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ArrowLeft, Building2, Pencil, Power, Ship } from "lucide-react";
import type {
  CompanyDetails,
  CompanyStatus,
  CreateCompanyInput,
  ShipmentStatus,
} from "@clearentry/shared";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { LoadingIndicator } from "@/components/loading-indicator";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { SummaryCard } from "@/components/summary-card";
import { useToast } from "@/components/toast-provider";
import { Button } from "@/components/ui/button";
import { CompanyFormDialog } from "@/features/companies/company-form";
import {
  companyStatusLabel,
  companyStatusTone,
} from "@/features/companies/company-status";
import {
  shipmentStatusLabel,
  shipmentStatusTone,
} from "@/features/shipments/shipment-status";
import { ApiError } from "@/services/api";
import { getCompany, updateCompany } from "@/services/companies";

type LoadState = "loading" | "ready" | "error";

export function CompanyDetailPage() {
  const { companyId = "" } = useParams();
  const { pushToast } = useToast();
  const [company, setCompany] = useState<CompanyDetails | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const loadCompany = useCallback(async () => {
    if (!companyId) {
      setError("Company id is missing");
      setLoadState("error");
      return;
    }

    setLoadState("loading");
    setError(null);

    try {
      const data = await getCompany(companyId);
      setCompany(data);
      setLoadState("ready");
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to load company";
      setError(message);
      setLoadState("error");
    }
  }, [companyId]);

  useEffect(() => {
    void loadCompany();
  }, [loadCompany]);

  async function handleSubmit(values: CreateCompanyInput) {
    if (!company) {
      return;
    }

    setSubmitting(true);
    try {
      const updated = await updateCompany(company.id, values);
      setCompany(updated);
      setFormOpen(false);
      pushToast({
        tone: "success",
        title: "Company updated",
        description: `${updated.name} was saved successfully.`,
      });
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to update company";
      pushToast({
        tone: "error",
        title: "Save failed",
        description: message,
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStatusToggle() {
    if (!company) {
      return;
    }

    const nextStatus: CompanyStatus =
      company.status === "active" ? "inactive" : "active";

    try {
      const updated = await updateCompany(company.id, { status: nextStatus });
      setCompany(updated);
      pushToast({
        tone: "success",
        title:
          nextStatus === "active" ? "Company activated" : "Company deactivated",
        description: `${updated.name} is now ${companyStatusLabel(nextStatus).toLowerCase()}.`,
      });
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : "Unable to update company status";
      pushToast({
        tone: "error",
        title: "Status update failed",
        description: message,
      });
    }
  }

  if (loadState === "loading") {
    return (
      <div className="rounded-xl border border-border bg-card px-6 py-16">
        <LoadingIndicator label="Loading company" />
      </div>
    );
  }

  if (loadState === "error" || !company) {
    return (
      <EmptyState
        icon={Building2}
        title="Company unavailable"
        description={error ?? "The requested company could not be found."}
        action={
          <div className="flex gap-2">
            <Link
              to="/companies"
              className="inline-flex h-8 items-center justify-center rounded-lg border border-border bg-background px-2.5 text-sm font-medium hover:bg-muted"
            >
              Back to companies
            </Link>
            <Button onClick={() => void loadCompany()}>Retry</Button>
          </div>
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Link to="/companies" className="inline-flex items-center gap-1 hover:text-foreground">
          <ArrowLeft className="size-4" />
          Companies
        </Link>
        <span>/</span>
        <span className="text-foreground">{company.name}</span>
      </div>

      <PageHeader
        title={company.name}
        description={`Company code ${company.code}`}
        actions={
          <>
            <Button variant="outline" onClick={() => setFormOpen(true)}>
              <Pencil className="size-4" />
              Edit
            </Button>
            <Button variant="outline" onClick={() => setConfirmOpen(true)}>
              <Power className="size-4" />
              {company.status === "active" ? "Deactivate" : "Activate"}
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge
          label={companyStatusLabel(company.status)}
          tone={companyStatusTone(company.status)}
        />
        <span className="text-sm text-muted-foreground">
          Updated {new Date(company.updatedAt).toLocaleString()}
        </span>
      </div>

      <section className="grid gap-4 md:grid-cols-3">
        <SummaryCard
          title="Total shipments"
          value={company.shipmentCount}
          description="Shipments linked to this company"
          icon={Ship}
        />
        <SummaryCard
          title="Status"
          value={companyStatusLabel(company.status)}
          description="Companies are deactivated instead of deleted"
        />
        <SummaryCard
          title="Country"
          value={company.country}
          description="Primary operating country"
        />
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-foreground">
            Company information
          </h2>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2">
            <DetailItem label="Name" value={company.name} />
            <DetailItem label="Code" value={company.code} />
            <DetailItem label="Country" value={company.country} />
            <DetailItem label="Address" value={company.address} />
            <DetailItem label="City" value={company.city} />
            <DetailItem label="State" value={company.state} />
          </dl>
        </div>

        <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-foreground">
            Contact information
          </h2>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2">
            <DetailItem label="Contact name" value={company.contactName} />
            <DetailItem label="Email" value={company.contactEmail} />
            <DetailItem label="Phone" value={company.phone} />
            <DetailItem
              label="Created"
              value={new Date(company.createdAt).toLocaleString()}
            />
          </dl>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-foreground">
            Recent shipments
          </h2>
          <Link
            to={`/shipments?companyId=${company.id}`}
            className="text-xs font-medium text-primary hover:underline"
          >
            View all shipments
          </Link>
        </div>

        {company.recentShipments.length === 0 ? (
          <EmptyState
            icon={Ship}
            title="No shipments linked"
            description="Create a shipment for this company from the Shipments page."
            action={
              <Link
                to="/shipments?create=1"
                className="inline-flex h-8 items-center justify-center rounded-lg border border-border bg-background px-2.5 text-sm font-medium hover:bg-muted"
              >
                Create shipment
              </Link>
            }
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-muted/60">
                <tr>
                  <th className="px-4 py-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    Reference
                  </th>
                  <th className="px-4 py-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    Route
                  </th>
                  <th className="px-4 py-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    Status
                  </th>
                  <th className="px-4 py-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    Created
                  </th>
                </tr>
              </thead>
              <tbody>
                {company.recentShipments.map((shipment) => (
                  <tr
                    key={shipment.id}
                    className="border-t border-border hover:bg-muted/40"
                  >
                    <td className="px-4 py-3 font-medium">
                      <Link
                        to={`/shipments/${shipment.id}`}
                        className="text-primary hover:underline"
                      >
                        {shipment.reference}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {shipment.originCountry} → {shipment.destinationCountry}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        label={shipmentStatusLabel(
                          shipment.status as ShipmentStatus,
                        )}
                        tone={shipmentStatusTone(
                          shipment.status as ShipmentStatus,
                        )}
                      />
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {new Date(shipment.createdAt).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <CompanyFormDialog
        open={formOpen}
        mode="edit"
        company={company}
        submitting={submitting}
        onOpenChange={setFormOpen}
        onSubmit={handleSubmit}
      />

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={
          company.status === "active"
            ? "Deactivate company?"
            : "Activate company?"
        }
        description={
          company.status === "active"
            ? "This company will be marked inactive. Historical shipments remain available."
            : "Activate this company to use it again across ClearEntry."
        }
        confirmLabel={company.status === "active" ? "Deactivate" : "Activate"}
        tone={company.status === "active" ? "danger" : "default"}
        onConfirm={() => {
          void handleStatusToggle();
        }}
      />
    </div>
  );
}

function DetailItem({
  label,
  value,
}: {
  label: string;
  value: string | null | undefined;
}) {
  return (
    <div>
      <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="mt-1 text-sm text-foreground">{value || "—"}</dd>
    </div>
  );
}
