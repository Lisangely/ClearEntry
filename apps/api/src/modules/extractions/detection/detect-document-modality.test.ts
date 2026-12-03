import { describe, expect, it } from "vitest";
import { detectDocumentModality } from "./detect-document-modality";

describe("detectDocumentModality", () => {
  it("routes spreadsheets to native cell parsing", () => {
    const decision = detectDocumentModality({
      format: "xlsx",
      hasExtractableText: false,
      preprocessStatus: "ready",
      originalFilename: "invoice.xlsx",
    });
    expect(decision.modality).toBe("spreadsheet");
    expect(decision.route).toBe("deterministic_cells");
    expect(decision.needsOcr).toBe(false);
  });

  it("routes digital PDFs with usable text to deterministic text", () => {
    const decision = detectDocumentModality({
      format: "pdf",
      hasExtractableText: true,
      preprocessStatus: "ready",
      originalFilename: "invoice.pdf",
    });
    expect(decision.modality).toBe("digital_pdf");
    expect(decision.route).toBe("deterministic_pdf_text");
  });

  it("routes scanned PDFs to local OCR", () => {
    const decision = detectDocumentModality({
      format: "pdf",
      hasExtractableText: false,
      preprocessStatus: "needs_ocr",
      originalFilename: "scan.pdf",
    });
    expect(decision.modality).toBe("scanned_pdf");
    expect(decision.route).toBe("local_ocr");
    expect(decision.needsOcr).toBe(true);
  });

  it("routes mixed PDFs when page text flags differ", () => {
    const decision = detectDocumentModality({
      format: "pdf",
      hasExtractableText: true,
      preprocessStatus: "needs_ocr",
      pageHasText: [true, false, true],
      originalFilename: "mixed.pdf",
    });
    expect(decision.modality).toBe("mixed_pdf");
    expect(decision.route).toBe("mixed_pdf_ocr");
    expect(decision.needsOcr).toBe(true);
    expect(decision.preferNativeText).toBe(true);
  });

  it("routes images to local OCR", () => {
    const decision = detectDocumentModality({
      format: "image",
      hasExtractableText: false,
      preprocessStatus: "needs_ai",
      originalFilename: "page.png",
    });
    expect(decision.modality).toBe("image");
    expect(decision.route).toBe("local_ocr");
  });
});
