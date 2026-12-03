import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import {
  verifiedMatchLabelDisplay,
  type VerifiedClassificationStatus,
} from "@clearentry/shared";
import { LoadingIndicator } from "@/components/loading-indicator";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError } from "@/services/api";
import { searchVerifiedClassifications } from "@/services/hts";

type VerifiedRow = {
  id: string;
  originalDescription: string;
  confirmedHtsCode: string;
  manufacturer: string | null;
  sku: string | null;
  material: string | null;
  primaryFunction: string | null;
  verificationStatus: VerifiedClassificationStatus;
  verifiedAt: string | null;
  reviewerIdentifier: string | null;
  htsEditionId: string | null;
  version: number;
};

function statusLabel(status: string) {
  return status.replaceAll("_", " ");
}

export function VerifiedClassificationsPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<VerifiedRow[]>([]);
  const [q, setQ] = useState("");
  const [htsCode, setHtsCode] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await searchVerifiedClassifications({
        q: q.trim() || undefined,
        htsCode: htsCode.trim() || undefined,
        limit: 50,
      });
      setRows(response.data as unknown as VerifiedRow[]);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to load verified classifications",
      );
    } finally {
      setLoading(false);
    }
  }, [htsCode, q]);

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Verified Classifications"
        description="Reusable internal library of human-confirmed product classifications. Not binding CBP rulings. Production-grade authorization remains pending."
        actions={
          <Link
            to="/hts"
            className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-sm"
          >
            HTS Reference
          </Link>
        }
      />

      <section className="grid gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-[1fr_1fr_auto]">
        <label className="space-y-1 text-sm">
          <Label>Search</Label>
          <Input
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Description, SKU, manufacturer…"
          />
        </label>
        <label className="space-y-1 text-sm">
          <Label>HTS code filter</Label>
          <Input
            value={htsCode}
            onChange={(event) => setHtsCode(event.target.value)}
            placeholder="e.g. 3926"
          />
        </label>
        <div className="flex items-end">
          <Button type="button" onClick={() => void load()} disabled={loading}>
            {loading ? "Searching…" : "Search"}
          </Button>
        </div>
      </section>

      {error ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      ) : null}

      {loading && !rows.length ? (
        <LoadingIndicator label="Loading verified classifications…" />
      ) : (
        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Product</th>
                  <th className="px-3 py-2">Manufacturer / SKU</th>
                  <th className="px-3 py-2">Material</th>
                  <th className="px-3 py-2">Function</th>
                  <th className="px-3 py-2">HTS</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Verified</th>
                  <th className="px-3 py-2">Reviewer</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-border">
                    <td className="max-w-xs px-3 py-2">
                      {row.originalDescription}
                      <p className="text-xs text-muted-foreground">
                        v{row.version}
                      </p>
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {[row.manufacturer, row.sku].filter(Boolean).join(" · ") ||
                        "—"}
                    </td>
                    <td className="px-3 py-2">{row.material ?? "—"}</td>
                    <td className="px-3 py-2">
                      {row.primaryFunction ?? "—"}
                    </td>
                    <td className="px-3 py-2 font-medium">
                      {row.confirmedHtsCode}
                    </td>
                    <td className="px-3 py-2 capitalize">
                      {statusLabel(row.verificationStatus)}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      {row.verifiedAt
                        ? new Date(row.verifiedAt).toLocaleString()
                        : "—"}
                    </td>
                    <td className="px-3 py-2">
                      {row.reviewerIdentifier ?? "—"}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="px-3 py-8 text-center text-muted-foreground"
                    >
                      No verified classifications yet. Confirm a product HTS
                      match and opt in to save it to this library.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <p className="text-xs text-muted-foreground">
        Match labels used during recommendation:{" "}
        {verifiedMatchLabelDisplay("exact_verified_product_match")},{" "}
        {verifiedMatchLabelDisplay("closely_comparable_verified_product")},{" "}
        {verifiedMatchLabelDisplay("similar_product_requires_review")}.
      </p>
    </div>
  );
}
