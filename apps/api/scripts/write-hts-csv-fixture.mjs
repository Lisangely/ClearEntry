import fs from "node:fs";

const jsonPath = "apps/api/src/modules/hts/fixtures/usitc-hts-2026-revision-23-sample.json";
const csvPath = "apps/api/src/modules/hts/fixtures/usitc-hts-2026-revision-23-sample.csv";
const sample = JSON.parse(fs.readFileSync(jsonPath, "utf8"));

function esc(value) {
  const text = String(value ?? "");
  if (/[",\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

const header =
  "HTS Number,Indent,Description,Unit of Quantity,General Rate of Duty,Special Rate of Duty,Column 2 Rate of Duty,Quota Quantity,Additional Duties";

const rows = sample.map((row) =>
  [
    row.htsno,
    row.indent,
    row.description,
    Array.isArray(row.units) ? JSON.stringify(row.units) : "",
    row.general || "",
    row.special || "",
    row.other || "",
    row.quotaQuantity || "",
    row.additionalDuties || "",
  ]
    .map(esc)
    .join(","),
);

fs.writeFileSync(csvPath, `${[header, ...rows].join("\n")}\n`);
console.log(`Wrote ${rows.length} CSV rows`);
