import { parseTabularInvoice } from "./tabular-invoice";

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    const next = line[index + 1];

    if (char === '"') {
      if (inQuotes && next === '"') {
        current += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === "," && !inQuotes) {
      cells.push(current);
      current = "";
      continue;
    }

    current += char;
  }

  cells.push(current);
  return cells.map((cell) => cell.trim());
}

export function extractInvoiceFromCsv(buffer: Buffer) {
  const text = buffer.toString("utf8").replace(/^\uFEFF/, "");
  const rawLines = text.split(/\r?\n/).map((line) => line.trimEnd());
  const rows: string[][] = [];
  const rowNumbers: number[] = [];
  rawLines.forEach((line, index) => {
    if (line.trim() === "") return;
    rows.push(parseCsvLine(line));
    rowNumbers.push(index + 1);
  });
  const parsed = parseTabularInvoice(rows, {
    rowNumbers,
    worksheetName: "CSV",
    worksheetIndex: 0,
  });

  return {
    ...parsed,
    rawTextExcerpt: text.slice(0, 4000),
  };
}
