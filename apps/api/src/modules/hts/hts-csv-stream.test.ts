import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  importUsitcHtsCsvInBatches,
  iterateCsvRows,
  parseUsitcHtsCsvDetailed,
  walkUsitcHtsCsv,
} from "./hts-csv";

function sampleCsv() {
  return fs.readFileSync(
    path.join(
      import.meta.dirname,
      "fixtures",
      "usitc-hts-2026-revision-23-sample.csv",
    ),
  );
}

describe("HTS CSV streaming helpers", () => {
  it("iterates rows without requiring a full table", () => {
    const rows = [...iterateCsvRows("a,b\n1,2\n3,4\n")];
    expect(rows).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  it("summary walk matches detailed parse counts", () => {
    const buffer = sampleCsv();
    const detailed = parseUsitcHtsCsvDetailed(buffer);
    const summary = walkUsitcHtsCsv(buffer, () => {}, { buildEntries: false });
    expect(summary.importableCount).toBe(detailed.rows.length);
    expect(summary.rejected.length).toBe(detailed.rejected.length);
  });

  it("imports in batches without retaining all entries", async () => {
    const buffer = sampleCsv();
    const flushed: number[] = [];
    const result = await importUsitcHtsCsvInBatches(buffer, {
      batchSize: 5,
      flush: async (batch) => {
        flushed.push(batch.length);
      },
    });
    expect(result.importedCount).toBe(result.importableCount);
    expect(result.importedCount).toBeGreaterThan(10);
    expect(flushed.every((size) => size <= 5)).toBe(true);
    expect(flushed.reduce((sum, size) => sum + size, 0)).toBe(
      result.importedCount,
    );
  });
});
