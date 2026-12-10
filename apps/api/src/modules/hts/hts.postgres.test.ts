import { describe, expect, it } from "vitest";
import {
  mapAssignedValidationRow,
  mapRecommendationRunRow,
} from "./hts-recommendation.postgres";
import {
  mapEditionRow,
  type HtsCodeIndexRow,
  type HtsEditionRow,
} from "./hts.postgres";

describe("hts.postgres mappers", () => {
  it("maps recommendation run epochs and null edition", () => {
    const mapped = mapRecommendationRunRow({
      id: "run_1",
      product_id: "prod_1",
      shipment_id: "ship_1",
      hts_edition_id: null,
      search_query: "tablet cover",
      input_attributes_json: "{}",
      algorithm_version: "local-v2",
      status: "completed",
      questions_json: "[]",
      product_understanding_json: null,
      other_results_json: "[]",
      created_at: "1765371678000",
    });
    expect(mapped.productId).toBe("prod_1");
    expect(mapped.htsEditionId).toBeNull();
    expect(mapped.createdAt.toISOString()).toBe(
      new Date(1765371678000).toISOString(),
    );
  });

  it("maps assigned validation bigint flags", () => {
    const mapped = mapAssignedValidationRow({
      id: "val_1",
      product_id: "prod_1",
      shipment_id: "ship_1",
      submitted_hts_code: "9019.10.20.35",
      normalized_submitted_code: "9019102035",
      official_description: "Powered by AC adapter",
      hierarchy_path: "9019 › 9019.10 › 9019.10.20 › 9019.10.20.35",
      status: "insufficient_information",
      explanation: "Needs more information",
      supporting_evidence_json: "[]",
      conflicting_characteristics_json: "[]",
      missing_information_json: "[]",
      official_sources_json: "[]",
      code_kind: "ordinary_merchandise",
      exists_in_edition: 1,
      is_complete_statistical: 1,
      alternatives_json: "[]",
      document_hts_code: "9019.10.20.35",
      hts_edition_id: "edt_1",
      hts_edition_label: "2026 HTS Revision 23",
      import_date: null,
      algorithm_version: "assigned-hts-validation-v2",
      decision: "pending",
      decision_notes: null,
      selected_alternative_code: null,
      validated_at: "1765371678000",
      updated_at: "1765371678000",
    });
    expect(mapped.existsInEdition).toBe(true);
    expect(mapped.isCompleteStatistical).toBe(true);
    expect(mapped.status).toBe("insufficient_information");
  });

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
