import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Building2, Eye, Pencil, Power } from "lucide-react";
import type { Company, CompanyStatus, CreateCompanyInput } from "@clearentry/shared";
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
import { Select } from "@/components/ui/select";
import { CompanyFormDialog } from "@/features/companies/company-form";
import {
  companyStatusLabel,
  companyStatusTone,
} from "@/features/companies/company-status";
import { ApiError } from "@/services/api";
import {
  createCompany,
  listCompanies,
  updateCompany,
} from "@/services/companies";

type LoadState = "loading" | "ready" | "error";

export function CompaniesPage() {
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<CompanyStatus | "all">(
    "all",
  );
  const [formOpen, setFormOpen] = useState(false);
  const [formMode, setFormMode] = useState<"create" | "edit">("create");
  const [selectedCompany, setSelectedCompany] = useState<Company | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [statusTarget, setStatusTarget] = useState<Company | null>(null);

  useEffect(() => {
    if (searchParams.get("create") !== "1") {
      return;
    }
    setFormMode("create");
    setSelectedCompany(null);
    setFormOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete("create");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const loadCompanies = useCallback(async () => {
    setLoadState("loading");
    setError(null);

    try {
      const data = await listCompanies({
        search,
        status: statusFilter,
      });
      setCompanies(data);
      setLoadState("ready");
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to load companies";
      setError(message);
      setLoadState("error");
    }
  }, [search, statusFilter]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void loadCompanies();
    }, 250);

    return () => window.clearTimeout(handle);
  }, [loadCompanies]);

  async function handleSubmit(values: CreateCompanyInput) {
    setSubmitting(true);
    try {
      if (formMode === "create") {
        await createCompany(values);
        pushToast({
          tone: "success",
          title: "Company created",
          description: `${values.name} was saved successfully.`,
        });
      } else if (selectedCompany) {
        await updateCompany(selectedCompany.id, values);
        pushToast({
          tone: "success",
          title: "Company updated",
          description: `${values.name} was updated successfully.`,
        });
      }

      setFormOpen(false);
      setSelectedCompany(null);
      await loadCompanies();
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to save company";
      pushToast({
        tone: "error",
        title: "Save failed",
        description: message,
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStatusConfirm() {
    if (!statusTarget) {
      return;
    }

    const nextStatus: CompanyStatus =
      statusTarget.status === "active" ? "inactive" : "active";

    try {
      await updateCompany(statusTarget.id, { status: nextStatus });
      pushToast({
        tone: "success",
        title:
          nextStatus === "active" ? "Company activated" : "Company deactivated",
        description: `${statusTarget.name} is now ${companyStatusLabel(nextStatus).toLowerCase()}.`,
      });
      setStatusTarget(null);
      await loadCompanies();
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

  const columns = useMemo<DataTableColumn<Company>[]>(
    () => [
      {
        id: "name",
        header: "Company Name",
        cell: (row) => (
          <Link
            to={`/companies/${row.id}`}
            className="font-medium text-foreground hover:text-primary"
          >
            {row.name}
          </Link>
        ),
      },
      {
        id: "code",
        header: "Company Code",
        cell: (row) => (
          <span className="font-mono text-xs tracking-wide">{row.code}</span>
        ),
      },
      {
        id: "country",
        header: "Country",
        cell: (row) => row.country,
      },
      {
        id: "contactName",
        header: "Contact Name",
        cell: (row) => row.contactName || "—",
      },
      {
        id: "email",
        header: "Email",
        cell: (row) => row.contactEmail || "—",
      },
      {
        id: "status",
        header: "Status",
        cell: (row) => (
          <StatusBadge
            label={companyStatusLabel(row.status)}
            tone={companyStatusTone(row.status)}
          />
        ),
      },
      {
        id: "shipments",
        header: "Shipments",
        cell: (row) => row.shipmentCount,
      },
      {
        id: "actions",
        header: "Actions",
        className: "w-[1%] whitespace-nowrap",
        cell: (row) => (
          <div className="flex items-center gap-1">
            <Link
              to={`/companies/${row.id}`}
              className="inline-flex size-7 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-muted"
              aria-label={`View ${row.name}`}
            >
              <Eye className="size-4" />
            </Link>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Edit ${row.name}`}
              onClick={() => {
                setFormMode("edit");
                setSelectedCompany(row);
                setFormOpen(true);
              }}
            >
              <Pencil className="size-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={
                row.status === "active"
                  ? `Deactivate ${row.name}`
                  : `Activate ${row.name}`
              }
              onClick={() => setStatusTarget(row)}
            >
              <Power className="size-4" />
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
        title="Companies"
        description="Manage importers, logistics partners, and related company profiles."
        actions={
          <Button
            onClick={() => {
              setFormMode("create");
              setSelectedCompany(null);
              setFormOpen(true);
            }}
          >
            Add company
          </Button>
        }
      />

      <FilterControls
        onClear={() => {
          setSearch("");
          setStatusFilter("all");
        }}
      >
        <SearchInput
          placeholder="Search companies"
          aria-label="Search companies"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Select
          aria-label="Filter by status"
          className="w-full max-w-[180px]"
          value={statusFilter}
          onChange={(event) =>
            setStatusFilter(event.target.value as CompanyStatus | "all")
          }
        >
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="archived">Archived</option>
        </Select>
      </FilterControls>

      {loadState === "loading" ? (
        <div className="rounded-xl border border-border bg-card px-6 py-16">
          <LoadingIndicator label="Loading companies" />
        </div>
      ) : null}

      {loadState === "error" ? (
        <EmptyState
          icon={Building2}
          title="Unable to load companies"
          description={error ?? "Something went wrong while loading companies."}
          action={
            <Button type="button" onClick={() => void loadCompanies()}>
              Retry
            </Button>
          }
        />
      ) : null}

      {loadState === "ready" ? (
        <DataTable
          columns={columns}
          rows={companies}
          getRowId={(row) => row.id}
          emptyIcon={Building2}
          emptyTitle="No companies yet"
          emptyDescription="Create your first company to start organizing shipments and documents."
          emptyAction={
            <Button
              onClick={() => {
                setFormMode("create");
                setSelectedCompany(null);
                setFormOpen(true);
              }}
            >
              Add company
            </Button>
          }
        />
      ) : null}

      <CompanyFormDialog
        open={formOpen}
        mode={formMode}
        company={selectedCompany}
        submitting={submitting}
        onOpenChange={setFormOpen}
        onSubmit={handleSubmit}
      />

      <ConfirmDialog
        open={Boolean(statusTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setStatusTarget(null);
          }
        }}
        title={
          statusTarget?.status === "active"
            ? "Deactivate company?"
            : "Activate company?"
        }
        description={
          statusTarget?.status === "active"
            ? "Companies are never permanently deleted. Deactivating keeps history available while preventing new work against this company."
            : "Activate this company so it can be used again across ClearEntry."
        }
        confirmLabel={
          statusTarget?.status === "active" ? "Deactivate" : "Activate"
        }
        tone={statusTarget?.status === "active" ? "danger" : "default"}
        onConfirm={() => {
          void handleStatusConfirm();
        }}
      />

    </div>
  );
}
