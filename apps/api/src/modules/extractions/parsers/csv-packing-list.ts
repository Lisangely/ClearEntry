import { parseTabularPackingList } from "./tabular-packing-list";

function parseCsv(content: string): unknown[][] {
  const rows: string[][] = [];
  let current: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < content.length; i += 1) {
    const char = content[i]!;
    const next = content[i + 1];

    if (inQuotes) {
      if (char === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      continue;
    }

    if (char === ",") {
      current.push(field);
      field = "";
      continue;
    }

    if (char === "\n") {
      current.push(field);
      rows.push(current);
      current = [];
      field = "";
      continue;
    }

    if (char === "\r") {
      continue;
    }

    field += char;
  }

  if (field.length > 0 || current.length > 0) {
    current.push(field);
    rows.push(current);
  }

  return rows;
}

export function extractPackingListFromCsv(buffer: Buffer) {
  const content = buffer.toString("utf8").replace(/^\uFEFF/, "");
  const rows = parseCsv(content);
  const parsed = parseTabularPackingList(rows, {
    rowNumbers: rows.map((_, index) => index + 1),
    worksheetName: "CSV",
    worksheetIndex: 0,
  });
  return {
    ...parsed,
    rawTextExcerpt: content.slice(0, 2000),
  };
}
