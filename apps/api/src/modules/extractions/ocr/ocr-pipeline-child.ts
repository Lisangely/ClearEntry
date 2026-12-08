/**
 * Child-process entry for Render Free: keep the API event loop free for
 * /api/health (5s timeout) while Tesseract/PDF render run in this process.
 *
 * argv: <pdfPath> <optionsJsonPath> <resultJsonPath>
 */
import fs from "node:fs/promises";
import { runLocalPdfOcrPipeline } from "./local-ocr-pipeline";

async function main() {
  const pdfPath = process.argv[2];
  const optionsPath = process.argv[3];
  const resultPath = process.argv[4];
  if (!pdfPath || !optionsPath || !resultPath) {
    throw new Error(
      "Usage: ocr-pipeline-child <pdfPath> <optionsJsonPath> <resultJsonPath>",
    );
  }

  const buffer = await fs.readFile(pdfPath);
  const rawOptions = JSON.parse(await fs.readFile(optionsPath, "utf8")) as {
    dpi: number;
    maxPages: number;
    language?: string;
    variantFallback?: boolean;
    singlePass?: boolean;
    pageTimeoutMs?: number;
    yieldMs?: number;
    preprocess?: {
      enabled?: boolean;
      threshold?: boolean;
      upscaleMinWidth?: number;
    };
  };

  const result = await runLocalPdfOcrPipeline(buffer, {
    dpi: rawOptions.dpi,
    maxPages: rawOptions.maxPages,
    language: rawOptions.language,
    ocrEnabled: true,
    variantFallback: rawOptions.variantFallback,
    singlePass: rawOptions.singlePass,
    pageTimeoutMs: rawOptions.pageTimeoutMs,
    yieldMs: rawOptions.yieldMs,
    preprocess: rawOptions.preprocess,
  });

  await fs.writeFile(resultPath, JSON.stringify(result), "utf8");
}

main().catch((error) => {
  console.error(
    error instanceof Error ? error.stack ?? error.message : String(error),
  );
  process.exit(1);
});
