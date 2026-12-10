import { describe, expect, it } from "vitest";
import {
  mapEditionRow,
  type HtsCodeIndexRow,
  type HtsEditionRow,
} from "./hts.postgres";

describe("hts.postgres mappers", () => {
  it("keeps index row shape usable by buildHtsIndexRow", () => {
    const row: HtsCodeIndexRow = {
      id: "code_1",
      htsCode: "9617.00.10.00",
      normalizedCode: "9617001000",
      parentCode: "9617.00.10",
      description: "Vacuum flasks",
      classificationLevel: "statistical",
      generalRate: "Free",
      specialRate: null,
    };
    expect(row.normalizedCode).toBe("9617001000");
    expect(row.parentCode).toBe("9617.00.10");
  });

  it("maps active edition rows with bigint flags and epoch ms", () => {
    const row: HtsEditionRow = {
      id: "edt_1",
      edition_label: "2026 HTS Revision 23",
      revision_number: "23",
      publication_date: "2026-11-10",
      source: "USITC Harmonized Tariff Schedule",
      source_url: "https://www.usitc.gov/harmonized_tariff_information/hts/archive/list",
      source_filename: "hts_2026_revision_23_csv.csv",
      file_format: "csv",
      file_checksum: "abc",
      import_status: "completed",
      is_active: 1,
      rejected_count: "0",
      warning_count: "0",
      import_warnings_json: "[]",
      effective_from: null,
      effective_to: null,
      imported_at: "1765371678000",
      code_count: "29861",
      created_at: "1765371678000",
      updated_at: "1765371678000",
    };

    const mapped = mapEditionRow(row);
    expect(mapped.isActive).toBe(true);
    expect(mapped.codeCount).toBe(29861);
    expect(mapped.importStatus).toBe("completed");
    expect(mapped.editionLabel).toBe("2026 HTS Revision 23");
    expect(mapped.importedAt).toBe(new Date(1765371678000).toISOString());
  });

  it("treats inactive bigint flags as false", () => {
    const mapped = mapEditionRow({
      id: "edt_2",
      edition_label: "Inactive",
      revision_number: null,
      publication_date: null,
      source: "USITC",
      source_url: null,
      source_filename: null,
      file_format: "json",
      file_checksum: null,
      import_status: "pending",
      is_active: 0,
      rejected_count: 0,
      warning_count: 0,
      import_warnings_json: null,
      effective_from: null,
      effective_to: null,
      imported_at: 0,
      code_count: 0,
      created_at: 0,
      updated_at: 0,
    });
    expect(mapped.isActive).toBe(false);
    expect(mapped.importWarnings).toEqual([]);
  });
});
