import * as XLSX from "xlsx";
import { parseTabularPackingList } from "./tabular-packing-list";

export function extractPackingListFromWorkbook(buffer: Buffer) {
  const workbook = XLSX.read(buffer, { type: "buffer" });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    return {
      ...parseTabularPackingList([]),
      rawTextExcerpt: null,
    };
  }

  const sheet = workbook.Sheets[sheetName]!;
  const rows = XLSX.utils.sheet_to_json<(string | number | null)[]>(sheet, {
    header: 1,
    defval: "",
    raw: false,
  }) as unknown[][];

  const parsed = parseTabularPackingList(rows);
  return {
    ...parsed,
    rawTextExcerpt: rows
      .slice(0, 20)
      .map((row) => row.map((cell) => String(cell ?? "")).join(","))
      .join("\n")
      .slice(0, 2000),
  };
}
