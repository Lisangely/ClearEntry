import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Eye, Pencil, RefreshCw, Ship, Trash2 } from "lucide-react";
import {
  SHIPMENT_STATUSES,
  type Company,
  type CreateShipmentInput,
  type Shipment,
  type ShipmentStatus,
} from "@clearentry/shared";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { FilterControls } from "@/components/filter-controls";
import { LoadingIndicator } from "@/components/loading-indicator";
import { PageHeader } from "@/components/page-header";
import { SearchInput } from "@/components/search-input";
import { StatusBadge } from "@/components/status-badge";
import { useToast } from "@/components/toast-provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ShipmentFormDialog } from "@/features/shipments/shipment-form";
import {
  shipmentStatusLabel,
  shipmentStatusTone,
  transportationModeLabel,
} from "@/features/shipments/shipment-status";
import { ApiError } from "@/services/api";
import { listCompanies } from "@/services/companies";
import {
  createShipment,
  deleteShipment,
  listShipments,
  updateShipment,
} from "@/services/shipments";

type LoadState = "loading" | "ready" | "error";

export function ShipmentsPage() {
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<ShipmentStatus | "all">(
    "all",
  );
  const [companyFilter, setCompanyFilter] = useState(
    () => searchParams.get("companyId") ?? "all",
  );
  const [originFilter, setOriginFilter] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [formMode, setFormMode] = useState<"create" | "edit">("create");
  const [selectedShipment, setSelectedShipment] = useState<Shipment | null>(
    null,
  );
  const [submitting, setSubmitting] = useState(false);
  const [statusTarget, setStatusTarget] = useState<Shipment | null>(null);
  const [nextStatus, setNextStatus] = useState<ShipmentStatus>("draft");
  const [statusSaving, setStatusSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Shipment | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const companyId = searchParams.get("companyId");
    if (companyId) {
      setCompanyFilter(companyId);
    }
  }, [searchParams]);

  useEffect(() => {
    if (searchParams.get("create") !== "1") {
      return;
    }
    setFormMode("create");
    setSelectedShipment(null);
    setFormOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete("create");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const loadCompanies = useCallback(async () => {
    try {
      const data = await listCompanies();
      setCompanies(data);
    } catch {
      // Companies filter/form can still render empty if this fails.
    }
  }, []);

  const loadShipments = useCallback(async () => {
    setLoadState("loading");
    setError(null);

    try {
      const data = await listShipments({
        search,
        status: statusFilter,
        companyId: companyFilter === "all" ? undefined : companyFilter,
        originCountry: originFilter || undefined,
      });
      setShipments(data);
      setLoadState("ready");
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to load shipments";
      setError(message);
      setLoadState("error");
    }
  }, [search, statusFilter, companyFilter, originFilter]);

  useEffect(() => {
    void loadCompanies();
  }, [loadCompanies]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void loadShipments();
    }, 250);
    return () => window.clearTimeout(handle);
  }, [loadShipments]);

  async function handleSubmit(values: CreateShipmentInput) {
    setSubmitting(true);
    try {
      if (formMode === "create") {
        await createShipment(values);
        pushToast({
          tone: "success",
          title: "Shipment created",
          description: `${values.reference} was saved successfully.`,
        });
      } else if (selectedShipment) {
        await updateShipment(selectedShipment.id, values);
        pushToast({
          tone: "success",
          title: "Shipment updated",
          description: `${values.reference} was updated successfully.`,
        });
      }

      setFormOpen(false);
      setSelectedShipment(null);
      await loadShipments();
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to save shipment";
      pushToast({
        tone: "error",
        title: "Save failed",
        description: message,
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStatusSave() {
    if (!statusTarget) {
      return;
    }

    setStatusSaving(true);
    try {
      await updateShipment(statusTarget.id, { status: nextStatus });
      pushToast({
        tone: "success",
        title: "Status updated",
        description: `${statusTarget.reference} is now ${shipmentStatusLabel(nextStatus)}.`,
      });
      setStatusTarget(null);
      await loadShipments();
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : "Unable to update shipment status";
      pushToast({
        tone: "error",
        title: "Status update failed",
        description: message,
      });
    } finally {
      setStatusSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget || deleting) {
      return;
    }

    setDeleting(true);
    try {
      const deleted = await deleteShipment(deleteTarget.id);
      pushToast({
        tone: "success",
        title: "Shipment deleted",
        description: `${deleted.reference} was permanently removed.`,
      });
      setDeleteTarget(null);
      await loadShipments();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Delete failed",
        description:
          err instanceof ApiError
            ? err.message
            : "Unable to delete shipment",
      });
    } finally {
      setDeleting(false);
    }
  }

  const columns = useMemo<DataTableColumn<Shipment>[]>(
    () => [
      {
        id: "reference",
        header: "Reference",
        cell: (row) => (
          <Link
            to={`/shipments/${row.id}`}
            className="font-medium text-foreground hover:text-primary"
          >
            {row.reference}
          </Link>
        ),
      },
      {
        id: "company",
        header: "Company",
        cell: (row) => (
          <div>
            <p className="font-medium">{row.company.name}</p>
            <p className="text-xs text-muted-foreground">{row.company.code}</p>
          </div>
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
        id: "mode",
        header: "Mode",
        cell: (row) => transportationModeLabel(row.transportationMode),
      },
      {
        id: "eta",
        header: "Estimated Arrival",
        cell: (row) => row.estimatedArrival || "—",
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
        id: "products",
        header: "Products",
        cell: (row) => row.productCount,
      },
      {
        id: "documents",
        header: "Documents",
        cell: (row) => row.documentCount,
      },
      {
        id: "actions",
        header: "Actions",
        className: "w-[1%] whitespace-nowrap",
        cell: (row) => (
          <div className="flex items-center gap-1">
            <Link
              to={`/shipments/${row.id}`}
              className="inline-flex size-7 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-muted"
              aria-label={`View ${row.reference}`}
            >
              <Eye className="size-4" />
            </Link>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Edit ${row.reference}`}
              onClick={() => {
                setFormMode("edit");
                setSelectedShipment(row);
                setFormOpen(true);
              }}
            >
              <Pencil className="size-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Change status for ${row.reference}`}
              onClick={() => {
                setStatusTarget(row);
                setNextStatus(row.status);
              }}
            >
              <RefreshCw className="size-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Delete ${row.reference}`}
              onClick={() => setDeleteTarget(row)}
            >
              <Trash2 className="size-4 text-red-600" />
            </Button>
          </div>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Shipments"
        description="Track inbound import operations linked to your companies."
        actions={
          <Button
            onClick={() => {
              setFormMode("create");
              setSelectedShipment(null);
              setFormOpen(true);
            }}
            disabled={companies.length === 0}
          >
            Create shipment
          </Button>
        }
      />

      {companies.length === 0 ? (
        <EmptyState
          icon={Ship}
          title="Create a company first"
          description="Shipments must belong to an existing company. Add a company before creating shipments."
          action={
            <Link
              to="/companies"
              className="inline-flex h-8 items-center justify-center rounded-lg bg-primary px-2.5 text-sm font-medium text-primary-foreground"
            >
              Go to companies
            </Link>
          }
        />
      ) : null}

      <FilterControls
        onClear={() => {
          setSearch("");
          setStatusFilter("all");
          setCompanyFilter("all");
          setOriginFilter("");
        }}
      >
        <SearchInput
          placeholder="Search shipments"
          aria-label="Search shipments"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Select
          aria-label="Filter by company"
          className="w-full max-w-[220px]"
          value={companyFilter}
          onChange={(event) => setCompanyFilter(event.target.value)}
        >
          <option value="all">All companies</option>
          {companies.map((company) => (
            <option key={company.id} value={company.id}>
              {company.name}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Filter by status"
          className="w-full max-w-[180px]"
          value={statusFilter}
          onChange={(event) =>
            setStatusFilter(event.target.value as ShipmentStatus | "all")
          }
        >
          <option value="all">All statuses</option>
          {SHIPMENT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {shipmentStatusLabel(status)}
            </option>
          ))}
        </Select>
        <Input
          aria-label="Filter by origin country"
          className="h-9 w-full max-w-[180px] bg-card"
          placeholder="Origin country"
          value={originFilter}
          onChange={(event) => setOriginFilter(event.target.value)}
        />
      </FilterControls>

      {loadState === "loading" ? (
        <div className="rounded-xl border border-border bg-card px-6 py-16">
          <LoadingIndicator label="Loading shipments" />
        </div>
      ) : null}

      {loadState === "error" ? (
        <EmptyState
          icon={Ship}
          title="Unable to load shipments"
          description={error ?? "Something went wrong while loading shipments."}
          action={
            <Button type="button" onClick={() => void loadShipments()}>
              Retry
            </Button>
          }
        />
      ) : null}

      {loadState === "ready" ? (
        <DataTable
          columns={columns}
          rows={shipments}
          getRowId={(row) => row.id}
          emptyIcon={Ship}
          emptyTitle="No shipments yet"
          emptyDescription="Create a shipment linked to a company to start tracking import operations."
          emptyAction={
            <Button
              onClick={() => {
                setFormMode("create");
                setSelectedShipment(null);
                setFormOpen(true);
              }}
              disabled={companies.length === 0}
            >
              Create shipment
            </Button>
          }
        />
      ) : null}

      <ShipmentFormDialog
        open={formOpen}
        mode={formMode}
        shipment={selectedShipment}
        companies={companies}
        submitting={submitting}
        onOpenChange={setFormOpen}
        onSubmit={handleSubmit}
      />

      <Dialog
        open={Boolean(statusTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setStatusTarget(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change shipment status</DialogTitle>
            <DialogDescription>
              Update the internal workflow status for{" "}
              {statusTarget?.reference ?? "this shipment"}.
            </DialogDescription>
          </DialogHeader>
          <Select
            aria-label="New shipment status"
            value={nextStatus}
            onChange={(event) =>
              setNextStatus(event.target.value as ShipmentStatus)
            }
          >
            {SHIPMENT_STATUSES.map((status) => (
              <option key={status} value={status}>
                {shipmentStatusLabel(status)}
              </option>
            ))}
          </Select>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setStatusTarget(null)}
              disabled={statusSaving}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void handleStatusSave()}
              disabled={statusSaving}
            >
              {statusSaving ? "Saving..." : "Update status"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleting) {
            setDeleteTarget(null);
          }
        }}
        title="Delete shipment?"
        description={
          deleteTarget
            ? `${deleteTarget.reference} and its products, documents, and related review data will be permanently removed. This cannot be undone.`
            : "This shipment will be permanently removed."
        }
        confirmLabel={deleting ? "Deleting..." : "Delete Shipment"}
        tone="danger"
        busy={deleting}
        keepOpenOnConfirm
        onConfirm={() => {
          void handleDelete();
        }}
      />
    </div>
  );
}
