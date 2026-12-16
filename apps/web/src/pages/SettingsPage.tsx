import { useEffect, useState } from "react";
import { FormField, FormLayout } from "@/components/form-layout";
import { LoadingIndicator } from "@/components/loading-indicator";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { useToast } from "@/components/toast-provider";
import { useAppVersion } from "@/hooks/useAppVersion";
import { useHealth } from "@/hooks/useHealth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  AiExtractionSettings,
  BugReport,
  BugReportStatus,
  Company,
  HtsEdition,
} from "@clearentry/shared";
import { getAiExtractionSettings } from "@/services/extractions";
import { listCompanies } from "@/services/companies";
import {
  importClientHtsWorkbook,
  importHtsReference,
  listHtsEditions,
  mapClientHtsCompany,
  previewClientHtsWorkbook,
  type ClientHtsCompanyMapping,
  type ClientHtsImportPreview,
} from "@/services/hts";
import { listBugReports, updateBugReport } from "@/services/bug-reports";

const BUG_STATUSES: BugReportStatus[] = [
  "open",
  "triaged",
  "in_progress",
  "resolved",
  "wont_fix",
];

export function SettingsPage() {
  const health = useHealth();
  const version = useAppVersion();
  const { pushToast } = useToast();
  const [aiSettings, setAiSettings] = useState<AiExtractionSettings | null>(
    null,
  );
  const [editions, setEditions] = useState<HtsEdition[]>([]);
  const [bugReports, setBugReports] = useState<BugReport[]>([]);
  const [bugsLoading, setBugsLoading] = useState(true);
  const [bugsError, setBugsError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [editionLabel, setEditionLabel] = useState("2026 HTS Revision 23");
  const [revisionNumber, setRevisionNumber] = useState("23");
  const [publicationDate, setPublicationDate] = useState("2026-11-10");
  const [sourceUrl, setSourceUrl] = useState(
    "https://www.usitc.gov/harmonized_tariff_information/hts/archive/list",
  );
  const [importToken, setImportToken] = useState("local-hts-import");
  const [importing, setImporting] = useState(false);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [clientRefFile, setClientRefFile] = useState<File | null>(null);
  const [clientRefCompanyId, setClientRefCompanyId] = useState("");
  const [clientRefKey, setClientRefKey] = useState<
    "db_imports" | "jt_computers"
  >("db_imports");
  const [clientRefSourceLabel, setClientRefSourceLabel] = useState(
    "DB Imports Historical Reference",
  );
  const [clientRefPreview, setClientRefPreview] =
    useState<ClientHtsImportPreview | null>(null);
  const [clientRefMapping, setClientRefMapping] =
    useState<ClientHtsCompanyMapping | null>(null);
  const [clientRefBusy, setClientRefBusy] = useState(false);

  async function refreshEditions() {
    try {
      const data = await listHtsEditions();
      setEditions(data);
    } catch {
      setEditions([]);
    }
  }

  async function refreshBugReports() {
    setBugsLoading(true);
    try {
      const data = await listBugReports();
      setBugReports(data);
      setBugsError(null);
    } catch (error) {
      setBugReports([]);
      setBugsError(
        error instanceof Error ? error.message : "Unable to load bug reports",
      );
    } finally {
      setBugsLoading(false);
    }
  }

  useEffect(() => {
    void refreshEditions();
    void refreshBugReports();
    void getAiExtractionSettings()
      .then(setAiSettings)
      .catch(() => setAiSettings(null));
    void listCompanies({ status: "active" })
      .then((rows) => {
        setCompanies(rows);
        if (rows[0] && !clientRefCompanyId) {
          setClientRefCompanyId(rows[0].id);
        }
      })
      .catch(() => setCompanies([]));
    void mapClientHtsCompany({ clientKey: "db_imports" })
      .then(setClientRefMapping)
      .catch(() => setClientRefMapping(null));
  }, []);

  async function handleImport() {
    if (!file) {
      pushToast({
        tone: "error",
        title: "Dataset required",
        description: "Select an official USITC HTS JSON or CSV file to import.",
      });
      return;
    }
    setImporting(true);
    try {
      const result = await importHtsReference({
        file,
        editionLabel,
        revisionNumber,
        publicationDate,
        sourceUrl,
        importToken,
        sourceFilename: file.name,
        activateOnImport: true,
      });
      const summary = result.data.summary;
      pushToast({
        tone: "success",
        title: summary.alreadyImported
          ? "HTS edition already imported"
          : "HTS reference imported",
        description: `${summary.totalEntriesImported} codes · ${summary.rejectedRecords} rejected · status ${summary.importStatus}.`,
      });
      setFile(null);
      await refreshEditions();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Import failed",
        description:
          err instanceof Error
            ? err.message
            : "Unable to import HTS dataset",
      });
    } finally {
      setImporting(false);
    }
  }

  const apiTone =
    health.status === "ready" && health.health.status === "ok"
      ? "success"
      : health.status === "loading"
        ? "info"
        : "danger";

  const apiLabel =
    health.status === "loading"
      ? "Checking"
      : health.status === "ready" && health.health.status === "ok"
        ? "Connected"
        : "Unavailable";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Environment status, beta feedback review, and HTS reference imports."
      />

      <div className="grid gap-4 xl:grid-cols-2">
        <FormLayout
          title="Workspace"
          description="Display-only values for this ClearEntry workspace."
        >
          <FormField
            label="Workspace name"
            htmlFor="workspace-name"
            hint="Shown in the local ClearEntry console."
          >
            <Input
              id="workspace-name"
              defaultValue="ClearEntry Local"
              disabled
            />
          </FormField>
          <FormField
            label="Default timezone"
            htmlFor="timezone"
            hint="Browser locale formatting is used for timestamps in this MVP."
          >
            <Input id="timezone" defaultValue="America/New_York" disabled />
          </FormField>
        </FormLayout>

        <FormLayout
          title="Local environment"
          description="Runtime status for the local development stack. No cloud services are required."
        >
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3 py-3">
            <div>
              <p className="text-sm font-medium text-foreground">API health</p>
              <p className="text-xs text-muted-foreground">
                GET /api/health through the Vite proxy
              </p>
            </div>
            {health.status === "loading" ? (
              <LoadingIndicator size="sm" label="Checking" />
            ) : (
              <StatusBadge label={apiLabel} tone={apiTone} />
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <EnvItem
              label="Build"
              value={
                version.status === "ready"
                  ? version.version.label
                  : "Loading…"
              }
            />
            <EnvItem label="Web" value="http://localhost:5173" />
            <EnvItem label="API" value="http://127.0.0.1:3001" />
            <EnvItem
              label="Database"
              value={
                health.status === "ready"
                  ? health.health.database === "connected"
                    ? "Connected"
                    : "Unavailable"
                  : "Checking"
              }
            />
          </div>
        </FormLayout>
      </div>

      <FormLayout
        title="Bug reports (admin review)"
        description="Private beta feedback. Reports are scrubbed for obvious secrets; never attach customer documents."
      >
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            {bugsLoading
              ? "Loading reports…"
              : `${bugReports.length} report${bugReports.length === 1 ? "" : "s"}`}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void refreshBugReports()}
            disabled={bugsLoading}
          >
            Refresh
          </Button>
        </div>
        {bugsError ? (
          <p className="text-sm text-destructive">{bugsError}</p>
        ) : null}
        {bugsLoading ? (
          <LoadingIndicator label="Loading bug reports" />
        ) : bugReports.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No bug reports yet. Testers can use Report a Bug in the top bar.
          </p>
        ) : (
          <div className="space-y-3">
            {bugReports.map((report) => (
              <div
                key={report.id}
                className="space-y-3 rounded-lg border border-border px-3 py-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-foreground">
                      {report.title}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {new Date(report.createdAt).toLocaleString()}
                      {report.reporterEmail
                        ? ` · ${report.reporterEmail}`
                        : ""}
                      {report.appBuildId ? ` · ${report.appBuildId}` : ""}
                    </p>
                  </div>
                  <select
                    className="h-8 rounded-lg border border-input bg-transparent px-2 text-sm"
                    value={report.status}
                    onChange={(event) => {
                      const status = event.target.value as BugReportStatus;
                      void updateBugReport(report.id, { status })
                        .then((updated) => {
                          setBugReports((current) =>
                            current.map((item) =>
                              item.id === updated.id ? updated : item,
                            ),
                          );
                          pushToast({
                            tone: "success",
                            title: "Bug report updated",
                          });
                        })
                        .catch((error: unknown) => {
                          pushToast({
                            tone: "error",
                            title: "Update failed",
                            description:
                              error instanceof Error
                                ? error.message
                                : "Unable to update report",
                          });
                        });
                    }}
                  >
                    {BUG_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="whitespace-pre-wrap text-sm text-foreground">
                  {report.description}
                </p>
                {report.pageUrl ? (
                  <p className="truncate text-xs text-muted-foreground">
                    Page: {report.pageUrl}
                  </p>
                ) : null}
                <FormField
                  label="Admin notes"
                  htmlFor={`bug-notes-${report.id}`}
                >
                  <Input
                    id={`bug-notes-${report.id}`}
                    defaultValue={report.adminNotes ?? ""}
                    placeholder="Internal triage notes"
                    onBlur={(event) => {
                      const adminNotes = event.target.value;
                      if ((report.adminNotes ?? "") === adminNotes) return;
                      void updateBugReport(report.id, { adminNotes })
                        .then((updated) => {
                          setBugReports((current) =>
                            current.map((item) =>
                              item.id === updated.id ? updated : item,
                            ),
                          );
                        })
                        .catch((error: unknown) => {
                          pushToast({
                            tone: "error",
                            title: "Could not save notes",
                            description:
                              error instanceof Error
                                ? error.message
                                : "Unable to save notes",
                          });
                        });
                    }}
                  />
                </FormField>
              </div>
            ))}
          </div>
        )}
      </FormLayout>

      <FormLayout
        title="AI document scanning"
        description="External AI/OCR is optional and may incur provider usage costs. API keys are configured only via backend environment variables."
      >
        <div className="rounded-lg border border-amber-300/70 bg-amber-50 px-3 py-3 text-sm text-amber-950">
          {aiSettings?.warning ??
            "External processing may transmit commercial documents to the configured provider."}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <EnvItem
            label="AI extraction enabled"
            value={aiSettings?.enabled ? "Yes" : "No"}
          />
          <EnvItem
            label="Provider"
            value={aiSettings?.provider ?? "Not loaded"}
          />
          <EnvItem label="Model" value={aiSettings?.model ?? "—"} />
          <EnvItem
            label="API key configured"
            value={aiSettings?.apiKeyConfigured ? "Yes (hidden)" : "No"}
          />
          <EnvItem
            label="Timeout (ms)"
            value={String(aiSettings?.timeoutMs ?? "—")}
          />
          <EnvItem
            label="Max pages / retries"
            value={
              aiSettings
                ? `${aiSettings.maxPagesPerJob} / ${aiSettings.maxAttempts}`
                : "—"
            }
          />
        </div>
        <p className="text-xs text-muted-foreground">
          On Free hosts, Scan uses browser OCR (PDF.js + Tesseract.js) by default
          via OCR_PROVIDER=auto. Server Local OCR (Tesseract) remains available when
          OCR_PROVIDER=server / OCR_ENABLED and does not
          require paid APIs. Vision AI remains off unless AI_EXTRACTION_ENABLED and
          AI_API_KEY are set in apps/api/.env.
        </p>
      </FormLayout>

      <FormLayout
        title="Client historical HTS references"
        description="Preview and import company-scoped historical client/broker codes (ranking aids only). Never treated as legal rulings. Does not create shipments."
      >
        <p className="text-sm text-muted-foreground">
          Reuses the existing client HTS reference library. USMCA columns are
          recorded for audit only and never auto-approve. Manual product
          approvals are never overwritten.
        </p>
        <FormField label="Client workbook" htmlFor="client-hts-key">
          <select
            id="client-hts-key"
            className="h-9 w-full rounded-lg border border-input bg-transparent px-3 text-sm"
            value={clientRefKey}
            onChange={(event) => {
              const next = event.target.value as "db_imports" | "jt_computers";
              setClientRefKey(next);
              setClientRefSourceLabel(
                next === "db_imports"
                  ? "DB Imports Historical Reference"
                  : "JT Computers Historical Reference",
              );
              setClientRefPreview(null);
              void mapClientHtsCompany({ clientKey: next })
                .then(setClientRefMapping)
                .catch(() => setClientRefMapping(null));
            }}
          >
            <option value="db_imports">DB Imports</option>
            <option value="jt_computers">JT Computers</option>
          </select>
        </FormField>
        <FormField label="Company" htmlFor="client-hts-company">
          <select
            id="client-hts-company"
            className="h-9 w-full rounded-lg border border-input bg-transparent px-3 text-sm"
            value={clientRefCompanyId}
            onChange={(event) => setClientRefCompanyId(event.target.value)}
          >
            <option value="">Select company…</option>
            {companies.map((company) => (
              <option key={company.id} value={company.id}>
                {company.name} ({company.code})
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="Source label" htmlFor="client-hts-source-label">
          <Input
            id="client-hts-source-label"
            value={clientRefSourceLabel}
            onChange={(event) => setClientRefSourceLabel(event.target.value)}
          />
        </FormField>
        <FormField label="Workbook (.xlsx)" htmlFor="client-hts-file">
          <Input
            id="client-hts-file"
            type="file"
            accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) =>
              setClientRefFile(event.target.files?.[0] ?? null)
            }
          />
        </FormField>
        {clientRefMapping ? (
          <div className="rounded-lg border border-border px-3 py-3 text-sm">
            <p className="font-medium text-foreground">
              Auto-mapping: {clientRefMapping.status}
            </p>
            <p className="text-muted-foreground">{clientRefMapping.message}</p>
            {clientRefMapping.candidates.length > 0 ? (
              <ul className="mt-2 list-disc pl-5 text-muted-foreground">
                {clientRefMapping.candidates.map((candidate) => (
                  <li key={candidate.id}>
                    {candidate.name} ({candidate.code}) · {candidate.id}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={clientRefBusy || !clientRefFile}
            onClick={() => {
              if (!clientRefFile) return;
              setClientRefBusy(true);
              void previewClientHtsWorkbook({
                file: clientRefFile,
                clientKey: clientRefKey,
                companyId: clientRefCompanyId || undefined,
                sourceLabel: clientRefSourceLabel,
              })
                .then((preview) => {
                  setClientRefPreview(preview);
                  setClientRefMapping(preview.mapping);
                  pushToast({
                    tone: "success",
                    title: "Preview ready",
                    description: `Accepted ${preview.summary.accepted} · excluded ${preview.summary.excluded} · duplicates ${preview.summary.duplicates} · flagged ${preview.summary.flagged}`,
                  });
                })
                .catch((error: unknown) => {
                  pushToast({
                    tone: "error",
                    title: "Preview failed",
                    description:
                      error instanceof Error
                        ? error.message
                        : "Unable to preview workbook",
                  });
                })
                .finally(() => setClientRefBusy(false));
            }}
          >
            {clientRefBusy ? "Working…" : "Preview import"}
          </Button>
          <Button
            type="button"
            disabled={clientRefBusy || !clientRefFile || !clientRefCompanyId}
            onClick={() => {
              if (!clientRefFile || !clientRefCompanyId) return;
              setClientRefBusy(true);
              void importClientHtsWorkbook({
                file: clientRefFile,
                clientKey: clientRefKey,
                companyId: clientRefCompanyId,
                sourceLabel: clientRefSourceLabel,
              })
                .then((result) => {
                  const summary = result.summary as
                    | ClientHtsImportPreview["summary"]
                    | undefined;
                  pushToast({
                    tone: "success",
                    title: "Client references imported",
                    description: summary
                      ? `Accepted ${summary.accepted} · excluded ${summary.excluded} · duplicates ${summary.duplicates} · flagged ${summary.flagged}`
                      : "Import completed",
                  });
                })
                .catch((error: unknown) => {
                  pushToast({
                    tone: "error",
                    title: "Import blocked or failed",
                    description:
                      error instanceof Error
                        ? error.message
                        : "Unable to import references",
                  });
                })
                .finally(() => setClientRefBusy(false));
            }}
          >
            Import to selected company
          </Button>
        </div>
        {clientRefPreview ? (
          <div className="rounded-lg border border-border px-3 py-3 text-sm">
            <p className="font-medium text-foreground">
              Preview · {clientRefPreview.summary.sourceLabel}
            </p>
            <p className="text-muted-foreground">
              Accepted {clientRefPreview.summary.accepted} · excluded{" "}
              {clientRefPreview.summary.excluded} · in-file duplicates{" "}
              {clientRefPreview.summary.duplicates} · flagged{" "}
              {clientRefPreview.summary.flagged} · product lines{" "}
              {clientRefPreview.summary.productLineRows}
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              {clientRefPreview.disclaimer}
            </p>
          </div>
        ) : null}
      </FormLayout>

      <FormLayout
        title="HTS reference data import"
        description="Import official USITC Harmonized Tariff Schedule JSON (preferred) or CSV files. See apps/api/docs/HTS_IMPORT.md."
      >
        <p className="text-sm text-muted-foreground">
          Download official editions from{" "}
          <a
            href="https://hts.usitc.gov/"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            hts.usitc.gov
          </a>{" "}
          or the{" "}
          <a
            href="https://www.usitc.gov/harmonized_tariff_information/hts/archive/list"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            USITC archive
          </a>
          . ClearEntry never fabricates tariff descriptions or duty rates.
        </p>
        <FormField label="Edition label" htmlFor="hts-edition-label">
          <Input
            id="hts-edition-label"
            value={editionLabel}
            onChange={(event) => setEditionLabel(event.target.value)}
          />
        </FormField>
        <FormField label="Revision number" htmlFor="hts-revision">
          <Input
            id="hts-revision"
            value={revisionNumber}
            onChange={(event) => setRevisionNumber(event.target.value)}
          />
        </FormField>
        <FormField label="Publication date" htmlFor="hts-publication-date">
          <Input
            id="hts-publication-date"
            type="date"
            value={publicationDate}
            onChange={(event) => setPublicationDate(event.target.value)}
          />
        </FormField>
        <FormField label="Source URL" htmlFor="hts-source-url">
          <Input
            id="hts-source-url"
            value={sourceUrl}
            onChange={(event) => setSourceUrl(event.target.value)}
          />
        </FormField>
        <FormField
          label="Local import token"
          htmlFor="hts-import-token"
          hint="Development gate only. Default token is local-hts-import."
        >
          <Input
            id="hts-import-token"
            value={importToken}
            onChange={(event) => setImportToken(event.target.value)}
          />
        </FormField>
        <FormField label="USITC JSON or CSV file" htmlFor="hts-file">
          <Input
            id="hts-file"
            type="file"
            accept=".json,.csv,application/json,text/csv"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </FormField>
        <Button
          type="button"
          onClick={() => void handleImport()}
          disabled={importing}
        >
          {importing ? "Importing..." : "Import HTS Reference Dataset"}
        </Button>
        {editions.length > 0 ? (
          <div className="space-y-2">
            <p className="text-sm font-medium text-foreground">
              Imported editions
            </p>
            {editions.map((edition) => (
              <div
                key={edition.id}
                className="rounded-lg border border-border px-3 py-2 text-sm"
              >
                <p className="font-medium">
                  {edition.editionLabel}
                  {edition.isActive ? " · Active" : ""}
                </p>
                <p className="text-muted-foreground">
                  {edition.codeCount} codes · {edition.importStatus} ·{" "}
                  {edition.fileFormat ?? "unknown format"} · imported{" "}
                  {new Date(edition.importedAt).toLocaleString()} ·{" "}
                  {edition.source}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            No reference editions imported yet.
          </p>
        )}
      </FormLayout>
    </div>
  );
}

function EnvItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border px-3 py-3">
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </p>
      <p className="mt-1 text-sm font-medium text-foreground">{value}</p>
    </div>
  );
}
