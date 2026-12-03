import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseUsitcHtsCsvDetailed } from "./hts-csv";
import { parseUsitcHtsJson } from "./hts-json";
import { parseOfficialHtsDataset, sha256Hex } from "./hts-dataset";

const fixturesDir = path.join(import.meta.dirname, "fixtures");

describe("USITC HTS dataset parsers", () => {
  it("parses official JSON sample including 9617.00.10.00", () => {
    const buffer = fs.readFileSync(
      path.join(fixturesDir, "usitc-hts-2026-revision-23-sample.json"),
    );
    const result = parseUsitcHtsJson(buffer);
    expect(result.format).toBe("json");
    expect(result.rejected).toHaveLength(0);
    const target = result.rows.find(
      (row) => row.normalizedCode === "9617001000",
    );
    expect(target).toBeTruthy();
    expect(target?.description).toBe(
      "Having a capacity not exceeding 1 liter",
    );
    expect(target?.unitOfQuantity).toBe("No.");
    expect(target?.generalRate).toBe("7.2%");
    expect(target?.specialRate).toContain("Free");
    expect(target?.column2Rate).toBe("55.5%");
    expect(target?.statisticalSuffix).toBe("00");
  });

  it("parses CSV projection of the same official sample", () => {
    const buffer = fs.readFileSync(
      path.join(fixturesDir, "usitc-hts-2026-revision-23-sample.csv"),
    );
    const result = parseUsitcHtsCsvDetailed(buffer);
    expect(result.format).toBe("csv");
    const target = result.rows.find(
      (row) => row.normalizedCode === "9617001000",
    );
    expect(target?.generalRate).toBe("7.2%");
    expect(target?.description).toBe(
      "Having a capacity not exceeding 1 liter",
    );
  });

  it("detects format from filename and rejects invalid JSON", () => {
    const ok = parseOfficialHtsDataset(
      Buffer.from("[]"),
      "edition.json",
    );
    expect(ok.format).toBe("json");
    expect(() =>
      parseOfficialHtsDataset(Buffer.from("{not-json"), "broken.json"),
    ).toThrow(/Unable to parse HTS JSON/);
  });

  it("computes stable checksums for idempotency", () => {
    const a = Buffer.from("official-bytes");
    const b = Buffer.from("official-bytes");
    expect(sha256Hex(a)).toBe(sha256Hex(b));
  });
});
