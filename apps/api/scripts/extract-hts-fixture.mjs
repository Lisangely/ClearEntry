import fs from "node:fs";

const sourcePath =
  process.argv[2] ??
  "C:/Users/lisan/.cursor/projects/c-Users-lisan-clearentry/agent-tools/1b5761b3-02ce-4cfc-9e31-795146394f38.txt";
const outPath =
  process.argv[3] ??
  new URL("../src/modules/hts/fixtures/usitc-hts-2025-basic-sample.csv", import.meta.url);

const text = fs.readFileSync(sourcePath, "utf8").replace(/\r\n/g, "\n");

function parseCsv(content) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < content.length; i += 1) {
    const char = content[i];
    const next = content[i + 1];

    if (quoted) {
      if (char === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      quoted = true;
      continue;
    }

    if (char === ",") {
      row.push(field);
      field = "";
      continue;
    }

    if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      continue;
    }

    field += char;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

const rows = parseCsv(text);
const header = rows[0];
const wantExact = new Set([
  "0101",
  "0101.21.00",
  "8528",
  "8528.52.00",
  "8471",
  "8471.60.20",
  "6109",
  "6109.10.00",
  "6110",
  "6110.20.20",
  "6505",
  "6505.00.60",
  "7318",
  "7318.15.20",
  "7318.16.00",
  "7615",
  "7615.10.30",
  "8211",
  "8211.91.50",
  "9401",
  "9401.61.40",
]);

const selected = [header];
for (const row of rows.slice(1)) {
  const code = (row[0] ?? "").replace(/\s+/g, "").trim();
  if (!code) continue;
  if (
    wantExact.has(code) ||
    code.startsWith("8528.52.00") ||
    code.startsWith("8471.60.20") ||
    code.startsWith("6109.10.00") ||
    code.startsWith("7318.15.20")
  ) {
    selected.push([
      code,
      row[1] ?? "",
      row[2] ?? "",
      row[3] ?? "",
      row[4] ?? "",
      row[5] ?? "",
      row[6] ?? "",
      row[7] ?? "",
      row[8] ?? "",
    ]);
  }
}

function escapeCsv(value) {
  const textValue = String(value ?? "");
  if (/[",\n]/.test(textValue)) {
    return `"${textValue.replaceAll('"', '""')}"`;
  }
  return textValue;
}

const csv = selected.map((row) => row.map(escapeCsv).join(",")).join("\n");
fs.mkdirSync(new URL(".", outPath), { recursive: true });
fs.writeFileSync(outPath, `${csv}\n`, "utf8");
console.log(`Wrote ${selected.length - 1} codes to ${outPath}`);
