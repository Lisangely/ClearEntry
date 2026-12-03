import * as XLSX from "xlsx";
import { parseTabularInvoice } from "./tabular-invoice";

export function extractInvoiceFromWorkbook(buffer: Buffer) {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
  if (workbook.SheetNames.length === 0) {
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
    };
  }

  let best:
    | (ReturnType<typeof parseTabularInvoice> & { rawTextExcerpt: string })
    | null = null;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<(string | number | null)[]>(sheet, {
      header: 1,
      defval: "",
      raw: false,
    });
    const parsed = parseTabularInvoice(rows as unknown[][]);
    const csvPreview = XLSX.utils.sheet_to_csv(sheet).slice(0, 4000);
    const candidate = { ...parsed, rawTextExcerpt: csvPreview };
    if (!best) {
      best = candidate;
      continue;
    }
    const bestLines = best.invoice.lines.length;
    const nextLines = candidate.invoice.lines.length;
    const bestErrors = best.errors.length;
    const nextErrors = candidate.errors.length;
    if (
      nextLines > bestLines ||
      (nextLines === bestLines && nextErrors < bestErrors)
    ) {
      best = candidate;
    }
  }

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
