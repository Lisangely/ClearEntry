import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import {
  CBP_CROSS_SEARCH_URL,
  cbpRulingSimilarityDisplay,
  cbpRulingStatusDisplay,
  htsAssignedValidationStatusLabel,
  htsAutoApprovalStatusLabel,
  htsCandidateLabelDisplay,
  htsClassificationLevelLabel,
  HTS_TIE_RESOLUTION_EXPLANATION,
  type HtsAutoApprovalRecord,
  type HtsClassificationLevel,
  productWebMatchLevelDisplay,
  productWebResearchAutoStatusDisplay,
  verifiedMatchLabelDisplay,
  type CbpRulingSimilarityLabel,
  type CbpRulingStatus,
  type ClarificationQuestion,
  type HtsAssignedValidationResult,
  type HtsRecommendationCandidate,
  type HtsRecommendationRun,
  type ProductComplianceWarning,
  type ProductWebResearchAutoRun,
  type ProductWebResearchAvailability,
  type ProductWebResearchFact,
  type ProductWebResearchResult,
} from "@clearentry/shared";
import { LoadingIndicator } from "@/components/loading-indicator";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { useToast } from "@/components/toast-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError } from "@/services/api";
import {
  confirmHtsRecommendation,
  confirmProductWebResearch,
  getProductAssignedHtsValidation,
  getProductHtsAutoApproval,
  getProductWebResearchAutoStatus,
  getProductWebResearchAvailability,
  recordAssignedHtsValidationDecision,
  rejectProductWebResearch,
  requestHtsRecommendations,
  researchProductOnline,
  submitClarificationAnswers,
  updateClassificationProfile,
  validateProductAssignedHts,
  type HtsRecommendationMeta,
} from "@/services/hts";
import { listProductComplianceWarnings } from "@/services/product-compliance";

function toneForAutoStatus(
  status: ProductWebResearchAutoRun["status"] | undefined,
): "success" | "info" | "warning" | "danger" | "neutral" {
  switch (status) {
    case "completed":
      return "success";
    case "researching":
    case "pending":
      return "info";
    case "needs_review":
      return "warning";
    case "failed":
      return "danger";
    case "not_configured":
    case "skipped":
    default:
      return "neutral";
  }
}

function hierarchyRoleLabel(
  candidate: HtsRecommendationCandidate,
  candidates: HtsRecommendationCandidate[],
  approval: HtsAutoApprovalRecord | null,
): string {
  const level = htsClassificationLevelLabel(
    candidate.classificationLevel as HtsClassificationLevel,
  );
  const preferred = approval?.evidence
    .find((item) => item.startsWith("preferred:"))
    ?.slice("preferred:".length);
  const parent = approval?.evidence
    .find((item) => item.startsWith("parent:"))
    ?.slice("parent:".length);
  if (preferred && candidate.htsCode === preferred) {
    return `${level} · Preferred candidate`;
  }
  if (
    parent &&
    candidate.htsCode.replace(/\D/g, "") === parent.replace(/\D/g, "")
  ) {
    return `${level} · Parent category`;
  }
  void candidates;
  return level;
}

function toneForLabel(
  label: HtsRecommendationCandidate["candidateLabel"],
): "success" | "info" | "warning" | "danger" | "neutral" {
  switch (label) {
    case "strong_candidate":
      return "success";
    case "possible_candidate":
      return "info";
    case "requires_more_information":
      return "warning";
    case "potentially_inconsistent":
      return "danger";
    case "weak_unrelated":
      return "neutral";
    default:
      return "neutral";
  }
}

export function HtsRecommendationPage() {
  const { shipmentId = "", productId = "" } = useParams();
  const { pushToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [productName, setProductName] = useState("");
  const [unitWeight, setUnitWeight] = useState("");
  const [material, setMaterial] = useState("");
  const [intendedUse, setIntendedUse] = useState("");
  const [capacityRaw, setCapacityRaw] = useState("");
  const [powerRating, setPowerRating] = useState("");
  const [notes, setNotes] = useState("");
  const [run, setRun] = useState<HtsRecommendationRun | null>(null);
  const [selected, setSelected] = useState<HtsRecommendationCandidate | null>(
    null,
  );
  const [recommendationMeta, setRecommendationMeta] =
    useState<HtsRecommendationMeta | null>(null);
  const [construction, setConstruction] = useState("");
  const [articleRole, setArticleRole] = useState("unknown");
  const [savingProfile, setSavingProfile] = useState(false);
  const [productMeta, setProductMeta] = useState<{
    sku: string;
    productName?: string | null;
    description: string;
    htsCode: string | null;
    countryOfOrigin: string;
  } | null>(null);
  const [hydratedFromAttributes, setHydratedFromAttributes] = useState(false);
  const [metalWarnings, setMetalWarnings] = useState<ProductComplianceWarning[]>(
    [],
  );
  const [metalToastShown, setMetalToastShown] = useState(false);
  const [clarificationAnswers, setClarificationAnswers] = useState<
    Record<string, string>
  >({});
  const [submittingAnswers, setSubmittingAnswers] = useState(false);
  const [saveToLibrary, setSaveToLibrary] = useState(false);
  const [importToken, setImportToken] = useState("");
  const [researching, setResearching] = useState(false);
  const [confirmingResearch, setConfirmingResearch] = useState(false);
  const [rejectingResearch, setRejectingResearch] = useState(false);
  const [webResearchAvailability, setWebResearchAvailability] =
    useState<ProductWebResearchAvailability | null>(null);
  const [webResearch, setWebResearch] =
    useState<ProductWebResearchResult | null>(null);
  const [acceptedSourceUrls, setAcceptedSourceUrls] = useState<string[]>([]);
  const [selectedFactKeys, setSelectedFactKeys] = useState<string[]>([]);
  const [autoResearchRun, setAutoResearchRun] =
    useState<ProductWebResearchAutoRun | null>(null);
  const [assignedValidation, setAssignedValidation] =
    useState<HtsAssignedValidationResult | null>(null);
  const [autoApproval, setAutoApproval] = useState<HtsAutoApprovalRecord | null>(
    null,
  );
  const [assignedValidationLoading, setAssignedValidationLoading] =
    useState(false);
  const [decisionNotes, setDecisionNotes] = useState("");
  const [recordingDecision, setRecordingDecision] = useState(false);

  const runSearch = useCallback(async () => {
    setSearching(true);
    setError(null);
    try {
      const response = await requestHtsRecommendations(productId, {
        description: description.trim() || undefined,
        attributes: {
          ...(productName.trim()
            ? { productType: productName.trim() }
            : {}),
          ...(unitWeight.trim() ? { weight: unitWeight.trim() } : {}),
          ...(material.trim() ? { material: material.trim() } : {}),
          ...(intendedUse.trim() ? { intendedUse: intendedUse.trim() } : {}),
          ...(capacityRaw.trim() ? { capacityRaw: capacityRaw.trim() } : {}),
          ...(powerRating.trim() ? { powerRating: powerRating.trim() } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        },
        limit: 15,
      });
      setRun(response.data);
      setRecommendationMeta(response.meta);
      setProductMeta(response.meta.product);
      setSelected(response.data.candidates[0] ?? null);
      setClarificationAnswers({});
      if (response.meta.autoWebResearch) {
        setAutoResearchRun(response.meta.autoWebResearch);
      }
      const attrs =
        response.meta.attributes ?? response.data.inputAttributes ?? {};
      if (!hydratedFromAttributes) {
        if (!description.trim()) {
          setDescription(response.meta.product.description);
        }
        if (!productName.trim()) {
          setProductName(
            response.meta.product.productName?.trim() ||
              attrs.productType?.trim() ||
              "",
          );
        }
        if (!unitWeight.trim() && attrs.weight) {
          setUnitWeight(attrs.weight);
        }
        if (!material.trim() && attrs.material) {
          setMaterial(attrs.material);
        }
        if (!notes.trim() && attrs.notes) {
          setNotes(attrs.notes);
        }
        setHydratedFromAttributes(true);
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to generate HTS recommendations",
      );
    } finally {
      setSearching(false);
      setLoading(false);
    }
  }, [
    capacityRaw,
    description,
    hydratedFromAttributes,
    intendedUse,
    material,
    notes,
    powerRating,
    productId,
    productName,
    unitWeight,
  ]);

  useEffect(() => {
    void runSearch();
  }, [productId]); // initial load only

  useEffect(() => {
    let cancelled = false;
    setMetalToastShown(false);
    void (async () => {
      try {
        const warnings = await listProductComplianceWarnings(productId);
        if (cancelled) return;
        const activeMetal = warnings.filter(
          (warning) =>
            warning.warningType === "metal_worksheet" &&
            !warning.outdated &&
            warning.status !== "resolved" &&
            warning.status !== "not_applicable",
        );
        setMetalWarnings(activeMetal);
      } catch {
        if (!cancelled) setMetalWarnings([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [productId]);

  useEffect(() => {
    if (metalToastShown || metalWarnings.length === 0) return;
    const warning = metalWarnings[0]!;
    const materials = Array.isArray(warning.details?.detectedMaterials)
      ? (warning.details.detectedMaterials as string[]).join(", ")
      : warning.category;
    const materialLine = materials
      ? ` Suspected material: ${materials}.`
      : "";
    pushToast({
      tone: "warning",
      durationMs: 7000,
      title: "⚠ May Need Steel Worksheet",
      description: `This product contains or may contain steel, aluminum, copper, or other relevant metal components. Confirm material composition and review whether a metal-content worksheet or Section 232 documentation is applicable.${materialLine}`,
    });
    setMetalToastShown(true);
  }, [metalToastShown, metalWarnings, pushToast]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [availability, autoStatus] = await Promise.all([
          getProductWebResearchAvailability(productId),
          getProductWebResearchAutoStatus(productId),
        ]);
        if (cancelled) return;
        setWebResearchAvailability(availability.data);
        setAutoResearchRun(autoStatus.data);
      } catch {
        if (!cancelled) {
          setWebResearchAvailability({
            available: false,
            provider: "none",
            reason: "Unable to check online research availability.",
            dailyLimit: null,
            requestsUsedToday: null,
            cacheTtlHours: null,
            automaticResearchEnabled: false,
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [productId]);

  useEffect(() => {
    if (!productId) return;
    let cancelled = false;
    void getProductHtsAutoApproval(productId)
      .then((result) => {
        if (!cancelled) setAutoApproval(result.data);
      })
      .catch(() => {
        if (!cancelled) setAutoApproval(null);
      });
    return () => {
      cancelled = true;
    };
  }, [productId, run?.id]);

  useEffect(() => {
    if (!productId) return;
    let cancelled = false;
    setAssignedValidationLoading(true);
    void (async () => {
      try {
        let result = await getProductAssignedHtsValidation(productId);
        if (!result && productMeta?.htsCode?.trim()) {
          result = await validateProductAssignedHts(productId);
        }
        if (!cancelled) setAssignedValidation(result);
      } catch {
        if (!cancelled) setAssignedValidation(null);
      } finally {
        if (!cancelled) setAssignedValidationLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [productId, productMeta?.htsCode]);

  // Poll automatic research and refresh HTS suggestions when it finishes.
  useEffect(() => {
    if (
      !autoResearchRun ||
      (autoResearchRun.status !== "pending" &&
        autoResearchRun.status !== "researching")
    ) {
      return;
    }
    let cancelled = false;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const response = await getProductWebResearchAutoStatus(productId);
          if (cancelled) return;
          setAutoResearchRun(response.data);
          setWebResearchAvailability(response.meta.availability);
          if (
            response.data &&
            (response.data.status === "completed" ||
              response.data.status === "needs_review")
          ) {
            // Do not overwrite a confirmed product HTS classification — only refresh suggestions.
            if (!productMeta?.htsCode) {
              await runSearch();
            }
            pushToast({
              tone:
                response.data.status === "needs_review" ? "warning" : "success",
              title:
                response.data.status === "needs_review"
                  ? "Automatic research needs review"
                  : "Automatic research completed",
              description:
                response.data.message ||
                "Provisional findings are available. Confirm before treating them as verified.",
            });
          }
        } catch {
          // Ignore transient poll errors.
        }
      })();
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    autoResearchRun?.id,
    autoResearchRun?.status,
    productId,
    productMeta?.htsCode,
    pushToast,
    runSearch,
  ]);

  async function handleResearchOnline() {
    setResearching(true);
    try {
      const response = await researchProductOnline(productId, {
        productName: productName.trim() || null,
        description: description.trim() || null,
        sku: productMeta?.sku ?? null,
        forceRefresh: true,
      });
      setWebResearch(response.data);
      setWebResearchAvailability(response.meta.availability);
      const preferredUrls = response.data.sources
        .filter(
          (source) =>
            source.matchLevel === "exact_product_match" ||
            source.matchLevel === "likely_same_product",
        )
        .map((source) => source.url);
      setAcceptedSourceUrls(preferredUrls);
      setSelectedFactKeys(
        response.data.interpretation.facts
          .filter((fact) => fact.confidence !== "uncertain")
          .map((fact) => fact.key),
      );
      if (response.data.status === "unavailable") {
        pushToast({
          tone: "warning",
          title: "Online research unavailable",
          description:
            response.data.message ||
            response.meta.availability.reason ||
            "Continue with local HTS matching.",
        });
      } else {
        pushToast({
          tone: "success",
          title: response.data.cached
            ? "Cached research loaded"
            : "Product research complete",
          description:
            "Review sources and confirm findings before re-running matches. Nothing was auto-approved.",
        });
      }
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Research failed",
        description:
          err instanceof ApiError
            ? err.message
            : "Unable to research product online",
      });
    } finally {
      setResearching(false);
    }
  }

  function toggleSourceUrl(url: string) {
    setAcceptedSourceUrls((current) =>
      current.includes(url)
        ? current.filter((item) => item !== url)
        : [...current, url],
    );
  }

  function toggleFactKey(key: string) {
    setSelectedFactKeys((current) =>
      current.includes(key)
        ? current.filter((item) => item !== key)
        : [...current, key],
    );
  }

  async function handleConfirmResearch() {
    if (!webResearch) return;
    setConfirmingResearch(true);
    try {
      const facts: ProductWebResearchFact[] =
        webResearch.interpretation.facts.filter((fact) =>
          selectedFactKeys.includes(fact.key),
        );
      const response = await confirmProductWebResearch(productId, {
        researchId: webResearch.researchId,
        acceptedSourceUrls,
        confirmedFacts: facts.map((fact) => ({
          key: fact.key,
          value: fact.value,
          confidence: fact.confidence,
        })),
        applyToClassificationProfile: true,
        rerunRecommendations: true,
        limit: 15,
      });
      if (response.data.recommendation) {
        setRun(response.data.recommendation);
        setSelected(response.data.recommendation.candidates[0] ?? null);
      }
      if (response.meta) {
        setRecommendationMeta(response.meta);
        setProductMeta(response.meta.product);
        const attrs = response.meta.attributes;
        if (attrs?.material) setMaterial(attrs.material);
        if (attrs?.intendedUse) setIntendedUse(attrs.intendedUse);
        if (attrs?.notes) setNotes(attrs.notes);
        if (attrs?.productType && !productName.trim()) {
          setProductName(attrs.productType);
        }
      }
      setWebResearch((current) =>
        current
          ? {
              ...current,
              enrichedProfile: response.data.profile,
            }
          : current,
      );
      pushToast({
        tone: "success",
        title: "Enriched profile saved",
        description:
          "Confirmed research facts were saved separately from the invoice description and used to refresh HTS candidates.",
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Unable to confirm research",
        description:
          err instanceof ApiError
            ? err.message
            : "Confirm enriched profile failed",
      });
    } finally {
      setConfirmingResearch(false);
    }
  }

  async function handleRejectResearch() {
    if (!webResearch) return;
    setRejectingResearch(true);
    try {
      await rejectProductWebResearch(productId, {
        researchId: webResearch.researchId,
        reason: "User rejected web research findings",
      });
      setWebResearch(null);
      setAcceptedSourceUrls([]);
      setSelectedFactKeys([]);
      pushToast({
        tone: "success",
        title: "Research rejected",
        description:
          "Findings were discarded. Original product description and local matching were preserved.",
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Unable to reject research",
        description:
          err instanceof ApiError ? err.message : "Reject research failed",
      });
    } finally {
      setRejectingResearch(false);
    }
  }

  async function handleSaveProfile() {
    setSavingProfile(true);
    try {
      await updateClassificationProfile(productId, {
        productType: productName.trim() || null,
        primaryFunction: intendedUse.trim() || null,
        intendedUse: intendedUse.trim() || null,
        material: material.trim() || null,
        construction: construction.trim() || null,
        capacity: capacityRaw.trim() || null,
        weight: unitWeight.trim() || null,
        technicalSpecs: description.trim() || null,
        powerRating: powerRating.trim() || null,
        notes: notes.trim() || null,
        articleRole,
        verifiedAttributeKeys: [
          material.trim() ? "material" : null,
          intendedUse.trim() ? "intendedUse" : null,
          construction.trim() ? "construction" : null,
        ].filter(Boolean),
        mergeWithAttributes: true,
      });
      pushToast({
        tone: "success",
        title: "Classification details saved",
        description: "Confirmed characteristics were preserved for research.",
      });
      await runSearch();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Save failed",
        description:
          err instanceof ApiError
            ? err.message
            : "Unable to save classification profile",
      });
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleSubmitClarification() {
    const pending =
      recommendationMeta?.clarificationQuestions?.filter(
        (q) => q.status === "pending",
      ) ?? [];
    const answers = pending
      .map((q) => ({
        questionId: q.id,
        answerValue: (clarificationAnswers[q.id] ?? "").trim(),
      }))
      .filter((item) => item.answerValue.length > 0);
    if (!answers.length) {
      pushToast({
        tone: "error",
        title: "No answers provided",
        description: "Answer at least one clarification question first.",
      });
      return;
    }
    setSubmittingAnswers(true);
    try {
      const response = await submitClarificationAnswers(productId, {
        answers,
        rerunRecommendations: true,
        description: description.trim() || undefined,
        limit: 15,
      });
      if (response.data.recommendation) {
        setRun(response.data.recommendation);
      }
      if (response.meta) {
        setRecommendationMeta(response.meta);
        setProductMeta(response.meta.product);
      }
      if (response.meta?.attributes) {
        const attrs = response.meta.attributes;
        if (attrs.material) setMaterial(attrs.material);
        if (attrs.intendedUse) setIntendedUse(attrs.intendedUse);
        if (attrs.capacityRaw) setCapacityRaw(attrs.capacityRaw);
        if (attrs.powerRating) setPowerRating(attrs.powerRating);
        if (attrs.notes) setNotes(attrs.notes);
      }
      setSelected(response.data.recommendation?.candidates[0] ?? selected);
      setClarificationAnswers({});
      pushToast({
        tone: "success",
        title: "Answers applied",
        description:
          "Product attributes updated and HTS candidates were re-ranked.",
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Unable to submit answers",
        description:
          err instanceof ApiError ? err.message : "Clarification submit failed",
      });
    } finally {
      setSubmittingAnswers(false);
    }
  }

  async function handleConfirm(applyToProduct: boolean) {
    if (!run || !selected) return;
    setConfirming(true);
    try {
      await confirmHtsRecommendation(productId, {
        recommendationRunId: run.id,
        candidateId: selected.id,
        selectedHtsCode: selected.htsCode,
        reviewNotes: notes.trim() || null,
        applyToProduct,
        saveToVerifiedLibrary: applyToProduct && saveToLibrary,
        importToken:
          applyToProduct && saveToLibrary
            ? importToken.trim() || undefined
            : undefined,
      });
      pushToast({
        tone: "success",
        title: applyToProduct
          ? "Classification confirmed"
          : "Candidate saved for review",
        description: applyToProduct
          ? `${selected.htsCode} applied to the product.${
              saveToLibrary
                ? " Saved to verified classification library."
                : " Duty estimates may need recalculation."
            }`
          : "A draft HTS review was created. Approval is still required.",
      });
      await runSearch();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Confirmation failed",
        description:
          err instanceof ApiError ? err.message : "Unable to confirm candidate",
      });
    } finally {
      setConfirming(false);
    }
  }

  const pendingClarifications: ClarificationQuestion[] =
    recommendationMeta?.clarificationQuestions?.filter(
      (q) => q.status === "pending",
    ) ?? [];

  if (loading && !run) {
    return <LoadingIndicator label="Searching official HTS reference..." />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Find HTS Matches"
        description="Local retrieval against the imported USITC HTS edition. Search Relevance Score is not legal classification confidence."
        actions={
          <Link
            to={`/shipments/${shipmentId}`}
            className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-sm"
          >
            Back to shipment
          </Link>
        }
      />

      {error ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      ) : null}

      {assignedValidationLoading ? (
        <p className="text-sm text-muted-foreground">
          Checking existing HTS code validation...
        </p>
      ) : null}

      {assignedValidation ? (
        <section className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h2 className="text-sm font-semibold">
              Existing HTS Code Validation
            </h2>
            <StatusBadge
              tone={
                assignedValidation.status === "appears_appropriate"
                  ? "success"
                  : assignedValidation.status === "plausible_review_required"
                    ? "info"
                    : assignedValidation.status === "potential_mismatch" ||
                        assignedValidation.status === "invalid_not_found" ||
                        assignedValidation.status === "outdated_code"
                      ? "danger"
                      : "warning"
              }
            >
              {htsAssignedValidationStatusLabel(assignedValidation.status)}
            </StatusBadge>
          </div>
          {assignedValidation.status === "appears_appropriate" ? (
            <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
              Advisory only: the document/submitted HTS matches the top credible
              candidate and passed compatibility checks. This is not a legal
              certification. Nothing was auto-approved.
            </p>
          ) : null}
          {assignedValidation.status === "potential_mismatch" ||
          assignedValidation.status === "invalid_not_found" ||
          assignedValidation.status === "outdated_code" ? (
            <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
              The submitted HTS code may not be appropriate for this product.
            </p>
          ) : null}
          {assignedValidation.htsEditionLabel ? (
            <p className="text-xs text-muted-foreground">
              USITC edition: {assignedValidation.htsEditionLabel}
            </p>
          ) : null}
          <div className="grid gap-3 text-sm md:grid-cols-2">
            <div>
              <p className="text-xs text-muted-foreground">Submitted Code</p>
              <p className="font-medium">{assignedValidation.submittedHtsCode}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Official Description</p>
              <p>{assignedValidation.officialDescription ?? "—"}</p>
            </div>
            <div className="md:col-span-2">
              <p className="text-xs text-muted-foreground">Explanation</p>
              <p>{assignedValidation.explanation}</p>
            </div>
            {assignedValidation.conflictingCharacteristics.length > 0 ? (
              <div className="md:col-span-2">
                <p className="text-xs text-muted-foreground">Potential Issues</p>
                <ul className="list-disc pl-5">
                  {assignedValidation.conflictingCharacteristics.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {assignedValidation.supportingEvidence.length > 0 ? (
              <div className="md:col-span-2">
                <p className="text-xs text-muted-foreground">Supporting Evidence</p>
                <ul className="list-disc pl-5">
                  {assignedValidation.supportingEvidence.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {assignedValidation.missingInformation.length > 0 ? (
              <div className="md:col-span-2">
                <p className="text-xs text-muted-foreground">Missing Information</p>
                <ul className="list-disc pl-5">
                  {assignedValidation.missingInformation.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>

          {assignedValidation.alternatives.length > 0 ? (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">
                Suggested Alternative HTS Codes
              </h3>
              <div className="overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs text-muted-foreground">
                      <th className="px-2 py-1">Submitted HTS</th>
                      <th className="px-2 py-1">Suggested Alternative</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assignedValidation.alternatives.map((alt) => (
                      <tr key={alt.normalizedCode} className="border-b border-border/60 align-top">
                        <td className="px-2 py-2">
                          <p className="font-medium">
                            {assignedValidation.submittedHtsCode}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {assignedValidation.officialDescription ?? "—"}
                          </p>
                          {assignedValidation.conflictingCharacteristics[0] ? (
                            <p className="mt-1 text-xs text-red-700">
                              {assignedValidation.conflictingCharacteristics[0]}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-2 py-2">
                          <p className="font-medium">{alt.htsCode}</p>
                          <p className="text-xs text-muted-foreground">
                            {alt.description}
                          </p>
                          <p className="mt-1 text-xs">{alt.whyMoreAppropriate}</p>
                          {alt.supportingCharacteristics.length > 0 ? (
                            <p className="mt-1 text-xs text-muted-foreground">
                              Supports: {alt.supportingCharacteristics.join("; ")}
                            </p>
                          ) : null}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="mt-2"
                            disabled={recordingDecision}
                            onClick={() => {
                              void (async () => {
                                setRecordingDecision(true);
                                try {
                                  const updated =
                                    await recordAssignedHtsValidationDecision(
                                      productId,
                                      {
                                        decision: "select_alternative",
                                        selectedAlternativeCode: alt.htsCode,
                                        decisionNotes:
                                          decisionNotes.trim() || null,
                                        applySelectedCodeToProduct: true,
                                      },
                                    );
                                  setAssignedValidation(updated);
                                  setProductMeta((prev) =>
                                    prev
                                      ? { ...prev, htsCode: alt.htsCode }
                                      : prev,
                                  );
                                  pushToast({
                                    tone: "success",
                                    title: "Alternative HTS applied",
                                    description: `${alt.htsCode} was applied after explicit confirmation. Original document HTS was preserved separately.`,
                                  });
                                } catch (err) {
                                  pushToast({
                                    tone: "error",
                                    title: "Unable to apply alternative",
                                    description:
                                      err instanceof ApiError
                                        ? err.message
                                        : "Decision was not saved",
                                  });
                                } finally {
                                  setRecordingDecision(false);
                                }
                              })();
                            }}
                          >
                            Select alternative (confirm)
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="flex-1 space-y-1 text-sm">
              <Label>Review notes</Label>
              <Input
                value={decisionNotes}
                onChange={(event) => setDecisionNotes(event.target.value)}
                placeholder="Optional reviewer notes / supporting evidence"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={recordingDecision}
                onClick={() => {
                  void (async () => {
                    setRecordingDecision(true);
                    try {
                      const updated = await recordAssignedHtsValidationDecision(
                        productId,
                        {
                          decision: "keep_existing",
                          decisionNotes: decisionNotes.trim() || null,
                          applySelectedCodeToProduct: false,
                        },
                      );
                      setAssignedValidation(updated);
                      pushToast({
                        tone: "success",
                        title: "Existing HTS kept",
                        description:
                          "The current product HTS code was retained after reviewer confirmation.",
                      });
                    } catch (err) {
                      pushToast({
                        tone: "error",
                        title: "Unable to record decision",
                        description:
                          err instanceof ApiError
                            ? err.message
                            : "Decision was not saved",
                      });
                    } finally {
                      setRecordingDecision(false);
                    }
                  })();
                }}
              >
                Keep existing
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={recordingDecision}
                onClick={() => {
                  void (async () => {
                    setRecordingDecision(true);
                    try {
                      const updated = await recordAssignedHtsValidationDecision(
                        productId,
                        {
                          decision: "manual_review",
                          decisionNotes: decisionNotes.trim() || null,
                        },
                      );
                      setAssignedValidation(updated);
                      pushToast({
                        tone: "info",
                        title: "Marked for manual review",
                        description:
                          "Classification flagged for manual review. Product HTS was not changed.",
                      });
                    } catch (err) {
                      pushToast({
                        tone: "error",
                        title: "Unable to record decision",
                        description:
                          err instanceof ApiError
                            ? err.message
                            : "Decision was not saved",
                      });
                    } finally {
                      setRecordingDecision(false);
                    }
                  })();
                }}
              >
                Mark manual review
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={recordingDecision}
                onClick={() => {
                  void (async () => {
                    setRecordingDecision(true);
                    try {
                      const updated = await recordAssignedHtsValidationDecision(
                        productId,
                        {
                          decision: "request_more_information",
                          decisionNotes: decisionNotes.trim() || null,
                        },
                      );
                      setAssignedValidation(updated);
                      pushToast({
                        tone: "info",
                        title: "More information requested",
                        description:
                          "Use the clarification questions below to gather missing product facts.",
                      });
                    } catch (err) {
                      pushToast({
                        tone: "error",
                        title: "Unable to record decision",
                        description:
                          err instanceof ApiError
                            ? err.message
                            : "Decision was not saved",
                      });
                    } finally {
                      setRecordingDecision(false);
                    }
                  })();
                }}
              >
                Request more information
              </Button>
            </div>
          </div>
        </section>
      ) : null}

      {metalWarnings.length > 0 ? (
        <section className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <h2 className="text-sm font-semibold">Compliance Warnings</h2>
          {metalWarnings.map((warning) => {
            const materials = Array.isArray(warning.details?.detectedMaterials)
              ? (warning.details.detectedMaterials as string[]).join(", ")
              : warning.category;
            return (
              <div key={warning.id} className="space-y-1 text-sm">
                <p className="font-medium">⚠ {warning.title}</p>
                <p>{warning.explanation}</p>
                <p className="text-xs opacity-90">
                  Evidence: {warning.evidenceType}
                  {materials ? ` · Material: ${materials}` : ""}
                  {warning.metalStatus ? ` · Status: ${warning.metalStatus}` : ""}
                </p>
                {warning.missingInformation.length > 0 ? (
                  <p className="text-xs opacity-90">
                    Missing: {warning.missingInformation.join("; ")}
                  </p>
                ) : null}
              </div>
            );
          })}
        </section>
      ) : null}

      <section className="grid gap-4 rounded-xl border border-border bg-card p-4 md:grid-cols-2">
        <div>
          <p className="text-xs uppercase tracking-wide text-muted-foreground">
            Product
          </p>
          <p className="font-medium text-foreground">
            {productMeta?.sku ?? "—"}
          </p>
          {productMeta?.productName || productName ? (
            <p className="text-sm font-medium text-foreground">
              {productMeta?.productName || productName}
            </p>
          ) : null}
          <p className="text-sm text-muted-foreground">
            {productMeta?.description ?? description}
          </p>
        </div>
        <div className="grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <p className="text-xs text-muted-foreground">Country of Origin</p>
            <p>{productMeta?.countryOfOrigin ?? "—"}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Current HTS</p>
            <p>{productMeta?.htsCode ?? "—"}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">HTS Edition</p>
            <p>{run?.htsEditionLabel ?? "—"}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Algorithm</p>
            <p>{run?.algorithmVersion ?? "—"}</p>
          </div>
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-border bg-card p-4">
        <h2 className="text-sm font-semibold">Search controls</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="space-y-1 text-sm md:col-span-2">
            <Label>Product description / commodity specification</Label>
            <Input
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          <label className="space-y-1 text-sm">
            <Label>Product Name</Label>
            <Input
              value={productName}
              onChange={(event) => setProductName(event.target.value)}
              placeholder="Short commercial name (e.g. Astronaut Starter Kit)"
            />
          </label>
          <label className="space-y-1 text-sm">
            <Label>Unit weight</Label>
            <Input
              value={unitWeight}
              onChange={(event) => setUnitWeight(event.target.value)}
              placeholder="e.g. 2.4oz"
            />
          </label>
          <label className="space-y-1 text-sm">
            <Label>Material</Label>
            <Input
              value={material}
              onChange={(event) => setMaterial(event.target.value)}
              placeholder="e.g. stainless steel"
            />
          </label>
          <label className="space-y-1 text-sm">
            <Label>Intended use / function</Label>
            <Input
              value={intendedUse}
              onChange={(event) => setIntendedUse(event.target.value)}
            />
          </label>
          <label className="space-y-1 text-sm">
            <Label>Capacity</Label>
            <Input
              value={capacityRaw}
              onChange={(event) => setCapacityRaw(event.target.value)}
              placeholder="e.g. 750 ml"
            />
          </label>
          <label className="space-y-1 text-sm">
            <Label>Power rating</Label>
            <Input
              value={powerRating}
              onChange={(event) => setPowerRating(event.target.value)}
              placeholder="e.g. 1.5 kW"
            />
          </label>
          <label className="space-y-1 text-sm">
            <Label>Construction</Label>
            <Input
              value={construction}
              onChange={(event) => setConstruction(event.target.value)}
              placeholder="e.g. fitted cover, zipper case"
            />
          </label>
          <label className="space-y-1 text-sm">
            <Label>Complete product / part / accessory</Label>
            <select
              className="flex h-8 w-full rounded-lg border border-border bg-background px-3 text-sm"
              value={articleRole}
              onChange={(event) => setArticleRole(event.target.value)}
            >
              <option value="unknown">Unknown</option>
              <option value="complete_article">Complete article</option>
              <option value="part">Part</option>
              <option value="accessory">Accessory</option>
            </select>
          </label>
          <label className="space-y-1 text-sm md:col-span-2">
            <Label>Classification notes</Label>
            <Input
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => void handleSaveProfile()}
            disabled={savingProfile}
          >
            {savingProfile ? "Saving..." : "Save Classification Details"}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => void handleResearchOnline()}
            disabled={
              researching ||
              autoResearchRun?.status === "pending" ||
              autoResearchRun?.status === "researching"
            }
            title={
              webResearchAvailability && !webResearchAvailability.available
                ? webResearchAvailability.reason ??
                  "Online research unavailable"
                : "Manual retry / refresh for online product research"
            }
          >
            {researching
              ? "Researching..."
              : autoResearchRun?.status === "researching" ||
                  autoResearchRun?.status === "pending"
                ? "Auto Research Running..."
                : "Research Product Online"}
          </Button>
          <Button
            type="button"
            onClick={() => void runSearch()}
            disabled={searching}
          >
            {searching ? "Searching..." : "Refresh Recommendations"}
          </Button>
          <a
            href={CBP_CROSS_SEARCH_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-sm"
          >
            Open CBP CROSS Rulings
          </a>
          <Link
            to="/hts"
            className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-sm"
          >
            Open HTS Reference
          </Link>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>
            Automatic Product Research:{" "}
            {webResearchAvailability?.automaticResearchEnabled === false
              ? "Disabled"
              : "Enabled"}
          </span>
          {autoResearchRun ? (
            <StatusBadge
              label={productWebResearchAutoStatusDisplay(autoResearchRun.status)}
              tone={toneForAutoStatus(autoResearchRun.status)}
            />
          ) : null}
        </div>
        {autoResearchRun?.message ? (
          <p className="text-xs text-muted-foreground">{autoResearchRun.message}</p>
        ) : null}
        {webResearchAvailability && !webResearchAvailability.available ? (
          <p className="text-xs text-muted-foreground">
            Online research unavailable:{" "}
            {webResearchAvailability.reason ??
              "Provider is not configured. Local HTS matching still works."}
          </p>
        ) : null}
      </section>

      {webResearch ? (
        <section className="space-y-3 rounded-xl border border-border bg-card p-4 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">Product Research</h2>
              <p className="text-xs text-muted-foreground">
                Optional enrichment from public web search. Confirm or reject
                findings before they affect HTS matching. Original invoice text
                is never overwritten. Internet results never auto-approve HTS
                codes.
              </p>
            </div>
            <StatusBadge
              label={`${webResearch.cached ? "Cached · " : ""}${webResearch.status}`}
              tone={
                webResearch.status === "completed"
                  ? "info"
                  : webResearch.status === "unavailable"
                    ? "warning"
                    : "danger"
              }
            />
          </div>

          <p className="text-xs text-muted-foreground">
            Query: {webResearch.queryText || "—"}
          </p>
          {webResearch.message ? (
            <p className="text-xs text-muted-foreground">{webResearch.message}</p>
          ) : null}

          {webResearch.sources.length > 0 ? (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Sources
              </h3>
              <ul className="space-y-2">
                {webResearch.sources.map((source) => (
                  <li
                    key={source.url}
                    className="rounded-lg border border-border px-3 py-2"
                  >
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={acceptedSourceUrls.includes(source.url)}
                        onChange={() => toggleSourceUrl(source.url)}
                      />
                      <span className="min-w-0 flex-1">
                        <a
                          href={source.url}
                          target="_blank"
                          rel="noreferrer"
                          className="font-medium text-foreground underline-offset-2 hover:underline"
                        >
                          {source.title}
                        </a>
                        <span className="ml-2 text-xs text-muted-foreground">
                          {productWebMatchLevelDisplay(source.matchLevel)}
                        </span>
                        <p className="text-xs text-muted-foreground">
                          {source.matchExplanation}
                        </p>
                        <p className="mt-1 text-xs">{source.snippet}</p>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <p className="text-xs text-muted-foreground">Product type</p>
              <p>{webResearch.interpretation.productType ?? "—"}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Primary function</p>
              <p>{webResearch.interpretation.primaryFunction ?? "—"}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Intended use</p>
              <p>{webResearch.interpretation.intendedUse ?? "—"}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Material</p>
              <p>{webResearch.interpretation.material ?? "—"}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Components</p>
              <p>{webResearch.interpretation.components ?? "—"}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">
                Technical characteristics
              </p>
              <p>
                {webResearch.interpretation.technicalCharacteristics ?? "—"}
              </p>
            </div>
          </div>

          {webResearch.interpretation.facts.length > 0 ? (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Attributed facts
              </h3>
              <ul className="space-y-2">
                {webResearch.interpretation.facts.map((fact) => (
                  <li key={`${fact.key}:${fact.value}`}>
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={selectedFactKeys.includes(fact.key)}
                        onChange={() => toggleFactKey(fact.key)}
                      />
                      <span>
                        <span className="font-medium">{fact.label}:</span>{" "}
                        {fact.value}
                        <span className="ml-2 text-xs text-muted-foreground">
                          ({fact.confidence.replaceAll("_", " ")})
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {webResearch.interpretation.caveats.length > 0 ? (
            <div>
              <p className="text-xs text-muted-foreground">Caveats</p>
              <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                {webResearch.interpretation.caveats.map((caveat) => (
                  <li key={caveat}>{caveat}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {webResearch.status === "completed" ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                onClick={() => void handleConfirmResearch()}
                disabled={confirmingResearch || selectedFactKeys.length === 0}
              >
                {confirmingResearch
                  ? "Saving..."
                  : "Confirm & Save Enriched Profile"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleRejectResearch()}
                disabled={rejectingResearch}
              >
                {rejectingResearch ? "Rejecting..." : "Reject Findings"}
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}

      {recommendationMeta?.enrichedProductProfile ? (
        <section className="rounded-xl border border-border bg-card p-4 text-sm">
          <h2 className="text-sm font-semibold">Enriched Product Profile</h2>
          <p className="text-xs text-muted-foreground">
            {recommendationMeta.webResearchNote}
          </p>
          <div className="mt-2 grid gap-2 md:grid-cols-2">
            <div>
              <p className="text-xs text-muted-foreground">Confirmed type</p>
              <p>
                {recommendationMeta.enrichedProductProfile.productType ?? "—"}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Confirmed use</p>
              <p>
                {recommendationMeta.enrichedProductProfile.intendedUse ?? "—"}
              </p>
            </div>
          </div>
        </section>
      ) : null}

      {run?.productUnderstanding ? (
        <section className="space-y-2 rounded-xl border border-border bg-card p-4 text-sm">
          <h2 className="text-sm font-semibold">Product Interpretation</h2>
          <p className="text-xs text-muted-foreground">
            Internal research aid only — not a legal classification. Distinguishes
            the imported article from any object it serves.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <p className="text-xs text-muted-foreground">Identified product type</p>
              <p>{run.productUnderstanding.mainProductType}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Primary function</p>
              <p>{run.productUnderstanding.primaryFunction}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Target object (if any)</p>
              <p>{run.productUnderstanding.targetObject ?? "—"}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Material</p>
              <p>
                {run.productUnderstanding.explicitMaterial ??
                  (run.productUnderstanding.inferredMaterialPossibilities.length
                    ? `Unknown (possible: ${run.productUnderstanding.inferredMaterialPossibilities.join(", ")})`
                    : "Unknown")}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Intended use</p>
              <p>{run.productUnderstanding.intendedUse ?? "—"}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Research categories</p>
              <p>
                {run.productUnderstanding.categories.join(", ") || "—"}
              </p>
            </div>
            <div className="md:col-span-2">
              <p className="text-xs text-muted-foreground">Missing information</p>
              <p>
                {run.productUnderstanding.missingCriticalInformation.join("; ") ||
                  "—"}
              </p>
            </div>
            <div className="md:col-span-2">
              <p className="text-xs text-muted-foreground">Ambiguous terms</p>
              <p>
                {run.productUnderstanding.ambiguities.join("; ") ||
                  (run.productUnderstanding.commercialModifiers?.length
                    ? `Commercial modifiers: ${run.productUnderstanding.commercialModifiers.join(", ")}`
                    : "—")}
              </p>
            </div>
            {run.productUnderstanding.isKitOrSet ? (
              <div className="md:col-span-2 text-xs text-muted-foreground">
                Interpreted as a kit/set whose contents are unknown. Shared words
                like &quot;starter&quot; or &quot;kit&quot; are not treated as
                engine-starter or medical-kit evidence.
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {recommendationMeta?.crossAutomation ? (
        <section className="rounded-xl border border-border bg-card p-4 text-sm">
          <h2 className="text-sm font-semibold">CBP CROSS Research Mode</h2>
          <p className="mt-1 text-muted-foreground">
            {recommendationMeta.crossAutomation.note}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            Automated retrieval enabled:{" "}
            {recommendationMeta.crossAutomation.automatedRetrievalEnabled
              ? "yes"
              : "no"}{" "}
            · Mode: {recommendationMeta.crossAutomation.mode}
          </p>
        </section>
      ) : null}

      {(recommendationMeta?.rulingMatches?.length ?? 0) > 0 ? (
        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold">Supporting CBP Rulings</h2>
            <p className="text-xs text-muted-foreground">
              Factual comparison only — similar rulings are not automatically
              controlling for this product.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Ruling</th>
                  <th className="px-3 py-2">Description</th>
                  <th className="px-3 py-2">HTS</th>
                  <th className="px-3 py-2">Similarity</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Source</th>
                </tr>
              </thead>
              <tbody>
                {recommendationMeta?.rulingMatches?.map((ruling) => (
                  <tr key={ruling.rulingNumber} className="border-t border-border">
                    <td className="px-3 py-2 font-medium">
                      {ruling.rulingNumber}
                    </td>
                    <td className="max-w-md px-3 py-2 text-muted-foreground">
                      {ruling.productDescription}
                      <p className="mt-1 text-xs">
                        {ruling.relevanceExplanation.slice(0, 180)}
                        {ruling.relevanceExplanation.length > 180 ? "…" : ""}
                      </p>
                    </td>
                    <td className="px-3 py-2">{ruling.htsCode ?? "—"}</td>
                    <td className="px-3 py-2">
                      {cbpRulingSimilarityDisplay(
                        ruling.similarityLabel as CbpRulingSimilarityLabel,
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {cbpRulingStatusDisplay(
                        ruling.status as CbpRulingStatus,
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {ruling.officialUrl ? (
                        <a
                          href={ruling.officialUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sm underline"
                        >
                          Open
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section className="rounded-xl border border-dashed border-border bg-card p-4 text-sm text-muted-foreground">
          No comparable verified CBP ruling found in the available research
          records. Research on CROSS and import verified rulings manually.
        </section>
      )}

      {(recommendationMeta?.griConsiderations?.length ?? 0) > 0 ? (
        <section className="space-y-2 rounded-xl border border-border bg-card p-4 text-sm">
          <h2 className="text-sm font-semibold">Legal Research (GRI Framework)</h2>
          <p className="text-xs text-muted-foreground">
            {recommendationMeta?.legalNotesMessage ??
              "Official legal notes not available locally."}{" "}
            Manual Classification Review Required for legal conclusions.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            {recommendationMeta?.griConsiderations?.map((item) => (
              <li key={item.rule}>
                <span className="font-medium">
                  {item.rule}: {item.title}
                </span>
                <span className="text-muted-foreground">
                  {" "}
                  — {item.reviewExplanation}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {(recommendationMeta?.verifiedMatches?.length ?? 0) > 0 ? (
        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold">
              Verified Classification Matches
            </h2>
            <p className="text-xs text-muted-foreground">
              Internal precedent only — not a binding CBP ruling. Differences
              must be reviewed before reuse.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Match</th>
                  <th className="px-3 py-2">Product</th>
                  <th className="px-3 py-2">HTS</th>
                  <th className="px-3 py-2">Material / Function</th>
                  <th className="px-3 py-2">Differences</th>
                </tr>
              </thead>
              <tbody>
                {recommendationMeta?.verifiedMatches?.map((match) => (
                  <tr key={match.record.id} className="border-t border-border">
                    <td className="px-3 py-2">
                      {verifiedMatchLabelDisplay(match.label)}
                      <p className="text-xs text-muted-foreground">
                        Score {match.score}
                      </p>
                    </td>
                    <td className="max-w-xs px-3 py-2">
                      {match.record.originalDescription}
                      <p className="text-xs text-muted-foreground">
                        {[match.record.manufacturer, match.record.sku]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </p>
                    </td>
                    <td className="px-3 py-2 font-medium">
                      {match.record.confirmedHtsCode}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {match.record.material ?? "—"} /{" "}
                      {match.record.primaryFunction ?? "—"}
                    </td>
                    <td className="max-w-sm px-3 py-2 text-xs text-muted-foreground">
                      {match.differences.join("; ") ||
                        match.similarities.slice(0, 2).join("; ") ||
                        "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
            <Link to="/verified-classifications" className="underline">
              Open Verified Classifications library
            </Link>
          </div>
        </section>
      ) : null}

      {pendingClarifications.length ? (
        <section className="space-y-3 rounded-xl border border-amber-300/70 bg-amber-50 p-4 text-sm text-amber-950">
          <div>
            <h2 className="font-semibold">Refine Classification</h2>
            <p className="text-xs text-amber-900/80">
              Answer only the questions that distinguish remaining HTS
              candidates. Answers update product attributes and re-rank
              recommendations. Original invoice description is preserved.
            </p>
          </div>
          <div className="space-y-3">
            {pendingClarifications.map((question) => (
              <div
                key={question.id}
                className="rounded-lg border border-amber-200/80 bg-white/70 p-3"
              >
                <p className="font-medium">{question.question}</p>
                <p className="mt-1 text-xs text-amber-900/70">
                  {question.explanation}
                  {question.relatedCandidateCodes.length
                    ? ` · Related: ${question.relatedCandidateCodes.join(", ")}`
                    : ""}
                </p>
                {question.answerOptions.length ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {question.answerOptions.map((option) => (
                      <button
                        key={option}
                        type="button"
                        className={`rounded-md border px-2 py-1 text-xs ${
                          clarificationAnswers[question.id] === option
                            ? "border-amber-700 bg-amber-100"
                            : "border-amber-200 bg-white"
                        }`}
                        onClick={() =>
                          setClarificationAnswers((prev) => ({
                            ...prev,
                            [question.id]: option,
                          }))
                        }
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                ) : null}
                {question.allowFreeText ? (
                  <Input
                    className="mt-2 bg-white"
                    value={clarificationAnswers[question.id] ?? ""}
                    onChange={(event) =>
                      setClarificationAnswers((prev) => ({
                        ...prev,
                        [question.id]: event.target.value,
                      }))
                    }
                    placeholder="Free-text answer (optional if option selected)"
                  />
                ) : null}
              </div>
            ))}
          </div>
          <Button
            type="button"
            onClick={() => void handleSubmitClarification()}
            disabled={submittingAnswers}
          >
            {submittingAnswers
              ? "Updating..."
              : "Apply Answers & Re-rank"}
          </Button>
        </section>
      ) : run?.questions.length ? (
        <section className="space-y-2 rounded-xl border border-amber-300/70 bg-amber-50 p-4 text-sm text-amber-950">
          <h2 className="font-semibold">Additional Questions</h2>
          <ul className="list-disc space-y-1 pl-5">
            {run.questions.map((question) => (
              <li key={question.id}>
                <span className="font-medium">{question.question}</span>
                <span className="text-amber-900/80"> — {question.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {(recommendationMeta?.hybridSearch?.topHits.length ?? 0) > 0 ? (
        <section className="rounded-xl border border-border bg-card p-4 text-sm">
          <h2 className="text-sm font-semibold">Hybrid Semantic Retrieval</h2>
          <p className="text-xs text-muted-foreground">
            Local FTS5 + synonym map signals (not legal certainty). Method:{" "}
            {recommendationMeta?.hybridSearch?.method}
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
            {recommendationMeta?.hybridSearch?.topHits.map((hit) => (
              <li key={`${hit.code}-${hit.hybridScore}`}>
                <span className="font-medium text-foreground">{hit.code}</span>{" "}
                — {hit.description.slice(0, 100)}
                {hit.description.length > 100 ? "…" : ""} (hybrid{" "}
                {hit.hybridScore.toFixed(2)})
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {autoApproval ? (
        <section className="space-y-2 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">HTS hierarchy and approval</h2>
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
            <div>
              Preferred candidate:{" "}
              {autoApproval.evidence
                .find((item) => item.startsWith("preferred:"))
                ?.slice("preferred:".length) ??
                autoApproval.recommendedHtsCode ??
                "—"}
            </div>
            <div>
              Parent category:{" "}
              {autoApproval.evidence
                .find((item) => item.startsWith("parent:"))
                ?.slice("parent:".length) ?? "—"}
            </div>
            <div>
              Hierarchy relationship:{" "}
              {autoApproval.evidence.find((item) => item.startsWith("hierarchy:")) ??
                "—"}
            </div>
            {autoApproval.evidence.includes("tie_resolved_by_hierarchy") ? (
              <div>
                Tie-resolution reason:{" "}
                {autoApproval.evidence
                  .find((item) => item.startsWith("tie_resolution_reason:"))
                  ?.slice("tie_resolution_reason:".length) ??
                  HTS_TIE_RESOLUTION_EXPLANATION}
              </div>
            ) : null}
            {autoApproval.validationStatus !== "auto_approved" ? (
              <div>Remaining uncertainty: {autoApproval.explanation}</div>
            ) : null}
          </dl>
          <p className="text-xs text-muted-foreground">
            Alternative relevant candidates remain listed below.
          </p>
        </section>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <div className="space-y-6">
        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold">
              Recommended HTS Candidates ({run?.candidates.length ?? 0})
            </h2>
            <p className="text-xs text-muted-foreground">
              Credible candidates only. Multiple alternatives may appear. None are
              auto-approved.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">HTS Code</th>
                  <th className="px-3 py-2">Hierarchy</th>
                  <th className="px-3 py-2">Official Description</th>
                  <th className="px-3 py-2">Search Relevance</th>
                  <th className="px-3 py-2">Label</th>
                  <th className="px-3 py-2">General Rate</th>
                </tr>
              </thead>
              <tbody>
                {(run?.candidates ?? []).map((candidate) => (
                  <tr
                    key={candidate.id}
                    className={`cursor-pointer border-t border-border ${
                      selected?.id === candidate.id ? "bg-muted/40" : ""
                    }`}
                    onClick={() => setSelected(candidate)}
                  >
                    <td className="px-3 py-2 font-medium">{candidate.htsCode}</td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {hierarchyRoleLabel(candidate, run?.candidates ?? [], autoApproval)}
                    </td>
                    <td className="max-w-md px-3 py-2 text-muted-foreground">
                      {candidate.officialDescription}
                    </td>
                    <td className="px-3 py-2">
                      {candidate.searchRelevanceScore}
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge
                        label={htsCandidateLabelDisplay(candidate.candidateLabel)}
                        tone={toneForLabel(candidate.candidateLabel)}
                      />
                    </td>
                    <td className="px-3 py-2">
                      {candidate.generalRate ?? "—"}
                    </td>
                  </tr>
                ))}
                {(run?.candidates.length ?? 0) === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-3 py-8 text-center text-muted-foreground"
                    >
                      No reliable HTS candidates can be recommended from the
                      available product description. Additional product
                      information is required before a credible heading can be
                      suggested.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>

        {(run?.otherSearchResults?.length ?? 0) > 0 ? (
          <section className="overflow-hidden rounded-xl border border-dashed border-border bg-card">
            <div className="border-b border-border px-4 py-3">
              <h2 className="text-sm font-semibold">
                Other Search Results ({run?.otherSearchResults.length ?? 0})
              </h2>
              <p className="text-xs text-muted-foreground">
                Lower-ranked or incompatible retrieval hits. Not recommended
                classifications.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">HTS Code</th>
                    <th className="px-3 py-2">Official Description</th>
                    <th className="px-3 py-2">Search Relevance</th>
                    <th className="px-3 py-2">Why not recommended</th>
                  </tr>
                </thead>
                <tbody>
                  {(run?.otherSearchResults ?? []).slice(0, 12).map((candidate) => (
                    <tr
                      key={candidate.id}
                      className="cursor-pointer border-t border-border"
                      onClick={() => setSelected(candidate)}
                    >
                      <td className="px-3 py-2 font-medium">{candidate.htsCode}</td>
                      <td className="max-w-md px-3 py-2 text-muted-foreground">
                        {candidate.officialDescription}
                      </td>
                      <td className="px-3 py-2">
                        {candidate.searchRelevanceScore}
                      </td>
                      <td className="max-w-sm px-3 py-2 text-xs text-muted-foreground">
                        {candidate.recommendationReason.slice(0, 160)}
                        {candidate.recommendationReason.length > 160 ? "…" : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}
        </div>

        <section className="space-y-3 rounded-xl border border-border bg-card p-4">
          <h2 className="text-sm font-semibold">Candidate detail</h2>
          {!selected ? (
            <p className="text-sm text-muted-foreground">
              Select a candidate to inspect official hierarchy and reasons.
            </p>
          ) : (
            <>
              <div>
                <p className="text-lg font-semibold">{selected.htsCode}</p>
                <p className="text-sm text-muted-foreground">
                  {selected.officialDescription}
                </p>
              </div>
              <div>
                <p className="text-xs uppercase text-muted-foreground">
                  Hierarchical description
                </p>
                <p className="text-sm">{selected.hierarchicalDescription}</p>
              </div>
              <div>
                <p className="text-xs uppercase text-muted-foreground">
                  Search Relevance Score
                </p>
                <p className="text-sm font-medium">
                  {selected.searchRelevanceScore} / 100
                </p>
                <p className="text-xs text-muted-foreground">
                  Retrieval similarity only — not classification confidence.
                </p>
              </div>
              <div>
                <p className="text-xs uppercase text-muted-foreground">Reason</p>
                <p className="text-sm">{selected.recommendationReason}</p>
              </div>
              <div className="grid gap-2 text-sm sm:grid-cols-2">
                <div>
                  <p className="text-xs text-muted-foreground">Matched</p>
                  <p>
                    {selected.matchingAttributes
                      .map((attr) =>
                        attr === "client_hts_reference"
                          ? "Client Historical Reference"
                          : attr,
                      )
                      .join(", ") || "—"}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Missing</p>
                  <p>{selected.missingAttributes.join(", ") || "—"}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Conflicts</p>
                  <p>{selected.conflictFlags.join(", ") || "—"}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Rates (reference)</p>
                  <p>
                    General {selected.generalRate ?? "—"} · Special{" "}
                    {selected.specialRate ?? "—"}
                  </p>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">{run?.disclaimer}</p>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={saveToLibrary}
                  onChange={(event) => setSaveToLibrary(event.target.checked)}
                />
                <span>
                  Also save to Verified Classifications library after apply
                  (requires local import token; never auto-saved from suggestions)
                </span>
              </label>
              {saveToLibrary ? (
                <label className="block space-y-1 text-sm">
                  <Label>Import token</Label>
                  <Input
                    type="password"
                    value={importToken}
                    onChange={(event) => setImportToken(event.target.value)}
                    placeholder="HTS import token"
                  />
                </label>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    confirming || selected.candidateLabel === "weak_unrelated"
                  }
                  onClick={() => void handleConfirm(false)}
                >
                  Save as Draft Review
                </Button>
                <Button
                  type="button"
                  disabled={
                    confirming ||
                    selected.candidateLabel === "weak_unrelated" ||
                    (saveToLibrary && !importToken.trim())
                  }
                  onClick={() => void handleConfirm(true)}
                >
                  Confirm & Apply to Product
                </Button>
                <a
                  href={selected.officialSourceUrl ?? "https://hts.usitc.gov/"}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-sm"
                >
                  Official Source
                </a>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
