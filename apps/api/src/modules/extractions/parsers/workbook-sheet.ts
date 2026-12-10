import * as XLSX from "xlsx";

export interface WorkbookRowMeta {
  excelRow: number;
  hidden: boolean;
  /** Formula on the quantity-like first numeric cell, if present. */
  formulas: Record<number, string>;
  summaryStyle: boolean;
}

export interface WorkbookSheetRows {
  sheetName: string;
  sheetIndex: number;
  rows: unknown[][];
  /** Original Excel row number for each entry in `rows`. */
  rowNumbers: number[];
  rowMeta: WorkbookRowMeta[];
}

function cellDisplay(cell: XLSX.CellObject | undefined): string {
  if (!cell) return "";
  if (cell.t === "s" || (cell.t as string) === "str" || (cell.t as string) === "inlineStr") {
    return String(cell.v ?? cell.w ?? "");
  }
  if (cell.w != null && String(cell.w).trim() !== "") {
    return String(cell.w);
  }
  if (cell.v == null) return "";
  if (cell.v instanceof Date) return cell.v.toISOString();
  return String(cell.v);
}

function decodeColumn(ref: string): number {
  let col = 0;
  for (const char of ref) {
    const code = char.charCodeAt(0);
    if (code < 65 || code > 90) break;
    col = col * 26 + (code - 64);
  }
  return col - 1;
}

function cellHasSummaryStyle(cell: XLSX.CellObject | undefined): boolean {
  const style = cell?.s as
    | {
        patternType?: string;
        font?: { bold?: boolean };
        fgColor?: { rgb?: string };
      }
    | undefined;
  if (!style || typeof style !== "object") return false;
  if (style.font?.bold) return true;
  return style.patternType === "solid" && Boolean(style.fgColor?.rgb);
}

/**
 * Read a worksheet while preserving original Excel row numbers, string
 * cell values (HTS periods and trailing zeros), hidden rows, formulas,
 * and merged cells.
 */
export function readWorksheetRows(
  sheet: XLSX.WorkSheet,
  sheetName: string,
  sheetIndex: number,
): WorkbookSheetRows {
  const ref = sheet["!ref"];
  if (!ref) {
    return { sheetName, sheetIndex, rows: [], rowNumbers: [], rowMeta: [] };
  }

  const range = XLSX.utils.decode_range(ref);
  const grid: string[][] = [];
  const rowNumbers: number[] = [];
  const rowMeta: WorkbookRowMeta[] = [];
  const hiddenRows = new Set<number>();
  const rowInfo = sheet["!rows"] ?? [];
  rowInfo.forEach((info, index) => {
    if (info?.hidden) hiddenRows.add(index + 1);
  });

  for (let row = range.s.r; row <= range.e.r; row += 1) {
    const cells: string[] = [];
    const formulas: Record<number, string> = {};
    let summaryStyle = false;
    for (let col = range.s.c; col <= range.e.c; col += 1) {
      const address = XLSX.utils.encode_cell({ r: row, c: col });
      const cell = sheet[address] as XLSX.CellObject | undefined;
      cells.push(cellDisplay(cell));
      if (cell?.f) formulas[col - range.s.c] = String(cell.f);
      if (col === range.s.c && cellHasSummaryStyle(cell)) summaryStyle = true;
    }
    grid.push(cells);
    rowNumbers.push(row + 1);
    rowMeta.push({
      excelRow: row + 1,
      hidden: hiddenRows.has(row + 1),
      formulas,
      summaryStyle,
    });
  }

  const merges = sheet["!merges"] ?? [];
  for (const merge of merges) {
    const sourceRow = merge.s.r - range.s.r;
    const sourceCol = merge.s.c - range.s.c;
    const source = grid[sourceRow]?.[sourceCol] ?? "";
    if (!source) continue;
    for (let row = merge.s.r; row <= merge.e.r; row += 1) {
      for (let col = merge.s.c; col <= merge.e.c; col += 1) {
        const targetRow = row - range.s.r;
        const targetCol = col - range.s.c;
        const current = grid[targetRow]?.[targetCol];
        if (current != null && current.trim() === "" && grid[targetRow]) {
          grid[targetRow]![targetCol] = source;
        }
      }
    }
  }

  // Hidden columns stay in the grid; callers map by header name, not visibility.
  void decodeColumn;

  return {
    sheetName,
    sheetIndex,
    rows: grid,
    rowNumbers,
    rowMeta,
  };
}

export function readWorkbookSheets(buffer: Buffer): WorkbookSheetRows[] {
  const workbook = XLSX.read(buffer, {
    type: "buffer",
    cellDates: true,
    cellText: true,
    cellNF: true,
    cellStyles: true,
  });
  return workbook.SheetNames.map((sheetName, sheetIndex) => {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) {
      return { sheetName, sheetIndex, rows: [], rowNumbers: [], rowMeta: [] };
    }
    return readWorksheetRows(sheet, sheetName, sheetIndex);
  });
}
