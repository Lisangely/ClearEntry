import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LocalOcrPipelineOptions } from "./local-ocr-pipeline";
import type { PdfOcrPipelineResult } from "./types";

const require = createRequire(import.meta.url);
const childScript = fileURLToPath(
  new URL("./ocr-pipeline-child.ts", import.meta.url),
);

function resolveTsxCli(): string {
  try {
    return require.resolve("tsx/cli");
  } catch {
    return require.resolve("tsx/dist/cli.mjs");
  }
}

/**
 * Run PDF OCR in a separate Node process so Render Free health checks
 * (5s timeout) are not blocked by canvas/Tesseract CPU work.
 */
export async function runLocalPdfOcrPipelineIsolated(
  buffer: Buffer,
  options: LocalOcrPipelineOptions,
): Promise<PdfOcrPipelineResult> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "clearentry-ocr-iso-"));
  const pdfPath = path.join(tempDir, "document.pdf");
  const optionsPath = path.join(tempDir, "options.json");
  const resultPath = path.join(tempDir, "result.json");

  const serializable = {
    dpi: options.dpi,
    maxPages: options.maxPages,
    language: options.language,
    variantFallback: options.variantFallback,
    singlePass: options.singlePass,
    pageTimeoutMs: options.pageTimeoutMs,
    yieldMs: options.yieldMs,
    preprocess: options.preprocess,
  };

  try {
    await fs.writeFile(pdfPath, buffer);
    await fs.writeFile(optionsPath, JSON.stringify(serializable), "utf8");

    const tsxCli = resolveTsxCli();
    const child = spawn(
      process.execPath,
      [tsxCli, childScript, pdfPath, optionsPath, resultPath],
      {
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    const exitCode: number = await new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", (code) => resolve(code ?? 1));
    });

    if (exitCode !== 0) {
      throw new Error(
        `Isolated OCR child exited ${exitCode}${stderr ? `: ${stderr.slice(0, 500)}` : ""}`,
      );
    }

    const raw = await fs.readFile(resultPath, "utf8");
    return JSON.parse(raw) as PdfOcrPipelineResult;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
