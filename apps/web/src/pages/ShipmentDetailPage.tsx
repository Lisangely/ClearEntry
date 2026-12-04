import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import {
  ArrowLeft,
  ClipboardCheck,
  FileBarChart,
  FileText,
  History,
  MapPin,
  Package,
  Pencil,
  RefreshCw,
  Ship,
  Trash2,
} from "lucide-react";
import {
  SHIPMENT_STATUSES,
  type Company,
  type CreateShipmentInput,
  type ProductTotals,
  type ShipmentDetails,
  type ShipmentStatus,
} from "@clearentry/shared";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { LoadingIndicator } from "@/components/loading-indicator";
import { StatusBadge } from "@/components/status-badge";
import { Tabs, TabPanel, type TabItem } from "@/components/tabs";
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
import { Select } from "@/components/ui/select";
import { ShipmentDocumentsPanel } from "@/features/documents/shipment-documents-panel";
import { AuditHistoryPanel } from "@/features/shipments/audit-history-panel";
import { ComplianceReportPanel } from "@/features/shipments/compliance-report-panel";
import {
  ShipmentComplianceTab,
  ShipmentOverviewTab,
} from "@/features/shipments/shipment-detail-sections";
import { ShipmentFormDialog } from "@/features/shipments/shipment-form";
import { ShipmentProductsPanel } from "@/features/shipments/shipment-products-panel";
import {
  shipmentStatusLabel,
  shipmentStatusTone,
} from "@/features/shipments/shipment-status";
import { ApiError } from "@/services/api";
import { listCompanies } from "@/services/companies";
import {
  deleteShipment,
  getShipment,
  updateShipment,
} from "@/services/shipments";

type LoadState = "loading" | "ready" | "not_found" | "error";
type ShipmentTab =
  | "overview"
  | "products"
  | "documents"
  | "compliance"
  | "report"
  | "audit";

const tabItems: TabItem<ShipmentTab>[] = [
  { id: "overview", label: "Overview", icon: <Ship className="size-4" /> },
  { id: "products", label: "Products", icon: <Package className="size-4" /> },
  {
    id: "documents",
    label: "Documents",
    icon: <FileText className="size-4" />,
  },
  {
    id: "compliance",
    label: "Compliance Review",
    icon: <ClipboardCheck className="size-4" />,
  },
  {
    id: "report",
    label: "Compliance Report",
    icon: <FileBarChart className="size-4" />,
  },
  {
    id: "audit",
    label: "Audit History",
    icon: <History className="size-4" />,
  },
];

export function ShipmentDetailPage() {
  const { shipmentId = "" } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { pushToast } = useToast();
  const [shipment, setShipment] = useState<ShipmentDetails | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ShipmentTab>("overview");
  const [autoFindHts, setAutoFindHts] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [nextStatus, setNextStatus] = useState<ShipmentStatus>("draft");
  const [statusSaving, setStatusSaving] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadShipment = useCallback(async () => {
    if (!shipmentId) {
      setError("Shipment id is missing");
      setLoadState("not_found");
      return;
    }

    setLoadState("loading");
    setError(null);

    try {
      const [shipmentData, companyData] = await Promise.all([
        getShipment(shipmentId),
        listCompanies(),
      ]);
      setShipment(shipmentData);
      setCompanies(companyData);
      setNextStatus(shipmentData.status);
      setLoadState("ready");
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setError("The requested shipment could not be found.");
        setLoadState("not_found");
        return;
      }

      const message =
        err instanceof ApiError ? err.message : "Unable to load shipment";
      setError(message);
      setLoadState("error");
    }
  }, [shipmentId]);

  useEffect(() => {
    void loadShipment();
  }, [loadShipment]);

  useEffect(() => {
    const tab = searchParams.get("tab");
    if (
      tab === "overview" ||
      tab === "products" ||
      tab === "documents" ||
      tab === "compliance" ||
      tab === "report" ||
      tab === "audit"
    ) {
      setActiveTab(tab);
    }
    if (searchParams.get("findHts") === "1") {
      setAutoFindHts(true);
      setActiveTab("products");
    }
  }, [searchParams]);

  const routeLabel = useMemo(() => {
    if (!shipment) {
      return "";
    }
    return `${shipment.originCountry} → ${shipment.destinationCountry}`;
  }, [shipment]);

  async function handleSubmit(values: CreateShipmentInput) {
    if (!shipment) {
      return;
    }

    setSubmitting(true);
    try {
      const updated = await updateShipment(shipment.id, values);
      setShipment(updated);
      setFormOpen(false);
      pushToast({
        tone: "success",
        title: "Shipment updated",
        description: `${updated.reference} was saved successfully.`,
      });
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to update shipment";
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
    if (!shipment) {
      return;
    }

    setStatusSaving(true);
    try {
      const updated = await updateShipment(shipment.id, { status: nextStatus });
      setShipment(updated);
      setStatusOpen(false);
      pushToast({
        tone: "success",
        title: "Status updated",
        description: `${updated.reference} is now ${shipmentStatusLabel(nextStatus)}.`,
      });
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
    if (!shipment || deleting) {
      return;
    }

    setDeleting(true);
    try {
      const deleted = await deleteShipment(shipment.id);
      pushToast({
        tone: "success",
        title: "Shipment deleted",
        description: `${deleted.reference} was permanently removed.`,
      });
      setDeleteOpen(false);
      navigate("/shipments");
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

  const handleProductTotalsChange = useCallback((totals: ProductTotals) => {
    setShipment((current) =>
      current
        ? {
            ...current,
            productCount: totals.productCount,
            totalQuantity: totals.totalQuantity,
            totalDeclaredValue: totals.totalDeclaredValue,
          }
        : current,
    );
  }, []);

  const handleDocumentCountChange = useCallback((documentCount: number) => {
    setShipment((current) =>
      current
        ? {
            ...current,
            documentCount,
          }
        : current,
    );
  }, []);

  if (loadState === "loading") {
    return (
      <div className="rounded-xl border border-border bg-card px-6 py-16">
        <LoadingIndicator label="Loading shipment workspace" />
      </div>
    );
  }

  if (loadState === "not_found") {
    return (
      <EmptyState
        icon={Ship}
        title="Shipment not found"
        description={
          error ??
          "This shipment ID is invalid or the record is no longer available."
        }
        action={
          <Link
            to="/shipments"
            className="inline-flex h-8 items-center justify-center rounded-lg border border-border bg-background px-2.5 text-sm font-medium hover:bg-muted"
          >
            Back to shipments
          </Link>
        }
      />
    );
  }

  if (loadState === "error" || !shipment) {
    return (
      <EmptyState
        icon={Ship}
        title="Unable to load shipment"
        description={error ?? "Something went wrong while loading this shipment."}
        action={
          <div className="flex gap-2">
            <Link
              to="/shipments"
              className="inline-flex h-8 items-center justify-center rounded-lg border border-border bg-background px-2.5 text-sm font-medium hover:bg-muted"
            >
              Back to shipments
            </Link>
            <Button onClick={() => void loadShipment()}>Retry</Button>
          </div>
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Link
          to="/shipments"
          className="inline-flex items-center gap-1 hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          Shipments
        </Link>
        <span>/</span>
        <span className="truncate text-foreground">{shipment.reference}</span>
      </div>

      <header className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="border-b border-border bg-[linear-gradient(135deg,oklch(0.97_0.01_250),oklch(0.99_0_0)_55%,oklch(0.95_0.02_250))] px-5 py-6 sm:px-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  label={shipmentStatusLabel(shipment.status)}
                  tone={shipmentStatusTone(shipment.status)}
                />
                <span className="rounded-full border border-border bg-background/80 px-2.5 py-1 text-xs font-medium text-muted-foreground">
                  {shipment.company.code}
                </span>
              </div>

              <div className="space-y-2">
                <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                  {shipment.reference}
                </h1>
                <p className="text-sm text-muted-foreground sm:text-base">
                  <Link
                    to={`/companies/${shipment.company.id}`}
                    className="font-medium text-foreground hover:text-primary"
                  >
                    {shipment.company.name}
                  </Link>
                  <span className="text-muted-foreground">
                    {" "}
                    · Import operation workspace
                  </span>
                </p>
              </div>

              <div className="inline-flex max-w-full items-center gap-2 rounded-xl border border-border/80 bg-background/80 px-3 py-2 text-sm text-foreground">
                <MapPin className="size-4 shrink-0 text-primary" aria-hidden="true" />
                <span className="truncate font-medium">{routeLabel}</span>
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  setNextStatus(shipment.status);
                  setStatusOpen(true);
                }}
              >
                <RefreshCw className="size-4" />
                Change status
              </Button>
              <Button onClick={() => setFormOpen(true)}>
                <Pencil className="size-4" />
                Edit Shipment
              </Button>
              <Button
                variant="outline"
                className="border-red-200 text-red-700 hover:bg-red-50"
                onClick={() => setDeleteOpen(true)}
                disabled={deleting}
              >
                <Trash2 className="size-4" />
                Delete Shipment
              </Button>
            </div>
          </div>
        </div>

        <div className="grid gap-px bg-border sm:grid-cols-3">
          <MetaCell label="Company" value={shipment.company.name} />
          <MetaCell label="Origin" value={shipment.originCountry} />
          <MetaCell label="Destination" value={shipment.destinationCountry} />
        </div>
      </header>

      <Tabs items={tabItems} value={activeTab} onChange={setActiveTab} />

      <TabPanel id="overview" activeId={activeTab}>
        <ShipmentOverviewTab shipment={shipment} />
      </TabPanel>
      <TabPanel id="products" activeId={activeTab}>
        <ShipmentProductsPanel
          shipment={shipment}
          onTotalsChange={handleProductTotalsChange}
          autoFindHts={autoFindHts}
          onAutoFindHtsConsumed={() => {
            setAutoFindHts(false);
            if (
              searchParams.get("findHts") === "1" ||
              searchParams.has("imported")
            ) {
              const next = new URLSearchParams(searchParams);
              next.delete("findHts");
              next.delete("imported");
              setSearchParams(next, { replace: true });
            }
          }}
        />
      </TabPanel>
      <TabPanel id="documents" activeId={activeTab}>
        <ShipmentDocumentsPanel
          shipment={shipment}
          onDocumentCountChange={handleDocumentCountChange}
          onProductsImported={handleProductTotalsChange}
        />
      </TabPanel>
      <TabPanel id="compliance" activeId={activeTab}>
        {shipment ? <ShipmentComplianceTab shipment={shipment} /> : null}
      </TabPanel>
      <TabPanel id="report" activeId={activeTab}>
        {shipment ? <ComplianceReportPanel shipment={shipment} /> : null}
      </TabPanel>
      <TabPanel id="audit" activeId={activeTab}>
        {shipment ? <AuditHistoryPanel shipment={shipment} /> : null}
      </TabPanel>

      <ShipmentFormDialog
        open={formOpen}
        mode="edit"
        shipment={shipment}
        companies={companies}
        submitting={submitting}
        onOpenChange={setFormOpen}
        onSubmit={handleSubmit}
      />

      <Dialog open={statusOpen} onOpenChange={setStatusOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change shipment status</DialogTitle>
            <DialogDescription>
              These statuses are internal workflow indicators, not official
              customs clearance statuses.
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
              onClick={() => setStatusOpen(false)}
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
        open={deleteOpen}
        onOpenChange={(open) => {
          if (!deleting) {
            setDeleteOpen(open);
          }
        }}
        title="Delete shipment?"
        description={`${shipment.reference} and its products, documents, and related review data will be permanently removed. This cannot be undone.`}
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

function MetaCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-card px-5 py-3">
      <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </p>
      <p className="mt-1 truncate text-sm font-medium text-foreground">{value}</p>
    </div>
  );
}
