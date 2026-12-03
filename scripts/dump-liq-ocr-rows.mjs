import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

async function main() {
  const { renderPdfPages, cleanupTempFiles } = await import(
    pathToFileURL(
      path.resolve("apps/api/src/modules/extractions/ocr/pdf-page-renderer.ts"),
    ).href
  );
  const { extractSpatialGridTableFromPng } = await import(
    pathToFileURL(
      path.resolve("apps/api/src/modules/extractions/ocr/spatial-grid-table.ts"),
    ).href
  );
  const { parseCustomsProductScheduleRow } = await import(
    pathToFileURL(
      path.resolve(
        "apps/api/src/modules/extractions/parsers/customs-product-list.ts",
      ),
    ).href
  );

  const pdf = await fs.readFile(
    "C:/Users/lisan/Downloads/Liquidation_Feb25_Mar26_Export_Copy_Sent.pdf",
  );
  const tempDir = await fs.mkdtemp(
    path.join(await import("node:os").then((os) => os.tmpdir()), "liq-dump-"),
  );
  const dpi = Number(process.env.OCR_DPI || 250);
  console.log("dpi", dpi);
  const rendered = await renderPdfPages(pdf, {
    dpi,
    maxPages: 2,
    tempDir,
  });
  try {
    const out = [];
    for (const page of rendered.pages) {
      const grid = await extractSpatialGridTableFromPng(page.png, {
        language: "eng",
      });
      for (const row of grid.rows) {
        const parsed = parseCustomsProductScheduleRow(row.text, row.cells);
        out.push({
          page: page.pageNumber,
          y0: row.y0,
          text: row.text,
          cells: row.cells,
          parsed: parsed
            ? {
                name: parsed.productName,
                coo: parsed.countryOfOrigin,
                money: parsed.lineTotal,
                hts: parsed.documentHtsCode,
              }
            : null,
        });
      }
    }
    await fs.writeFile("tmp-liq-live-rows.json", JSON.stringify(out, null, 2));
    for (const row of out) {
      if (row.parsed && !row.parsed.coo) {
        console.log(
          "MISSING",
          row.parsed.name,
          "| text:",
          row.text,
          "| cells:",
          JSON.stringify(row.cells),
        );
      } else if (row.parsed) {
        console.log("OK", row.parsed.coo, row.parsed.name);
      }
    }
  } finally {
    await cleanupTempFiles(rendered.tempFiles);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
