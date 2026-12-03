import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { Download, Eye, FileText, Trash2 } from "lucide-react";
import {
  DOCUMENT_TYPES,
  documentTypeLabel,
  formatFileSize,
  type Company,
  type DocumentType,
  type Shipment,
  type ShipmentDocument,
} from "@clearentry/shared";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { FilterControls } from "@/components/filter-controls";
import { PageHeader } from "@/components/page-header";
import { SearchInput } from "@/components/search-input";
import { useToast } from "@/components/toast-provider";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { DocumentPreviewDialog } from "@/features/documents/document-preview-dialog";
import { ApiError } from "@/services/api";
import { listCompanies } from "@/services/companies";
import {
  deleteDocument,
  downloadDocumentFile,
  listDocuments,
} from "@/services/documents";
import { listShipments } from "@/services/shipments";

type LoadState = "loading" | "ready" | "error";

export function DocumentsPage() {
  const { pushToast } = useToast();
  const [documents, setDocuments] = useState<ShipmentDocument[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<DocumentType | "all">("all");
  const [companyFilter, setCompanyFilter] = useState("all");
  const [shipmentFilter, setShipmentFilter] = useState("all");
  const [previewTarget, setPreviewTarget] = useState<ShipmentDocument | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<ShipmentDocument | null>(
    null,
  );

  const loadFilters = useCallback(async () => {
    try {
      const [companyData, shipmentData] = await Promise.all([
        listCompanies(),
        listShipments(),
      ]);
      setCompanies(companyData);
      setShipments(shipmentData);
    } catch {
      // Filters can still render empty if this fails.
    }
  }, []);

  const loadDocuments = useCallback(async () => {
    setLoadState("loading");
    setError(null);

    try {
      const response = await listDocuments({
        search,
        documentType: typeFilter,
        companyId: companyFilter === "all" ? undefined : companyFilter,
        shipmentId: shipmentFilter === "all" ? undefined : shipmentFilter,
      });
      setDocuments(response.data);
      setLoadState("ready");
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to load documents";
      setError(message);
      setLoadState("error");
    }
  }, [search, typeFilter, companyFilter, shipmentFilter]);

  useEffect(() => {
    void loadFilters();
  }, [loadFilters]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void loadDocuments();
    }, 250);
    return () => window.clearTimeout(handle);
  }, [loadDocuments]);

  const filteredShipments = useMemo(() => {
    if (companyFilter === "all") {
      return shipments;
    }
    return shipments.filter((shipment) => shipment.company.id === companyFilter);
  }, [shipments, companyFilter]);

  async function handleDownload(document: ShipmentDocument) {
    try {
      await downloadDocumentFile(document);
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Download failed",
        description:
          err instanceof Error ? err.message : "Unable to download document",
      });
    }
  }

  async function handleDelete() {
    if (!deleteTarget) {
      return;
    }

    try {
      await deleteDocument(deleteTarget.id);
      pushToast({
        tone: "success",
        title: "Document deleted",
        description: `${deleteTarget.originalFilename} was removed.`,
      });
      setDeleteTarget(null);
      await loadDocuments();
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to delete document";
      pushToast({
        tone: "error",
        title: "Delete failed",
        description: message,
      });
    }
  }

  const columns = useMemo<DataTableColumn<ShipmentDocument>[]>(
    () => [
      {
        id: "filename",
        header: "Filename",
        cell: (row) => (
          <div className="min-w-0">
            <p className="truncate font-medium text-foreground">
              {row.originalFilename}
            </p>
            {row.notes ? (
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {row.notes}
              </p>
            ) : null}
          </div>
        ),
      },
      {
        id: "type",
        header: "Type",
        cell: (row) => documentTypeLabel(row.documentType),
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
        id: "shipment",
        header: "Shipment",
        cell: (row) => (
          <Link
            to={`/shipments/${row.shipment.id}`}
            className="font-mono text-xs tracking-wide text-primary hover:underline"
          >
            {row.shipment.reference}
          </Link>
        ),
      },
      {
        id: "size",
        header: "Size",
        cell: (row) => formatFileSize(row.fileSize),
      },
      {
        id: "uploaded",
        header: "Upload date",
        cell: (row) => new Date(row.uploadedAt).toLocaleString(),
      },
      {
        id: "actions",
        header: "Actions",
        className: "w-[1%] whitespace-nowrap",
        cell: (row) => (
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Preview ${row.originalFilename}`}
              disabled={!row.previewable}
              onClick={() => setPreviewTarget(row)}
            >
              <Eye className="size-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Download ${row.originalFilename}`}
              onClick={() => void handleDownload(row)}
            >
              <Download className="size-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Delete ${row.originalFilename}`}
              onClick={() => setDeleteTarget(row)}
            >
              <Trash2 className="size-4" />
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
        title="Documents"
        description="Browse shipping documents across all local demo companies."
      />

      <FilterControls>
        <SearchInput
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search documents"
          aria-label="Search documents"
        />
        <Select
          aria-label="Filter by document type"
          value={typeFilter}
          onChange={(event) =>
            setTypeFilter(event.target.value as DocumentType | "all")
          }
          className="w-full sm:w-52"
        >
          <option value="all">All types</option>
          {DOCUMENT_TYPES.map((type) => (
            <option key={type} value={type}>
              {documentTypeLabel(type)}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Filter by company"
          value={companyFilter}
          onChange={(event) => {
            setCompanyFilter(event.target.value);
            setShipmentFilter("all");
          }}
          className="w-full sm:w-52"
        >
          <option value="all">All companies</option>
          {companies.map((company) => (
            <option key={company.id} value={company.id}>
              {company.name}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Filter by shipment"
          value={shipmentFilter}
          onChange={(event) => setShipmentFilter(event.target.value)}
          className="w-full sm:w-52"
        >
          <option value="all">All shipments</option>
          {filteredShipments.map((shipment) => (
            <option key={shipment.id} value={shipment.id}>
              {shipment.reference}
            </option>
          ))}
        </Select>
      </FilterControls>

      {loadState === "error" ? (
        <EmptyState
          icon={FileText}
          title="Unable to load documents"
          description={error ?? "Something went wrong."}
          action={
            <Button type="button" onClick={() => void loadDocuments()}>
              Retry
            </Button>
          }
        />
      ) : (
        <DataTable
          columns={columns}
          rows={documents}
          getRowId={(row) => row.id}
          loading={loadState === "loading"}
          emptyIcon={FileText}
          emptyTitle="No documents yet"
          emptyDescription="Upload files from a shipment's Documents tab. They will appear here across all companies."
        />
      )}

      <DocumentPreviewDialog
        document={previewTarget}
        open={Boolean(previewTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setPreviewTarget(null);
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
          }
        }}
        title="Delete document?"
        description={
          deleteTarget
            ? `${deleteTarget.originalFilename} will be permanently removed from storage.`
            : "This document will be permanently removed."
        }
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => {
          void handleDelete();
        }}
      />
    </div>
  );
}
