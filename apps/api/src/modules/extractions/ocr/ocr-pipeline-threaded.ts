import { Worker } from "node:worker_threads";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { LocalOcrPipelineOptions } from "./local-ocr-pipeline";
import type { SerializedOcrOptions } from "./ocr-pipeline-worker-thread";
import type { PdfOcrPipelineResult } from "./types";

const require = createRequire(import.meta.url);
const workerScript = fileURLToPath(
  new URL("./ocr-pipeline-worker-thread.ts", import.meta.url),
);

function resolveWorkerExecArgv(): string[] {
  // Inherit tsx/register when the API was started via `tsx …`.
  const inherited = process.execArgv.filter(
    (arg) =>
      !arg.startsWith("--inspect") &&
      !arg.startsWith("--inspect-brk") &&
      arg !== "--",
  );
  if (inherited.length > 0) {
    return inherited;
  }
  // Fallback: register tsx so the .ts worker loads under plain node.
  try {
    require.resolve("tsx/esm/api");
  } catch {
    // still try --import tsx
  }
  return ["--import", "tsx"];
}

/**
 * Run PDF OCR in a worker_thread so the API event loop stays free for
 * /api/health (Render Free 5s timeout). Same OS process — not a second
 * Node that previously OOM-killed the 512Mi Free dyno.
 */
export async function runLocalPdfOcrPipelineThreaded(
  buffer: Buffer,
  options: LocalOcrPipelineOptions,
): Promise<PdfOcrPipelineResult> {
  const serializable: SerializedOcrOptions = {
    dpi: options.dpi,
    maxPages: options.maxPages,
    maxEdgePx: options.maxEdgePx,
    language: options.language,
    variantFallback: options.variantFallback,
    singlePass: options.singlePass,
    textOnly: options.textOnly,
    pageTimeoutMs: options.pageTimeoutMs,
    yieldMs: options.yieldMs,
    preprocess: options.preprocess
      ? {
          enabled: options.preprocess.enabled,
          threshold: options.preprocess.threshold,
          upscaleMinWidth: options.preprocess.upscaleMinWidth,
        }
      : { enabled: false, upscaleMinWidth: 0 },
  };

  // Copy into a dedicated ArrayBuffer so we can transfer it to the worker
  // without retaining a detached view on the parent Buffer.
  const copy = new ArrayBuffer(buffer.byteLength);
  new Uint8Array(copy).set(buffer);

  const worker = new Worker(workerScript, {
    execArgv: resolveWorkerExecArgv(),
    env: process.env,
  });

  const timeoutMs =
    (options.pageTimeoutMs && options.pageTimeoutMs > 0
      ? options.pageTimeoutMs
      : 60_000) *
      Math.max(1, options.maxPages) +
    30_000;

  try {
    const result = await new Promise<PdfOcrPipelineResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Threaded OCR timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      worker.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      worker.once("exit", (code) => {
        clearTimeout(timer);
        if (code !== 0) {
          reject(new Error(`Threaded OCR worker exited with code ${code}`));
        }
      });
      worker.once(
        "message",
        (message: { ok: true; result: PdfOcrPipelineResult } | { ok: false; error: string }) => {
          clearTimeout(timer);
          if (message && message.ok === true) {
            resolve(message.result);
            return;
          }
          reject(
            new Error(
              message && "error" in message
                ? message.error
                : "Threaded OCR worker failed",
            ),
          );
        },
      );

      worker.postMessage(
        { pdf: copy, options: serializable },
        [copy],
      );
    });

    return {
      ...result,
      warnings: [
        ...(result.warnings ?? []),
        "OCR safe mode: ran PDF OCR in a worker_thread (API health stays responsive).",
      ],
    };
  } finally {
    await worker.terminate().catch(() => undefined);
  }
}
