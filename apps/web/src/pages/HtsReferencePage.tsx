import { useCallback, useEffect, useState } from "react";
import { BookOpen, Search } from "lucide-react";
import type { HtsEdition, HtsReferenceCode } from "@clearentry/shared";
import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { LoadingIndicator } from "@/components/loading-indicator";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { useToast } from "@/components/toast-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/services/api";
import {
  activateHtsEdition,
  getHtsCode,
  listHtsEditions,
  searchHtsCodes,
} from "@/services/hts";

export function HtsReferencePage() {
  const { pushToast } = useToast();
  const [editions, setEditions] = useState<HtsEdition[]>([]);
  const [query, setQuery] = useState("9617.00.10.00");
  const [results, setResults] = useState<HtsReferenceCode[]>([]);
  const [selected, setSelected] = useState<HtsReferenceCode | null>(null);
  const [editionMeta, setEditionMeta] = useState<HtsEdition | null>(null);
  const [referenceAvailable, setReferenceAvailable] = useState(true);
  const [loadingEditions, setLoadingEditions] = useState(true);
  const [searching, setSearching] = useState(false);

  const refreshEditions = useCallback(async () => {
    setLoadingEditions(true);
    try {
      const data = await listHtsEditions();
      setEditions(data);
    } catch {
      setEditions([]);
    } finally {
      setLoadingEditions(false);
    }
  }, []);

  useEffect(() => {
    void refreshEditions();
  }, [refreshEditions]);

  async function handleSearch() {
    setSearching(true);
    try {
      const response = await searchHtsCodes({ q: query, limit: 50 });
      setResults(response.data);
      setEditionMeta(response.meta.edition);
      setReferenceAvailable(response.meta.referenceDataAvailable);
      if (!response.meta.referenceDataAvailable) {
        pushToast({
          tone: "info",
          title: "HTS reference unavailable",
          description:
            "Import an official USITC JSON or CSV edition from Settings.",
        });
      }
      if (response.data[0]) {
        setSelected(response.data[0]);
      } else {
        setSelected(null);
      }
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Search failed",
        description:
          err instanceof ApiError ? err.message : "Unable to search HTS codes",
      });
    } finally {
      setSearching(false);
    }
  }

  async function openDetail(code: HtsReferenceCode) {
    try {
      const response = await getHtsCode(code.htsCode, code.editionId);
      setSelected(response.data ?? code);
    } catch {
      setSelected(code);
    }
  }

  async function handleActivate(editionId: string) {
    try {
      await activateHtsEdition(editionId);
      pushToast({
        tone: "success",
        title: "Active edition updated",
        description: "HTS lookups will use the selected USITC edition.",
      });
      await refreshEditions();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Unable to activate edition",
        description:
          err instanceof ApiError ? err.message : "Activation failed",
      });
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="HTS Reference"
        description="Search official USITC Harmonized Tariff Schedule codes imported into ClearEntry. Existence in the reference does not prove correct classification."
      />

      <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
          <div className="flex-1 space-y-2">
            <label
              htmlFor="hts-reference-search"
              className="text-sm font-medium text-foreground"
            >
              Search by code, heading, or description
            </label>
            <Input
              id="hts-reference-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="e.g. 9617.00.10.00 or vacuum flask"
              onKeyDown={(event) => {
                if (event.key === "Enter") void handleSearch();
              }}
            />
          </div>
          <Button
            type="button"
            onClick={() => void handleSearch()}
            disabled={searching}
          >
            <Search className="size-4" />
            {searching ? "Searching..." : "Search"}
          </Button>
        </div>
        {editionMeta ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Active search edition: {editionMeta.editionLabel}
            {editionMeta.publicationDate
              ? ` · published ${editionMeta.publicationDate}`
              : ""}
            {editionMeta.fileFormat ? ` · ${editionMeta.fileFormat}` : ""}
          </p>
        ) : null}
        {!referenceAvailable ? (
          <p className="mt-3 text-sm text-amber-700">
            Tariff reference data is outdated or unavailable. Import an official
            dataset from Settings.
          </p>
        ) : null}
      </section>

      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-foreground">Results</h2>
          {results.length === 0 ? (
            <EmptyState
              title="No HTS results yet"
              description="Search an official code such as 9617.00.10.00 after importing a USITC edition."
              icon={BookOpen}
            />
          ) : (
            <div className="mt-4">
              <DataTable
                getRowId={(row) => row.id}
                columns={[
                  {
                    id: "code",
                    header: "HTS Code",
                    cell: (row) => row.htsCode,
                  },
                  {
                    id: "description",
                    header: "Official Description",
                    cell: (row) => row.description,
                  },
                  {
                    id: "unit",
                    header: "Unit",
                    cell: (row) => row.unitOfQuantity || "—",
                  },
                  {
                    id: "general",
                    header: "General",
                    cell: (row) => row.generalRate || "—",
                  },
                  {
                    id: "special",
                    header: "Special",
                    cell: (row) => row.specialRate || "—",
                  },
                  {
                    id: "column2",
                    header: "Column 2",
                    cell: (row) => row.column2Rate || "—",
                  },
                  {
                    id: "edition",
                    header: "Edition",
                    cell: (row) => row.editionLabel,
                  },
                  {
                    id: "actions",
                    header: "Actions",
                    cell: (row) => (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void openDetail(row)}
                      >
                        View
                      </Button>
                    ),
                  },
                ]}
                rows={results}
              />
            </div>
          )}
        </section>

        <div className="space-y-6">
          <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
            <h2 className="text-sm font-semibold text-foreground">
              HTS Detail
            </h2>
            {!selected ? (
              <p className="mt-3 text-sm text-muted-foreground">
                Select a result to inspect official rates and edition provenance.
              </p>
            ) : (
              <dl className="mt-4 grid gap-3 text-sm">
                <div>
                  <dt className="text-muted-foreground">Complete code</dt>
                  <dd className="font-medium">{selected.htsCode}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Official description</dt>
                  <dd className="font-medium">{selected.description}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Parent code</dt>
                  <dd className="font-medium">{selected.parentCode || "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Unit of quantity</dt>
                  <dd className="font-medium">
                    {selected.unitOfQuantity || "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">General rate</dt>
                  <dd className="font-medium">{selected.generalRate || "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Special rate</dt>
                  <dd className="font-medium">{selected.specialRate || "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Column 2 rate</dt>
                  <dd className="font-medium">{selected.column2Rate || "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Edition</dt>
                  <dd className="font-medium">
                    {selected.editionLabel}
                    {selected.publicationDate
                      ? ` · ${selected.publicationDate}`
                      : ""}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Official source</dt>
                  <dd className="font-medium">{selected.source}</dd>
                </div>
              </dl>
            )}
          </section>

          <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
            <h2 className="text-sm font-semibold text-foreground">
              Imported editions
            </h2>
            {loadingEditions ? (
              <LoadingIndicator label="Loading editions" />
            ) : editions.length === 0 ? (
              <EmptyState
                title="No editions imported"
                description="Use Settings to import an official USITC JSON or CSV dataset."
              />
            ) : (
              <div className="mt-3 space-y-3">
                {editions.map((edition) => (
                  <div
                    key={edition.id}
                    className="rounded-lg border border-border px-3 py-2 text-sm"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-medium">{edition.editionLabel}</p>
                        <p className="text-muted-foreground">
                          {edition.codeCount} codes · {edition.importStatus} ·{" "}
                          {edition.fileFormat ?? "n/a"}
                        </p>
                      </div>
                      {edition.isActive ? (
                        <StatusBadge tone="success" label="Active" />
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void handleActivate(edition.id)}
                        >
                          Activate
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
