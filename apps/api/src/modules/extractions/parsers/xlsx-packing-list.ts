import { parseTabularPackingList } from "./tabular-packing-list";
import { readWorkbookSheets } from "./workbook-sheet";

export function extractPackingListFromWorkbook(buffer: Buffer) {
  const sheets = readWorkbookSheets(buffer);
  if (sheets.length === 0) {
    return {
      ...parseTabularPackingList([]),
      rawTextExcerpt: null,
    };
  }

  const parsedSheets = sheets.map((sheet) => {
    const parsed = parseTabularPackingList(sheet.rows, {
      rowNumbers: sheet.rowNumbers,
      worksheetName: sheet.sheetName,
      worksheetIndex: sheet.sheetIndex,
      rowMeta: sheet.rowMeta,
    });
    return {
      ...parsed,
      rawTextExcerpt: sheet.rows
        .slice(0, 20)
        .map((row) => row.map((cell) => String(cell ?? "")).join(","))
        .join("\n")
        .slice(0, 2000),
    };
  });

  const withLines = parsedSheets.filter(
    (sheet) => sheet.packingList.lines.length > 0,
  );
  if (withLines.length <= 1) {
    const chosen =
      withLines[0] ??
      [...parsedSheets].sort(
        (left, right) =>
          right.packingList.lines.length - left.packingList.lines.length,
      )[0];
    return (
      chosen ?? {
        ...parseTabularPackingList([]),
        rawTextExcerpt: null,
      }
    );
  }

  const primary = withLines[0]!;
  const lines = withLines
    .flatMap((sheet) => sheet.packingList.lines)
    .map((line, index) => ({ ...line, lineKey: `line-${index + 1}` }));

  return {
    ...primary,
    packingList: {
      ...primary.packingList,
      lines,
    },
    warnings: [
      ...withLines.flatMap((sheet) => sheet.warnings),
      {
        code: "multiple_sheets_combined",
        message: `Combined product rows from ${withLines.length} worksheets. Each row keeps its worksheet and Excel row number.`,
      },
    ],
    errors: withLines
      .flatMap((sheet) => sheet.errors)
      .filter((error) => error.code !== "no_lines"),
    rawTextExcerpt: primary.rawTextExcerpt,
  };
}
