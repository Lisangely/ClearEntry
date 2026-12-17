import {
  parseTabularInvoice,
  type CompanyLayoutHint,
  type TabularLayoutSnapshot,
} from "./tabular-invoice";
import { readWorkbookSheets } from "./workbook-sheet";

export function extractInvoiceFromWorkbook(
  buffer: Buffer,
  options?: { companyLayouts?: CompanyLayoutHint[] },
) {
  const sheets = readWorkbookSheets(buffer);
  if (sheets.length === 0) {
    return {
      invoice: {
        invoiceNumber: null,
        invoiceDate: null,
        supplier: null,
        consignee: null,
        currency: null,
        countryOfOrigin: null,
        invoiceTotal: null,
        lines: [],
      },
      warnings: [],
      errors: [
        {
          code: "empty_workbook",
          message: "Workbook does not contain any sheets",
        },
      ],
      missingFields: ["lines", "currency", "supplier"],
      rawTextExcerpt: null,
      layoutSnapshot: undefined as TabularLayoutSnapshot | undefined,
    };
  }

  const parsedSheets = sheets.map((sheet) => {
    const parsed = parseTabularInvoice(sheet.rows, {
      rowNumbers: sheet.rowNumbers,
      worksheetName: sheet.sheetName,
      worksheetIndex: sheet.sheetIndex,
      rowMeta: sheet.rowMeta,
      companyLayouts: options?.companyLayouts,
    });
    const csvPreview = sheet.rows
      .slice(0, 40)
      .map((row) => row.map((cell) => String(cell ?? "")).join(","))
      .join("\n")
      .slice(0, 4000);
    return { ...parsed, rawTextExcerpt: csvPreview, sheetName: sheet.sheetName };
  });

  const withLines = parsedSheets.filter((sheet) => sheet.invoice.lines.length > 0);
  if (withLines.length === 0) {
    const best = [...parsedSheets].sort((left, right) => {
      const lineDelta = right.invoice.lines.length - left.invoice.lines.length;
      if (lineDelta !== 0) return lineDelta;
      return left.errors.length - right.errors.length;
    })[0];
    return (
      best ?? {
        invoice: {
          invoiceNumber: null,
          invoiceDate: null,
          supplier: null,
          consignee: null,
          currency: null,
          countryOfOrigin: null,
          invoiceTotal: null,
          lines: [],
        },
        warnings: [],
        errors: [
          {
            code: "empty_workbook",
            message: "Workbook does not contain any usable sheets",
          },
        ],
        missingFields: ["lines", "currency", "supplier"],
        rawTextExcerpt: null,
      }
    );
  }

  const primary = withLines[0]!;
  if (withLines.length === 1) {
    return primary;
  }

  const lines = withLines.flatMap((sheet) => sheet.invoice.lines);
  // Keep line keys unique across sheets while preserving source row identity.
  const renumbered = lines.map((line, index) => ({
    ...line,
    lineKey: `line-${index + 1}`,
  }));

  return {
    ...primary,
    invoice: {
      ...primary.invoice,
      lines: renumbered,
    },
    warnings: [
      ...withLines.flatMap((sheet) => sheet.warnings),
      {
        code: "multiple_sheets_combined",
        message: `Combined product rows from ${withLines.length} worksheets. Each row keeps its worksheet and Excel row number.`,
      },
    ],
    errors: withLines.flatMap((sheet) => sheet.errors).filter((error) => error.code !== "no_lines"),
    rawTextExcerpt: primary.rawTextExcerpt,
  };
}
