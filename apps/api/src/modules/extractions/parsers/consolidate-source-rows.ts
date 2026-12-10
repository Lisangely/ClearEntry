import type { ExtractedLine, ExtractionIssue } from "@clearentry/shared";
import { divideDecimal } from "./decimal-divide";
import type { WorkbookRowMeta } from "./workbook-sheet";

export interface ConsolidationContext {
  rowMeta?: WorkbookRowMeta[];
  rowNumbers?: number[];
}

function normalizeName(line: ExtractedLine) {
  return (line.productName ?? line.description ?? "").trim().toLowerCase();
}

function nearlyEqual(left: number, right: number) {
  return Math.abs(left - right) < 0.000001;
}

function sumValues(values: number[]) {
  const scaled = values.reduce((sum, value) => sum + Math.round(value * 1_000_000), 0);
  return scaled / 1_000_000;
}

function parseSumRange(formula: string | undefined): { start: number; end: number } | null {
  if (!formula) return null;
  const match = formula.replace(/\$/g, "").match(/^SUM\([A-Z]+(\d+):[A-Z]+(\d+)\)$/i);
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return { start, end };
}

function metaFor(
  context: ConsolidationContext,
  excelRow: number | null | undefined,
): WorkbookRowMeta | undefined {
  if (excelRow == null) return undefined;
  return context.rowMeta?.find((item) => item.excelRow === excelRow);
}

function quantityFormula(meta: WorkbookRowMeta | undefined) {
  if (!meta) return undefined;
  const formulas = Object.values(meta.formulas);
  return formulas.find((formula) => /SUM\(/i.test(formula)) ?? formulas[0];
}

function compatible(details: ExtractedLine[]) {
  if (details.length < 2) return details.length === 1;
  const first = details[0]!;
  const name = normalizeName(first);
  const hts = (first.documentHtsCode ?? "").trim();
  const origin = (first.countryOfOrigin ?? "").trim().toUpperCase();
  const unit = (first.unitOfMeasure ?? "").trim().toUpperCase();
  return details.every((line) => {
    return (
      normalizeName(line) === name &&
      (line.documentHtsCode ?? "").trim() === hts &&
      (line.sourceTariffCode ?? line.documentHtsCode ?? "").trim() ===
        (first.sourceTariffCode ?? first.documentHtsCode ?? "").trim() &&
      (line.countryOfOrigin ?? "").trim().toUpperCase() === origin &&
      (line.unitOfMeasure ?? "").trim().toUpperCase() === unit
    );
  });
}

/**
 * Detect formula summaries and consolidate compatible detail rows.
 * Matching names or matching sums alone are not enough.
 */
export function consolidateExtractedLines<T extends ExtractedLine>(
  lines: T[],
  context: ConsolidationContext = {},
): { lines: T[]; warnings: ExtractionIssue[] } {
  const warnings: ExtractionIssue[] = [];
  if (!context.rowMeta?.length || lines.length === 0) {
    return { lines, warnings };
  }

  const byRow = new Map<number, T>();
  for (const line of lines) {
    if (line.sourceRowNumber != null) byRow.set(line.sourceRowNumber, line);
  }

  const consumed = new Set<number>();
  const result: T[] = [];
  const summaries = lines.filter((line) => {
    const meta = metaFor(context, line.sourceRowNumber);
    return Boolean(parseSumRange(quantityFormula(meta)));
  });

  for (const summary of summaries) {
    const rowNumber = summary.sourceRowNumber;
    if (rowNumber == null || consumed.has(rowNumber)) continue;
    const meta = metaFor(context, rowNumber);
    const range = parseSumRange(quantityFormula(meta));
    if (!range) continue;

    const details: T[] = [];
    let missing = false;
    for (let row = range.start; row <= range.end; row += 1) {
      if (row === rowNumber) continue;
      const detail = byRow.get(row);
      if (!detail) {
        missing = true;
        break;
      }
      details.push(detail);
    }

    const qtySum = sumValues(details.map((line) => line.quantity ?? 0));
    const extSum = sumValues(details.map((line) => line.lineTotal ?? 0));
    const namesMatch =
      details.length > 0 &&
      details.every((line) => normalizeName(line) === normalizeName(summary));
    const preceding = details.every(
      (line) => (line.sourceRowNumber ?? 0) < rowNumber,
    );
    const hiddenDetails = details.some(
      (line) => metaFor(context, line.sourceRowNumber)?.hidden,
    );
    const qtyMatches =
      summary.quantity != null && nearlyEqual(qtySum, summary.quantity);
    const extMatches =
      summary.lineTotal != null && nearlyEqual(extSum, summary.lineTotal);
    const structural = hiddenDetails || Boolean(meta?.summaryStyle);

    const confident =
      !missing &&
      details.length > 0 &&
      namesMatch &&
      preceding &&
      qtyMatches &&
      extMatches &&
      structural;

    if (!confident) {
      summary.selected = false;
      summary.rowRole = "uncertain_summary";
      summary.importStatus = "needs_review";
      summary.consolidationNote =
        "Possible summary row — review before import.";
      summary.importWarnings = [
        ...(summary.importWarnings ?? []),
        "Possible summary row — review before import.",
      ];
      warnings.push({
        code: "uncertain_summary_row",
        message: `Excel row ${rowNumber} may be a summary. It was left for review and not imported automatically.`,
        severity: "warning",
      });
      consumed.add(rowNumber);
      continue;
    }

    summary.selected = false;
    summary.rowRole = "summary";
    summary.importStatus = "excluded_summary";
    summary.sourceRowNumbers = details.map((line) => line.sourceRowNumber!).filter(Boolean);
    summary.consolidationNote = `Summary of Excel rows ${summary.sourceRowNumbers.join(", ")}.`;
    consumed.add(rowNumber);

    const canConsolidate = compatible(details);
    if (!canConsolidate) {
      for (const detail of details) {
        detail.rowRole = "detail";
        detail.importStatus = "ready";
        detail.consolidationNote =
          "Detail rows differ in product identity, HTS, origin, or unit. Consolidation requires review.";
        detail.importWarnings = [
          ...(detail.importWarnings ?? []),
          "Consolidation not applied — attributes differ. Review required.",
        ];
      }
      warnings.push({
        code: "consolidation_requires_review",
        message: `Excel row ${rowNumber} summarizes rows ${details
          .map((line) => line.sourceRowNumber)
          .join(", ")}, but those rows differ in HTS, origin, name, or unit. Details stay separate and the summary is excluded.`,
        severity: "warning",
      });
      continue;
    }

    const quantity = qtySum;
    const lineTotal = extSum;
    const first = details[0]!;
    const detailHts = first.documentHtsCode ?? null;
    const summaryHts = summary.documentHtsCode ?? null;
    const htsConflict =
      Boolean(summaryHts) &&
      Boolean(detailHts) &&
      summaryHts !== detailHts;
    const warningsForGroup = [
      `Consolidated from Excel rows ${details.map((line) => line.sourceRowNumber).join(", ")}.`,
    ];
    if (htsConflict) {
      warningsForGroup.push(
        `Source discrepancy: summary row ${rowNumber} HTS ${summaryHts} differs from detail HTS ${detailHts}. Detail HTS was kept.`,
      );
    }

    for (const detail of details) {
      detail.selected = false;
      detail.rowRole = "detail";
      detail.importStatus = "consolidated_detail";
      detail.summaryRowNumber = rowNumber;
      consumed.add(detail.sourceRowNumber!);
    }

    const consolidated = {
      ...first,
      lineKey: `consolidated-${first.sourceRowNumber}`,
      quantity,
      lineTotal,
      unitPrice:
        quantity !== 0 && lineTotal != null
          ? divideDecimal(lineTotal, quantity)
          : first.unitPrice,
      unitPriceDerived: true,
      selected: true,
      rowRole: "consolidated",
      importStatus: "ready",
      sourceRowNumber: first.sourceRowNumber,
      sourceRowNumbers: details
        .map((line) => line.sourceRowNumber!)
        .filter((value) => value != null),
      summaryRowNumber: rowNumber,
      summaryHtsCode: summaryHts,
      documentHtsCode: detailHts,
      documentHtsLookup: first.documentHtsLookup ?? null,
      documentHtsKind: first.documentHtsKind ?? null,
      sourceTariffCode: first.sourceTariffCode ?? detailHts,
      sourceHtsCodes: details.map((line) => ({
        row: line.sourceRowNumber!,
        hts: line.sourceTariffCode ?? line.documentHtsCode ?? null,
      })),
      sourceQuantity: quantity,
      sourceExtendedValue: lineTotal,
      consolidationNote: warningsForGroup.join(" "),
      importWarnings: [
        ...(first.importWarnings ?? []),
        ...warningsForGroup,
      ],
      repeatedNameNote: null,
    } as T;
    result.push(consolidated);
    if (htsConflict) {
      warnings.push({
        code: "summary_hts_discrepancy",
        message: `Excel row ${rowNumber} HTS ${summaryHts} differs from detail HTS ${detailHts}. Original codes were preserved.`,
        severity: "warning",
      });
    }
  }

  const output: T[] = [];
  const inserted = new Set<string>();
  for (const line of lines) {
    const consolidated = result.find(
      (item) => item.sourceRowNumber === line.sourceRowNumber && item.rowRole === "consolidated",
    );
    if (consolidated && !inserted.has(consolidated.lineKey)) {
      output.push(consolidated);
      inserted.add(consolidated.lineKey);
    }
    if (line.rowRole == null) line.rowRole = "product";
    output.push(line);
  }

  return { lines: output, warnings };
}
