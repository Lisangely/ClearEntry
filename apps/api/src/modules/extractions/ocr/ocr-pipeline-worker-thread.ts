/**
 * Worker-thread entry for Free-safe OCR.
 * Keeps pdf.js/canvas/Tesseract off the API event loop so /api/health
 * (Render 5s timeout) can answer while OCR runs.
 *
 * Parent posts: { pdf: ArrayBuffer, options: SerializedOcrOptions }
 * Worker replies: { ok: true, result } | { ok: false, error }
 */
import { parentPort, workerData } from "node:worker_threads";
import { runLocalPdfOcrPipeline } from "./local-ocr-pipeline";
import type { LocalOcrPipelineOptions } from "./local-ocr-pipeline";
import type { PdfOcrPipelineResult } from "./types";

export type SerializedOcrOptions = {
  dpi: number;
  maxPages: number;
  maxEdgePx?: number;
  language?: string;
  variantFallback?: boolean;
  singlePass?: boolean;
  textOnly?: boolean;
  pageTimeoutMs?: number;
  yieldMs?: number;
  preprocess?: {
    enabled?: boolean;
    threshold?: boolean;
    upscaleMinWidth?: number;
  };
};

type InMessage = {
  pdf: ArrayBuffer;
  options: SerializedOcrOptions;
};

type OutMessage =
  | { ok: true; result: PdfOcrPipelineResult }
  | { ok: false; error: string };

async function run(message: InMessage): Promise<OutMessage> {
  const buffer = Buffer.from(message.pdf);
  const raw = message.options;
  const options: LocalOcrPipelineOptions = {
    dpi: raw.dpi,
    maxPages: raw.maxPages,
    maxEdgePx: raw.maxEdgePx,
    language: raw.language,
    ocrEnabled: true,
    variantFallback: raw.variantFallback,
    singlePass: raw.singlePass,
    textOnly: raw.textOnly,
    pageTimeoutMs: raw.pageTimeoutMs,
    yieldMs: raw.yieldMs,
    preprocess: {
      enabled: raw.preprocess?.enabled ?? false,
      threshold: raw.preprocess?.threshold,
      upscaleMinWidth: raw.preprocess?.upscaleMinWidth ?? 0,
    },
  };

  const result = await runLocalPdfOcrPipeline(buffer, options);
  return { ok: true, result };
}

async function main() {
  if (!parentPort) {
    throw new Error("ocr-pipeline-worker-thread must run as a worker_thread");
  }

  // Support both workerData bootstrap and postMessage (we use postMessage).
  const initial = workerData as InMessage | null;
  if (initial?.pdf && initial?.options) {
    const out = await run(initial);
    parentPort.postMessage(out);
    return;
  }

  parentPort.once("message", async (message: InMessage) => {
    try {
      const out = await run(message);
      parentPort!.postMessage(out);
    } catch (error) {
      const out: OutMessage = {
        ok: false,
        error:
          error instanceof Error
            ? error.stack ?? error.message
            : String(error),
      };
      parentPort!.postMessage(out);
    }
  });
}

main().catch((error) => {
  if (parentPort) {
    parentPort.postMessage({
      ok: false,
      error:
        error instanceof Error ? error.stack ?? error.message : String(error),
    } satisfies OutMessage);
  } else {
    console.error(error);
    process.exit(1);
  }
});
