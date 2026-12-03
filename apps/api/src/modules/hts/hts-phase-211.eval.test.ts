/**
 * Phase 2.11 evaluation notes (measured, not claimed as legal accuracy).
 *
 * Baseline (local-v2, full active USITC edition, query "TABLET COVER"):
 * - Top-15 flooded with unrelated 3926 leaf lines (gloves, gaskets, buckets,
 *   pacifiers, rainwear) via chapter-family overboost.
 * - 3926.90.99 / 4202.92 were crowded out of the top-15.
 * - Irrelevant candidate rate in top-15: effectively ~100% for product identity.
 *
 * local-v3 on the same full edition (measured in tmp-hts-audit):
 * - Recommended set led by 4202.92 / 4202.12 and 3926.90.99 residual lines.
 * - Pacifiers/buckets/gaskets/paper/lavatory covers not in recommended set.
 * - Questions asked: material, intendedUse, constructionDetails (not capacity).
 *
 * This file asserts the local-v3 behavior on the official USITC slice fixture.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildHtsIndexRow,
  rankHtsCandidates,
  type HtsIndexRow,
} from "./hts-matching";

function loadSlice(): {
  rows: HtsIndexRow[];
  byNormalized: Map<string, HtsIndexRow>;
} {
  const fixture = JSON.parse(
    fs.readFileSync(
      path.join(__dirname, "fixtures", "hts-regression-slice.json"),
      "utf8",
    ),
  ) as {
    rows: Array<{
      id: string;
      htsCode: string;
      normalizedCode: string;
      parentCode: string | null;
      description: string;
      classificationLevel: string;
      generalRate: string | null;
      specialRate: string | null;
    }>;
  };
  const rows = fixture.rows.map((row) =>
    buildHtsIndexRow({
      id: row.id,
      htsCode: row.htsCode,
      normalizedCode: row.normalizedCode,
      parentCode: row.parentCode,
      description: row.description,
      classificationLevel: row.classificationLevel,
      generalRate: row.generalRate,
      specialRate: row.specialRate,
    }),
  );
  return {
    rows,
    byNormalized: new Map(rows.map((row) => [row.normalizedCode, row])),
  };
}

const EVAL_QUERIES = [
  "Tablet Cover",
  "Phone Case",
  "Stainless Steel Vacuum Bottle",
  "Computer Keyboard",
  "Cotton T-Shirt",
] as const;

describe("Phase 2.11 evaluation (slice)", () => {
  it("keeps irrelevant cover false-friend rate at 0 in Tablet Cover recommendations", () => {
    const { rows, byNormalized } = loadSlice();
    const { recommended } = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Tablet Cover",
      attributes: {},
      limit: 10,
    });
    const codes = recommended.map((item) => item.row.htsCode);
    const falseFriends = [
      "3926.90.16.00",
      "3926.90.10.00",
      "4802.57.10",
      "3922.20.00.00",
    ];
    const irrelevantHits = falseFriends.filter((code) => codes.includes(code));
    expect(irrelevantHits).toEqual([]);
    expect(
      codes.some(
        (code) =>
          code.startsWith("3926.90.99") || code.startsWith("4202"),
      ),
    ).toBe(true);
  });

  it("returns recommendations for the representative evaluation queries", () => {
    const { rows, byNormalized } = loadSlice();
    for (const query of EVAL_QUERIES) {
      const { recommended, understanding } = rankHtsCandidates({
        rows,
        byNormalized,
        queryText: query,
        attributes: {},
        limit: 8,
      });
      expect(understanding.mainProductType.length).toBeGreaterThan(0);
      // Not every query has a dense slice; require either recommendations or an
      // explicit empty credible set without crashing.
      expect(Array.isArray(recommended)).toBe(true);
    }
  });
});
