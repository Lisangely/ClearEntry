import { useEffect, useState } from "react";
import { FormField, FormLayout } from "@/components/form-layout";
import { LoadingIndicator } from "@/components/loading-indicator";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { useToast } from "@/components/toast-provider";
import { useHealth } from "@/hooks/useHealth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AiExtractionSettings, HtsEdition } from "@clearentry/shared";
import { getAiExtractionSettings } from "@/services/extractions";
import { importHtsReference, listHtsEditions } from "@/services/hts";

export function SettingsPage() {
  const health = useHealth();
  const { pushToast } = useToast();
  const [aiSettings, setAiSettings] = useState<AiExtractionSettings | null>(
    null,
  );
  const [editions, setEditions] = useState<HtsEdition[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [editionLabel, setEditionLabel] = useState("2026 HTS Revision 23");
  const [revisionNumber, setRevisionNumber] = useState("23");
  const [publicationDate, setPublicationDate] = useState("2026-11-10");
  const [sourceUrl, setSourceUrl] = useState(
    "https://www.usitc.gov/harmonized_tariff_information/hts/archive/list",
  );
  const [importToken, setImportToken] = useState("local-hts-import");
  const [importing, setImporting] = useState(false);

  async function refreshEditions() {
    try {
      const data = await listHtsEditions();
      setEditions(data);
    } catch {
      setEditions([]);
    }
  }

  useEffect(() => {
    void refreshEditions();
    void getAiExtractionSettings()
      .then(setAiSettings)
      .catch(() => setAiSettings(null));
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
        description="Local environment status for this ClearEntry MVP. Workspace preferences are not persisted yet."
      />

      <div className="grid gap-4 xl:grid-cols-2">
        <FormLayout
          title="Workspace"
          description="Display-only values for the local demo. Authentication and tenant settings will come later."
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
            <EnvItem label="Environment" value="Local MVP" />
            <EnvItem label="Web" value="http://localhost:5173" />
            <EnvItem label="API" value="http://127.0.0.1:3001" />
            <EnvItem
              label="Database"
              value={
                health.status === "ready"
                  ? health.health.database === "connected"
                    ? "SQLite connected"
                    : "Unavailable"
                  : "Checking"
              }
            />
          </div>
        </FormLayout>
      </div>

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
          Local OCR (Tesseract) is enabled by default via OCR_ENABLED and does not
          require paid APIs. Vision AI remains off unless AI_EXTRACTION_ENABLED and
          AI_API_KEY are set in apps/api/.env.
        </p>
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
