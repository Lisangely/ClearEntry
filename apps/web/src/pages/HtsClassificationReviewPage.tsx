import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowLeft, Search } from "lucide-react";
import {
  formatMinorAsCurrency,
  htsClassificationLevelLabel,
  htsReviewStatusLabel,
  htsValidationStatusLabel,
  htsAutoApprovalMethodLabel,
  htsAutoApprovalStatusLabel,
  type HtsAutoApprovalHistoryRecord,
  type HtsAutoApprovalRecord,
  type HtsProductReviewPayload,
  type HtsReferenceCode,
} from "@clearentry/shared";
import { EmptyState } from "@/components/empty-state";
import { LoadingIndicator } from "@/components/loading-indicator";
import { StatusBadge } from "@/components/status-badge";
import { useToast } from "@/components/toast-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError } from "@/services/api";
import {
  createProductHtsReview,
  getProductHtsAutoApproval,
  getProductHtsReview,
  overrideProductHtsAutoApproval,
  reopenProductHtsAutoApproval,
  searchHtsCodes,
  updateHtsReview,
} from "@/services/hts";

function validationTone(
  status: HtsProductReviewPayload["validation"]["status"],
): "success" | "danger" | "warning" | "neutral" | "info" {
  switch (status) {
    case "valid_reference_code":
      return "success";
    case "missing_hts_code":
    case "invalid_format":
    case "code_not_found":
      return "danger";
    case "needs_classification_review":
    case "reference_data_unavailable":
      return "warning";
    default:
      return "neutral";
  }
}

export function HtsClassificationReviewPage() {
  const { shipmentId = "", productId = "" } = useParams();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [payload, setPayload] = useState<HtsProductReviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedCode, setSelectedCode] = useState("");
  const [notes, setNotes] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<HtsReferenceCode[]>([]);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [autoApproval, setAutoApproval] = useState<HtsAutoApprovalRecord | null>(
    null,
  );
  const [autoApprovalHistory, setAutoApprovalHistory] = useState<
    HtsAutoApprovalHistoryRecord[]
  >([]);

  const load = useCallback(async () => {
    if (!productId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await getProductHtsReview(productId);
      if (data.product.shipmentId !== shipmentId) {
        throw new ApiError(404, "Product does not belong to this shipment");
      }
      setPayload(data);
      setSelectedCode(
        data.latestReview?.selectedHtsCode ?? data.product.htsCode ?? "",
      );
      setNotes(data.latestReview?.reviewNotes ?? "");
      try {
        const approval = await getProductHtsAutoApproval(productId);
        setAutoApproval(approval.data);
        setAutoApprovalHistory(approval.history);
      } catch {
        setAutoApproval(null);
        setAutoApprovalHistory([]);
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to load HTS classification review",
      );
    } finally {
      setLoading(false);
    }
  }, [productId, shipmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSearch() {
    setSearching(true);
    try {
      const response = await searchHtsCodes({ q: searchQuery, limit: 20 });
      setSearchResults(response.data);
      if (!response.meta.referenceDataAvailable) {
        pushToast({
          tone: "error",
          title: "Reference data unavailable",
          description:
            "Import official USITC HTS CSV data from Settings before searching.",
        });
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

  async function saveReview(
    reviewStatus: "draft" | "flagged" | "confirmed",
    options?: { flag?: boolean },
  ) {
    if (!payload) return;
    setSaving(true);
    try {
      if (payload.latestReview) {
        await updateHtsReview(payload.latestReview.id, {
          selectedHtsCode: selectedCode.trim() || null,
          reviewNotes: notes.trim() || null,
          reviewStatus,
          flagForAdditionalReview: options?.flag,
          applySelectedCodeToProduct: reviewStatus === "confirmed",
        });
      } else {
        await createProductHtsReview(payload.product.id, {
          selectedHtsCode: selectedCode.trim() || null,
          reviewNotes: notes.trim() || null,
          reviewStatus,
          flagForAdditionalReview: options?.flag,
        });
      }
      pushToast({
        tone: "success",
        title:
          reviewStatus === "confirmed"
            ? "Classification confirmed"
            : reviewStatus === "flagged"
              ? "Flagged for additional review"
              : "Review draft saved",
        description:
          reviewStatus === "confirmed"
            ? "Selected HTS code was saved on the product. Existence in the reference edition is not legal proof of correct classification."
            : "Review progress was saved.",
      });
      await load();
      if (reviewStatus === "confirmed") {
        navigate(`/shipments/${shipmentId}`);
      }
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Save failed",
        description:
          err instanceof ApiError ? err.message : "Unable to save HTS review",
      });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-xl border border-border bg-card px-6 py-16">
        <LoadingIndicator label="Loading HTS classification review" />
      </div>
    );
  }

  if (error || !payload) {
    return (
      <EmptyState
        title="Unable to open HTS review"
        description={error ?? "Product review could not be loaded."}
        action={
          <Button type="button" onClick={() => void load()}>
            Retry
          </Button>
        }
      />
    );
  }

  const reference = payload.validation.reference;

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Link
          to={`/shipments/${shipmentId}`}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          Back to Shipment
        </Link>
        <h1 className="text-xl font-semibold text-foreground">
          Review HTS Classification
        </h1>
        <p className="text-sm text-muted-foreground">
          Human review workflow for U.S. HTS research. Automated results are not
          legally definitive classifications.
        </p>
      </div>

      <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
        {payload.disclaimer}
      </p>

      {autoApproval ? (
        <section className="space-y-2 rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">
              HTS approval
            </h2>
            <StatusBadge
              label={htsAutoApprovalStatusLabel(autoApproval.validationStatus)}
              tone={
                autoApproval.validationStatus === "auto_approved"
                  ? "success"
                  : "warning"
              }
            />
          </div>
          <p className="text-sm text-muted-foreground">{autoApproval.explanation}</p>
          <dl className="grid gap-1 text-sm">
            <div>Original Document HTS: {autoApproval.originalHtsCode ?? "—"}</div>
            {autoApproval.evidence.includes("tie_resolved_by_hierarchy") ? (
              <>
                <div>
                  Preferred candidate:{" "}
                  {autoApproval.evidence
                    .find((item) => item.startsWith("preferred:"))
                    ?.slice("preferred:".length) ?? "—"}
                </div>
                <div>
                  Tie-resolution reason:{" "}
                  {autoApproval.evidence
                    .find((item) => item.startsWith("tie_resolution_reason:"))
                    ?.slice("tie_resolution_reason:".length) ??
                    "Ranking tie resolved by official HTS hierarchy."}
                </div>
              </>
            ) : null}
            {autoApproval.approvalMethod ===
            "automatic_hierarchical_child_match" ? (
              <>
                <div>
                  Parent Recommendation: {autoApproval.recommendedHtsCode ?? "—"}
                </div>
                <div>
                  Matching Child Recommendation:{" "}
                  {autoApproval.alternativeHtsCode ?? "—"}
                </div>
                <div>
                  Hierarchical relationship:{" "}
                  {autoApproval.evidence.find((item) =>
                    item.startsWith("hierarchy:"),
                  ) ?? "Verified official parent-child relationship"}
                </div>
              </>
            ) : (
              <div>
                Top recommendation: {autoApproval.recommendedHtsCode ?? "—"}
              </div>
            )}
            {autoApproval.confidence != null ? (
              <div>Confidence: {autoApproval.confidence}%</div>
            ) : null}
            <div>Official edition: {autoApproval.editionLabel ?? "—"}</div>
            <div>
              Approval method:{" "}
              {htsAutoApprovalMethodLabel(autoApproval.approvalMethod)}
            </div>
            <div>
              Approval date:{" "}
              {autoApproval.approvedAt
                ? new Date(autoApproval.approvedAt).toLocaleString()
                : "—"}
            </div>
            <div>
              Validation details: {autoApproval.evidence.join("; ") || "—"}
            </div>
          </dl>
          {autoApproval.validationStatus === "auto_approved" ? (
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  void reopenProductHtsAutoApproval(productId).then(() => load());
                }}
              >
                Reopen
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  void overrideProductHtsAutoApproval(productId).then(() =>
                    load(),
                  );
                }}
              >
                Override
              </Button>
            </div>
          ) : null}
          {autoApprovalHistory.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              Audit history: {autoApprovalHistory.length} event(s)
            </p>
          ) : null}
        </section>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-foreground">
            Product information
          </h2>
          <dl className="grid gap-2 text-sm">
            <div>
              <dt className="text-muted-foreground">SKU</dt>
              <dd className="font-medium">{payload.product.sku}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Description</dt>
              <dd className="font-medium">{payload.product.description}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Country of origin</dt>
              <dd>{payload.product.countryOfOrigin}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Current HTS code</dt>
              <dd>{payload.product.htsCode || "—"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Quantity</dt>
              <dd>
                {payload.product.quantity} {payload.product.unitOfMeasure}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Unit price</dt>
              <dd>
                {formatMinorAsCurrency(
                  payload.product.unitPrice,
                  payload.product.currency,
                )}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Source document</dt>
              <dd>
                {payload.product.sourceDocumentFilename ??
                  "Manually entered product"}
              </dd>
            </div>
          </dl>
        </section>

        <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">
              HTS reference information
            </h2>
            <StatusBadge
              label={htsValidationStatusLabel(payload.validation.status)}
              tone={validationTone(payload.validation.status)}
            />
          </div>
          <p className="text-sm text-muted-foreground">
            {payload.validation.message}
          </p>
          {reference ? (
            <dl className="grid gap-2 text-sm">
              <div>
                <dt className="text-muted-foreground">Selected / matched code</dt>
                <dd className="font-medium">{reference.htsCode}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Official description</dt>
                <dd>{reference.description}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Classification level</dt>
                <dd>
                  {htsClassificationLevelLabel(reference.classificationLevel)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Reference edition</dt>
                <dd>{reference.editionLabel}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Source</dt>
                <dd>{reference.source}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Effective dates</dt>
                <dd>
                  {reference.effectiveFrom ?? "—"}
                  {" → "}
                  {reference.effectiveTo ?? "not specified in import metadata"}
                </dd>
              </div>
              {reference.generalRate ? (
                <div>
                  <dt className="text-muted-foreground">General rate (reference)</dt>
                  <dd>{reference.generalRate}</dd>
                </div>
              ) : null}
            </dl>
          ) : (
            <p className="text-sm text-muted-foreground">
              No official reference row is currently associated. Search and select
              a code explicitly.
            </p>
          )}
          {payload.validation.consistencyNotes.length > 0 ? (
            <ul className="space-y-1 text-sm text-amber-800">
              {payload.validation.consistencyNotes.map((note) => (
                <li key={note}>• {note}</li>
              ))}
            </ul>
          ) : null}
        </section>
      </div>

      <section className="space-y-4 rounded-xl border border-border bg-card p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-foreground">Search HTS codes</h2>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Input
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search by code, heading, or official description keywords"
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => void handleSearch()}
            disabled={searching || !searchQuery.trim()}
          >
            <Search className="size-4" />
            {searching ? "Searching..." : "Search"}
          </Button>
        </div>
        {searchResults.length > 0 ? (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-muted/60">
                <tr>
                  <th className="px-3 py-2">HTS Code</th>
                  <th className="px-3 py-2">Official Description</th>
                  <th className="px-3 py-2">Level</th>
                  <th className="px-3 py-2">Edition</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {searchResults.map((row) => (
                  <tr key={row.id} className="border-t border-border">
                    <td className="px-3 py-2 font-medium">{row.htsCode}</td>
                    <td className="px-3 py-2">{row.description}</td>
                    <td className="px-3 py-2">
                      {htsClassificationLevelLabel(row.classificationLevel)}
                    </td>
                    <td className="px-3 py-2">{row.editionLabel}</td>
                    <td className="px-3 py-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setSelectedCode(row.htsCode)}
                      >
                        Select
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <section className="space-y-4 rounded-xl border border-border bg-card p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-foreground">Review actions</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="selected-hts">Selected HTS code</Label>
            <Input
              id="selected-hts"
              value={selectedCode}
              onChange={(event) => setSelectedCode(event.target.value)}
              placeholder="Enter or select an HTS code"
            />
            {payload.product.htsCode &&
            payload.product.htsCode !== selectedCode ? (
              <p className="text-[11px] text-amber-700">
                Original product code preserved in review history:{" "}
                {payload.product.htsCode}
              </p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hts-notes">Classification notes</Label>
            <Input
              id="hts-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Document review rationale"
            />
          </div>
        </div>
        {payload.latestReview ? (
          <p className="text-sm text-muted-foreground">
            Latest review status:{" "}
            {htsReviewStatusLabel(payload.latestReview.reviewStatus)}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => void saveReview("draft")}
          >
            Save Review Progress
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => void saveReview("flagged", { flag: true })}
          >
            Flag for Additional Review
          </Button>
          <Button
            type="button"
            disabled={saving || !selectedCode.trim()}
            onClick={() => void saveReview("confirmed")}
          >
            Confirm Selected Classification
          </Button>
        </div>
      </section>
    </div>
  );
}
