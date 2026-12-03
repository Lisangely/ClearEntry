import { describe, expect, it } from "vitest";
import { KNOWN_PIPELINE_FAILURE_MODES } from "./pipeline-audit";
import { buildExtractionDiagnosticsReport } from "./extraction-diagnostics";

describe("extraction diagnostics", () => {
  it("exposes pipeline stages and known failure modes for developers", () => {
    const report = buildExtractionDiagnosticsReport({
      extractionId: "ext_test",
      documentId: "doc_test",
      documentType: "commercial_invoice",
      provider: "local_ocr",
      warnings: ["sample"],
    });
    expect(report.stages).toContain("ocr");
    expect(report.stages).toContain("field_recognition");
    expect(report.knownFailureModes.length).toBe(
      KNOWN_PIPELINE_FAILURE_MODES.length,
    );
    expect(
      report.knownFailureModes.some((mode) => mode.id === "no_second_pass_recovery"),
    ).toBe(true);
  });
});
