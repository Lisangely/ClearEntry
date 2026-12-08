import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  ExtractedPackingList,
  ExtractionIssue,
} from "@clearentry/shared";
import { emptyPackingList, packingRequiredMissing } from "@clearentry/shared";
import { env } from "../../../config";
import {
  extractSpatialGridTableFromPng,
  looksLikeCustomsProductScheduleText,
} from "../ocr/spatial-grid-table";
import {
  cleanupTempFiles,
  renderPdfPages,
} from "../ocr/pdf-page-renderer";
import type { LocalOcrEngine } from "../ocr/tesseract-ocr";
import {
  buildCustomsProductLinesFromSpatialRows,
  looksLikeCustomsProductList,
} from "./customs-product-list";
import { recognizeProductTable } from "./table-recognize";

export { looksLikeCustomsProductList };

function countSectionRows(
  lines: Array<{ sectionLabel?: string | null }>,
  prefix: string,
) {
  return lines.filter((line) =>
    (line.sectionLabel ?? "").toUpperCase().startsWith(prefix.toUpperCase()),
  ).length;
}

/**
 * Extract a Customs Product List / Product Schedule from a scanned PDF or image
 * using spatial grid-line detection + per-row OCR.
 */
export async function extractCustomsProductListFromDocument(input: {
  buffer: Buffer;
  format: "pdf" | "image";
  documentId?: string | null;
  engine?: LocalOcrEngine;
  pageTextHint?: string | null;
}): Promise<{
  packingList: ExtractedPackingList;
  warnings: ExtractionIssue[];
  errors: ExtractionIssue[];
  missingFields: string[];
  rawTextExcerpt: string | null;
  detectedKind: "customs_product_list";
}> {
  const warnings: ExtractionIssue[] = [];
  const errors: ExtractionIssue[] = [];
  const pageImages: Array<{ pageNumber: number; png: Buffer; textHint?: string }> =
    [];

  const { resolveOcrRuntimePolicy, isOcrConstrainedRuntime } = await import(
    "../ocr/ocr-runtime-policy"
  );
  const policy = resolveOcrRuntimePolicy();
  const hintText = (input.pageTextHint ?? "").trim();

  // Render Free: never rasterize (OOM). Prefer Scan text; otherwise fail soft.
  if (isOcrConstrainedRuntime() || policy.constrained) {
    if (hintText.replace(/\s+/g, " ").length < 80) {
      errors.push({
        code: "raster_ocr_disabled_free",
        message:
          "Raster OCR is disabled on Free (memory limit). This scanned document has no usable embedded text — re-upload a text PDF or use a larger plan.",
      });
      return {
        packingList: emptyPackingList(),
        warnings,
        errors,
        missingFields: packingRequiredMissing(emptyPackingList()).filter(
          (field) =>
            !field.startsWith("supplier") && !field.startsWith("consignee"),
        ),
        rawTextExcerpt: hintText.slice(0, 4000) || null,
        detectedKind: "customs_product_list",
      };
    }
  }

  if (
    (isOcrConstrainedRuntime() || policy.constrained) &&
    hintText.replace(/\s+/g, " ").length >= 80
  ) {
    const table = recognizeProductTable({
      text: hintText,
      documentId: input.documentId,
      extractionMethod: "local_ocr",
      mode: "packing_list",
    });
    const lines = table.lines.map((line, index) => ({
      ...line,
      lineKey: `line-${index + 1}`,
      productName: line.productName ?? line.description,
      unitOfMeasure: null as string | null,
      unitPrice: null as number | null,
    }));
    warnings.push(...table.warnings);
    errors.push(...table.errors);
    warnings.push({
      code: "spatial_grid_skipped_safe_mode",
      message:
        "OCR safe mode: used Scan text for customs/liquidation rows (skipped second spatial OCR pass).",
      severity: "warning",
    });
    const packingList: ExtractedPackingList = {
      ...emptyPackingList(),
      lines,
      fieldStatuses: {},
    };
    if (lines.length === 0) {
      errors.push({
        code: "table_not_detected",
        message:
          "No product rows were detected on this customs product list / schedule.",
      });
    }
    return {
      packingList,
      warnings,
      errors,
      missingFields: packingRequiredMissing(packingList).filter(
        (field) =>
          !field.startsWith("supplier") && !field.startsWith("consignee"),
      ),
      rawTextExcerpt: hintText.slice(0, 4000),
      detectedKind: "customs_product_list",
    };
  }

  let tempDir: string | null = null;
  let tempFiles: string[] = [];
  try {
    if (input.format === "pdf") {
      tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "clearentry-cpl-"));
      const rendered = await renderPdfPages(input.buffer, {
        dpi: policy.dpi,
        maxPages: policy.maxPages,
        tempDir,
        maxEdgePx: policy.maxEdgePx,
        yieldMs: policy.yieldMs,
      });
      tempFiles = rendered.tempFiles;
      for (const page of rendered.pages) {
        pageImages.push({
          pageNumber: page.pageNumber,
          png: page.png,
          textHint: input.pageTextHint ?? undefined,
        });
      }
    } else {
      pageImages.push({
        pageNumber: 1,
        png: input.buffer,
        textHint: input.pageTextHint ?? undefined,
      });
    }
  } catch (error) {
    errors.push({
      code: "pdf_render_failed",
      message:
        error instanceof Error
          ? error.message
          : "Unable to render document pages for customs product list OCR",
    });
    return {
      packingList: emptyPackingList(),
      warnings,
      errors,
      missingFields: packingRequiredMissing(emptyPackingList()),
      rawTextExcerpt: null,
      detectedKind: "customs_product_list",
    };
  }

  const allLines = [];
  const textChunks: string[] = [];

  try {
    for (const page of pageImages) {
      const grid = await extractSpatialGridTableFromPng(page.png, {
        engine: input.engine,
        language: env.ocrLanguage,
      });
      for (const message of grid.warnings) {
        warnings.push({
          code: "spatial_grid_warning",
          message,
          severity: "warning",
        });
      }
      textChunks.push(...grid.rows.map((row) => row.text));
      const built = buildCustomsProductLinesFromSpatialRows({
        rows: grid.rows,
        documentId: input.documentId,
        pageNumber: page.pageNumber,
        extractionMethod: "local_ocr",
        pageText: page.textHint ?? textChunks.join("\n"),
      });
      warnings.push(...built.warnings);
      allLines.push(...built.lines);
    }
  } finally {
    await cleanupTempFiles(tempFiles);
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  // Fallback: if spatial grid found nothing, try text-table heuristics on hint.
  if (allLines.length === 0 && input.pageTextHint) {
    const table = recognizeProductTable({
      text: input.pageTextHint,
      documentId: input.documentId,
      extractionMethod: "local_ocr",
      mode: "packing_list",
    });
    for (const line of table.lines) {
      allLines.push({
        ...line,
        productName: line.productName ?? line.description,
        unitOfMeasure: null,
        unitPrice: null,
      });
    }
    warnings.push(...table.warnings);
    errors.push(...table.errors);
    warnings.push({
      code: "spatial_grid_fallback_text",
      message:
        "Spatial grid OCR found no product rows; fell back to text table recognition.",
      severity: "warning",
    });
  }

  // Re-number line keys after multi-page merge.
  const lines = allLines.map((line, index) => ({
    ...line,
    lineKey: `line-${index + 1}`,
  }));

  const packingList: ExtractedPackingList = {
    ...emptyPackingList(),
    packingListNumber: null,
    packingListDate: null,
    supplier: null,
    consignee: null,
    shipmentReference: null,
    countryOfOrigin: null,
    lines,
    fieldStatuses: {},
  };

  const feb = countSectionRows(lines, "FEB");
  const mar = countSectionRows(lines, "MAR");
  warnings.push({
    code: "customs_product_list_summary",
    message: `Detected ${lines.length} product row(s) across customs schedule sections (FEB=${feb}, MAR=${mar}).`,
    severity: "warning",
  });

  if (lines.length === 0) {
    errors.push({
      code: "table_not_detected",
      message:
        "No product rows were detected on this customs product list / schedule.",
    });
  }

  const rawTextExcerpt = textChunks.join("\n").slice(0, 4000) || null;

  return {
    packingList,
    warnings,
    errors,
    missingFields: packingRequiredMissing(packingList).filter(
      (field) => !field.startsWith("supplier") && !field.startsWith("consignee"),
    ),
    rawTextExcerpt,
    detectedKind: "customs_product_list",
  };
}

export function shouldUseCustomsProductListExtraction(input: {
  documentType: string;
  text?: string | null;
  filename?: string | null;
}) {
  if (input.documentType === "customs_product_list") return true;
  const text = input.text ?? "";
  const filename = input.filename ?? "";
  if (/liquidation|customs.?product|product.?schedule|ext\.?\s*bid/i.test(filename)) {
    return true;
  }
  return looksLikeCustomsProductScheduleText(text);
}
