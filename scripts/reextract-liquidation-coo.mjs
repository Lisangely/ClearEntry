import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const pdfPath =
  process.argv[2] ||
  "C:/Users/lisan/Downloads/Liquidation_Feb25_Mar26_Export_Copy_Sent.pdf";

async function main() {
  const { extractCustomsProductListFromDocument } = await import(
    pathToFileURL(
      path.resolve(
        "apps/api/src/modules/extractions/parsers/extract-customs-product-list.ts",
      ),
    ).href
  );

  const buffer = await fs.readFile(pdfPath);
  console.log("Extracting", pdfPath, "bytes", buffer.length);
  const result = await extractCustomsProductListFromDocument({
    buffer,
    format: "pdf",
    documentId: "debug-liquidation",
  });

  const lines = result.packingList.lines ?? [];
  console.log("lines", lines.length);
  console.log(
    "warnings",
    result.warnings.map((w) => w.code + ": " + w.message).slice(0, 12),
  );
  for (const line of lines) {
    console.log(
      JSON.stringify({
        name: line.productName ?? line.description,
        qty: line.quantity,
        money: line.lineTotal,
        coo: line.countryOfOrigin,
        hts: line.documentHtsCode,
        fda: line.fdaReference,
        section: line.sectionLabel,
      }),
    );
  }
  const missingCoo = lines.filter((l) => !l.countryOfOrigin?.trim());
  const missingMoney = lines.filter((l) => l.lineTotal == null);
  console.log(
    JSON.stringify({
      total: lines.length,
      missingCoo: missingCoo.length,
      missingMoney: missingMoney.length,
      missingCooNames: missingCoo.map((l) => l.productName ?? l.description),
    }),
  );

  await fs.writeFile(
    "tmp-liquidation-coo-reextract.json",
    JSON.stringify(
      {
        lineCount: lines.length,
        missingCoo: missingCoo.length,
        missingMoney: missingMoney.length,
        lines,
        warnings: result.warnings,
        errors: result.errors,
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
