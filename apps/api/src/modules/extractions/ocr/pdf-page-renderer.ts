import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createCanvas } from "@napi-rs/canvas";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PdfRenderOptions, RenderedPdfPage } from "./types";

const require = createRequire(import.meta.url);
const pdfjsPackageRoot = path.dirname(
  require.resolve("pdfjs-dist/package.json"),
);
// Pin worker to the same pdfjs-dist version as the API build (file URL required on Windows).
GlobalWorkerOptions.workerSrc = pathToFileURL(
  path.join(pdfjsPackageRoot, "legacy", "build", "pdf.worker.mjs"),
).href;

export class PdfRenderError extends Error {
  code: "corrupted" | "password_protected" | "empty" | "render_failed";

  constructor(
    message: string,
    code: "corrupted" | "password_protected" | "empty" | "render_failed",
  ) {
    super(message);
    this.name = "PdfRenderError";
    this.code = code;
  }
}

function isPasswordError(error: unknown) {
  const name =
    error && typeof error === "object" && "name" in error
      ? String((error as { name: unknown }).name)
      : "";
  const message = error instanceof Error ? error.message : String(error);
  return (
    name === "PasswordException" ||
    /password/i.test(message) ||
    /encrypted/i.test(message)
  );
}

async function loadPdf(buffer: Buffer): Promise<PDFDocumentProxy> {
  if (buffer.length === 0) {
    throw new PdfRenderError("PDF is empty", "empty");
  }
  if (!buffer.subarray(0, 5).toString("utf8").startsWith("%PDF-")) {
    throw new PdfRenderError("PDF header is missing or corrupted", "corrupted");
  }

  // Re-assert worker path each call — pdf-parse may overwrite GlobalWorkerOptions.
  GlobalWorkerOptions.workerSrc = pathToFileURL(
    path.join(pdfjsPackageRoot, "legacy", "build", "pdf.worker.mjs"),
  ).href;

  try {
    const loadingTask = getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      isEvalSupported: false,
      disableFontFace: true,
    });
    return await loadingTask.promise;
  } catch (error) {
    if (isPasswordError(error)) {
      throw new PdfRenderError(
        "PDF is password-protected and cannot be rendered for OCR",
        "password_protected",
      );
    }
    throw new PdfRenderError(
      error instanceof Error
        ? `Unable to open PDF: ${error.message}`
        : "Unable to open PDF",
      "corrupted",
    );
  }
}

/**
 * Render selected PDF pages to PNG buffers using pdf.js + @napi-rs/canvas.
 * Works on Windows without ImageMagick/Ghostscript.
 * Original PDF bytes are never modified.
 */
export async function renderPdfPages(
  buffer: Buffer,
  options: PdfRenderOptions,
  pageNumbers?: number[],
): Promise<{
  pageCount: number;
  pages: RenderedPdfPage[];
  tempFiles: string[];
}> {
  const pdf = await loadPdf(buffer);
  const pageCount = pdf.numPages;
  if (pageCount === 0) {
    await pdf.destroy().catch(() => undefined);
    throw new PdfRenderError("PDF contains no pages", "empty");
  }

  const baseScale = options.dpi / 72;
  const yieldMs = options.yieldMs ?? 0;
  const maxEdgePx =
    typeof options.maxEdgePx === "number" && options.maxEdgePx > 0
      ? options.maxEdgePx
      : 0;
  const selected =
    pageNumbers && pageNumbers.length > 0
      ? pageNumbers.filter((n) => n >= 1 && n <= pageCount)
      : Array.from(
          { length: Math.min(pageCount, options.maxPages) },
          (_, index) => index + 1,
        );

  await fs.mkdir(options.tempDir, { recursive: true });
  const pages: RenderedPdfPage[] = [];
  const tempFiles: string[] = [];

  const yieldEventLoop = (ms: number) =>
    ms > 0
      ? new Promise<void>((resolve) => setTimeout(resolve, ms))
      : new Promise<void>((resolve) => setImmediate(resolve));

  try {
    for (const pageNumber of selected.slice(0, options.maxPages)) {
      await yieldEventLoop(yieldMs);
      const page = await pdf.getPage(pageNumber);
      let viewport = page.getViewport({ scale: baseScale });
      if (
        maxEdgePx > 0 &&
        Math.max(viewport.width, viewport.height) > maxEdgePx
      ) {
        const edge = Math.max(viewport.width, viewport.height);
        viewport = page.getViewport({ scale: baseScale * (maxEdgePx / edge) });
      }
      const canvas = createCanvas(
        Math.ceil(viewport.width),
        Math.ceil(viewport.height),
      );
      const context = canvas.getContext("2d");
      // pdf.js typings expect DOM canvas types; @napi-rs/canvas is compatible at runtime.
      await page
        .render({
          canvas,
          canvasContext: context,
          viewport,
        } as Parameters<typeof page.render>[0])
        .promise;

      await yieldEventLoop(yieldMs);
      const png = canvas.toBuffer("image/png");
      const tempPath = path.join(
        options.tempDir,
        `page-${String(pageNumber).padStart(4, "0")}.png`,
      );
      await fs.writeFile(tempPath, png);
      tempFiles.push(tempPath);
      pages.push({
        pageNumber,
        width: canvas.width,
        height: canvas.height,
        png,
      });
      page.cleanup();
      await yieldEventLoop(yieldMs);
    }
  } catch (error) {
    for (const file of tempFiles) {
      await fs.unlink(file).catch(() => undefined);
    }
    if (error instanceof PdfRenderError) {
      throw error;
    }
    throw new PdfRenderError(
      error instanceof Error
        ? `PDF page render failed: ${error.message}`
        : "PDF page render failed",
      "render_failed",
    );
  } finally {
    await pdf.destroy().catch(() => undefined);
  }

  return { pageCount, pages, tempFiles };
}

export async function cleanupTempFiles(paths: string[]) {
  await Promise.all(
    paths.map(async (file) => {
      await fs.unlink(file).catch(() => undefined);
      // Best-effort: remove empty parent directories created for OCR page PNGs.
      await fs.rmdir(path.dirname(file)).catch(() => undefined);
    }),
  );
}
