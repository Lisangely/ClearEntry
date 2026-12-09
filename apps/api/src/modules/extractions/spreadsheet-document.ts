/** Spreadsheets use deterministic cell parsers — never Browser OCR / Tesseract. */
export function isSpreadsheetDocument(input: {
  mimeType?: string | null;
  originalFilename?: string | null;
}) {
  const mime = (input.mimeType ?? "").toLowerCase();
  const name = (input.originalFilename ?? "").toLowerCase();
  return (
    mime === "text/csv" ||
    mime === "application/csv" ||
    mime === "application/vnd.ms-excel" ||
    mime ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    mime.includes("spreadsheet") ||
    /\.(xlsx|xls|csv)$/.test(name)
  );
}
