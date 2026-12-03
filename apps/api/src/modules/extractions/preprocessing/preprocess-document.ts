import { createHash } from "node:crypto";
import path from "node:path";
import type { ExtractionFormat } from "@clearentry/shared";
import { PDFParse } from "pdf-parse";
import type {
  DocumentPageInfo,
  DocumentPreprocessResult,
  ImageMeta,
} from "./types";

const MAX_TEXT_EXCERPT = 4_000;
/** Match local OCR pipeline: tiny PDF text layers are not usable. */
const MIN_USABLE_PDF_TEXT_CHARS = 40;

function hasUsablePdfText(text: string | null | undefined) {
  const normalized = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (normalized.length < MIN_USABLE_PDF_TEXT_CHARS) {
    return false;
  }
  const alnum = normalized.replace(/[^A-Za-z0-9]/g, "");
  return alnum.length >= Math.min(20, MIN_USABLE_PDF_TEXT_CHARS / 2);
}

function detectFormat(
  originalFilename: string,
  mimeType: string,
): ExtractionFormat {
  const extension = path.extname(originalFilename).replace(".", "").toLowerCase();
  if (extension === "pdf" || mimeType === "application/pdf") return "pdf";
  if (extension === "csv" || mimeType === "text/csv" || mimeType === "text/plain") {
    return "csv";
  }
  if (
    extension === "xlsx" ||
    mimeType ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ) {
    return "xlsx";
  }
  if (extension === "xls" || mimeType === "application/vnd.ms-excel") {
    return "xls";
  }
  if (
    extension === "png" ||
    extension === "jpg" ||
    extension === "jpeg" ||
    mimeType.startsWith("image/")
  ) {
    return "image";
  }
  return "unknown";
}

function contentHash(buffer: Buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function readImageMeta(buffer: Buffer): ImageMeta {
  // PNG signature
  if (
    buffer.length >= 24 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return {
      format: "png",
      width: buffer.readUInt32BE(16),
      height: buffer.readUInt32BE(20),
    };
  }

  // JPEG SOF markers
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = buffer[offset + 1]!;
      const size = buffer.readUInt16BE(offset + 2);
      if (
        marker === 0xc0 ||
        marker === 0xc1 ||
        marker === 0xc2 ||
        marker === 0xc3
      ) {
        return {
          format: "jpeg",
          height: buffer.readUInt16BE(offset + 5),
          width: buffer.readUInt16BE(offset + 7),
        };
      }
      if (size < 2) break;
      offset += 2 + size;
    }
    return { format: "jpeg", width: null, height: null };
  }

  return { format: "unknown", width: null, height: null };
}

function isLikelyCorruptedPdf(buffer: Buffer) {
  if (buffer.length < 5) return true;
  const head = buffer.subarray(0, 5).toString("utf8");
  return !head.startsWith("%PDF-");
}

function isLikelyCorruptedImage(buffer: Buffer, mimeType: string) {
  if (buffer.length < 8) return true;
  if (mimeType === "image/png" || buffer[0] === 0x89) {
    return !(
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mimeType === "image/jpeg" || (buffer[0] === 0xff && buffer[1] === 0xd8)) {
    return !(buffer[0] === 0xff && buffer[1] === 0xd8);
  }
  return false;
}

async function preprocessPdf(
  buffer: Buffer,
  originalFilename: string,
  mimeType: string,
  maxPages: number,
): Promise<DocumentPreprocessResult> {
  const hash = contentHash(buffer);
  const warnings: string[] = [];
  const errors: string[] = [];

  if (isLikelyCorruptedPdf(buffer)) {
    return {
      format: "pdf",
      status: "corrupted",
      mimeType,
      originalFilename,
      byteLength: buffer.length,
      pageCount: null,
      pages: [],
      combinedText: null,
      hasExtractableText: false,
      image: null,
      warnings,
      errors: ["PDF appears corrupted or is missing a valid header."],
      contentHash: hash,
    };
  }

  try {
    const parser = new PDFParse({ data: buffer });
    let textResult: { text?: string; pages?: Array<{ text?: string; num?: number }> };
    try {
      textResult = await parser.getText();
    } finally {
      await parser.destroy().catch(() => undefined);
    }

    const pageTexts = Array.isArray(textResult.pages) ? textResult.pages : [];
    const footerMatch = String(textResult.text ?? "").match(
      /--\s*\d+\s+of\s+(\d+)\s*--/i,
    );
    const pageCount =
      pageTexts.length > 0
        ? pageTexts.length
        : footerMatch
          ? Number(footerMatch[1])
          : String(textResult.text ?? "").trim()
            ? 1
            : null;

    if (pageCount != null && pageCount > maxPages) {
      warnings.push(
        `Document has ${pageCount} pages; processing is limited to ${maxPages} pages per job.`,
      );
    }

    const pages: DocumentPageInfo[] = [];

    if (pageTexts.length > 0) {
      for (const page of pageTexts.slice(0, maxPages)) {
        const text = String(page.text ?? "").trim();
        const usable = hasUsablePdfText(text);
        pages.push({
          pageNumber: Number(page.num ?? pages.length + 1),
          hasExtractableText: usable,
          textExcerpt: text ? text.slice(0, MAX_TEXT_EXCERPT) : null,
          requiresOcr: !usable,
        });
      }
    } else {
      const combined = String(textResult.text ?? "").trim();
      const usable = hasUsablePdfText(combined);
      pages.push({
        pageNumber: 1,
        hasExtractableText: usable,
        textExcerpt: combined ? combined.slice(0, MAX_TEXT_EXCERPT) : null,
        requiresOcr: !usable,
      });
    }

    const combinedText = String(textResult.text ?? "").trim() || null;
    const hasExtractableText = hasUsablePdfText(combinedText);
    const needsOcr = pages.some((page) => page.requiresOcr);

    return {
      format: "pdf",
      status: hasExtractableText
        ? needsOcr
          ? "needs_ocr"
          : "ready"
        : "needs_ocr",
      mimeType,
      originalFilename,
      byteLength: buffer.length,
      pageCount,
      pages,
      combinedText,
      hasExtractableText,
      image: null,
      warnings,
      errors,
      contentHash: hash,
    };
  } catch (error) {
    return {
      format: "pdf",
      status: "corrupted",
      mimeType,
      originalFilename,
      byteLength: buffer.length,
      pageCount: null,
      pages: [],
      combinedText: null,
      hasExtractableText: false,
      image: null,
      warnings,
      errors: [
        error instanceof Error
          ? `Failed to parse PDF: ${error.message}`
          : "Failed to parse PDF",
      ],
      contentHash: hash,
    };
  }
}

function preprocessImage(
  buffer: Buffer,
  originalFilename: string,
  mimeType: string,
): DocumentPreprocessResult {
  const hash = contentHash(buffer);
  if (isLikelyCorruptedImage(buffer, mimeType)) {
    return {
      format: "image",
      status: "corrupted",
      mimeType,
      originalFilename,
      byteLength: buffer.length,
      pageCount: 1,
      pages: [
        {
          pageNumber: 1,
          hasExtractableText: false,
          textExcerpt: null,
          requiresOcr: true,
        },
      ],
      combinedText: null,
      hasExtractableText: false,
      image: null,
      warnings: [],
      errors: ["Image appears corrupted or has an unsupported binary header."],
      contentHash: hash,
    };
  }

  const image = readImageMeta(buffer);
  return {
    format: "image",
    status: "needs_ai",
    mimeType,
    originalFilename,
    byteLength: buffer.length,
    pageCount: 1,
    pages: [
      {
        pageNumber: 1,
        hasExtractableText: false,
        textExcerpt: null,
        requiresOcr: true,
      },
    ],
    combinedText: null,
    hasExtractableText: false,
    image,
    warnings: [
      "Image documents require OCR or vision-capable AI extraction.",
    ],
    errors: [],
    contentHash: hash,
  };
}

function preprocessSpreadsheet(
  buffer: Buffer,
  originalFilename: string,
  mimeType: string,
  format: ExtractionFormat,
): DocumentPreprocessResult {
  return {
    format,
    status: "ready",
    mimeType,
    originalFilename,
    byteLength: buffer.length,
    pageCount: 1,
    pages: [
      {
        pageNumber: 1,
        hasExtractableText: true,
        textExcerpt: null,
        requiresOcr: false,
      },
    ],
    combinedText: null,
    hasExtractableText: true,
    image: null,
    warnings: [],
    errors: [],
    contentHash: contentHash(buffer),
  };
}

export async function preprocessDocument(input: {
  buffer: Buffer;
  mimeType: string;
  originalFilename: string;
  maxBytes: number;
  maxPages: number;
}): Promise<DocumentPreprocessResult> {
  const format = detectFormat(input.originalFilename, input.mimeType);
  const warnings: string[] = [];

  if (input.buffer.length === 0) {
    return {
      format,
      status: "corrupted",
      mimeType: input.mimeType,
      originalFilename: input.originalFilename,
      byteLength: 0,
      pageCount: null,
      pages: [],
      combinedText: null,
      hasExtractableText: false,
      image: null,
      warnings,
      errors: ["Uploaded file is empty."],
      contentHash: contentHash(input.buffer),
    };
  }

  if (input.buffer.length > input.maxBytes) {
    return {
      format,
      status: "unsupported",
      mimeType: input.mimeType,
      originalFilename: input.originalFilename,
      byteLength: input.buffer.length,
      pageCount: null,
      pages: [],
      combinedText: null,
      hasExtractableText: false,
      image: null,
      warnings,
      errors: [
        `File exceeds the maximum allowed size of ${input.maxBytes} bytes.`,
      ],
      contentHash: contentHash(input.buffer),
    };
  }

  if (format === "pdf") {
    return preprocessPdf(
      input.buffer,
      input.originalFilename,
      input.mimeType,
      input.maxPages,
    );
  }

  if (format === "image") {
    return preprocessImage(
      input.buffer,
      input.originalFilename,
      input.mimeType,
    );
  }

  if (format === "csv" || format === "xlsx" || format === "xls") {
    return preprocessSpreadsheet(
      input.buffer,
      input.originalFilename,
      input.mimeType,
      format,
    );
  }

  return {
    format: "unknown",
    status: "unsupported",
    mimeType: input.mimeType,
    originalFilename: input.originalFilename,
    byteLength: input.buffer.length,
    pageCount: null,
    pages: [],
    combinedText: null,
    hasExtractableText: false,
    image: null,
    warnings,
    errors: ["Unsupported file format for document extraction."],
    contentHash: contentHash(input.buffer),
  };
}
