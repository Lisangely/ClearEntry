import path from "node:path";
import {
  ALLOWED_DOCUMENT_EXTENSIONS,
  type AllowedDocumentExtension,
} from "@clearentry/shared";
import { HttpError } from "../lib/http-error";

const extensionMimeMap: Record<AllowedDocumentExtension, string[]> = {
  pdf: ["application/pdf"],
  xlsx: [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/zip",
  ],
  xls: [
    "application/vnd.ms-excel",
    "application/octet-stream",
  ],
  csv: ["text/csv", "text/plain", "application/csv", "application/vnd.ms-excel"],
  jpg: ["image/jpeg"],
  jpeg: ["image/jpeg"],
  png: ["image/png"],
};

function startsWithBytes(buffer: Buffer, signature: number[]) {
  if (buffer.length < signature.length) {
    return false;
  }
  return signature.every((byte, index) => buffer[index] === byte);
}

function detectKindFromSignature(buffer: Buffer) {
  if (startsWithBytes(buffer, [0x25, 0x50, 0x44, 0x46])) {
    return "pdf" as const;
  }
  if (startsWithBytes(buffer, [0xff, 0xd8, 0xff])) {
    return "jpeg" as const;
  }
  if (startsWithBytes(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "png" as const;
  }
  if (startsWithBytes(buffer, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return "xls" as const;
  }
  if (startsWithBytes(buffer, [0x50, 0x4b, 0x03, 0x04])) {
    return "zip" as const; // xlsx is a zip package
  }
  return null;
}

function looksLikeCsv(buffer: Buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 2048));
  if (sample.includes(0)) {
    return false;
  }

  const text = sample.toString("utf8");
  if (!text.trim()) {
    return false;
  }

  const printableRatio =
    [...text].filter((char) => {
      const code = char.charCodeAt(0);
      return code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127);
    }).length / text.length;

  return printableRatio > 0.9;
}

export function getExtension(filename: string): AllowedDocumentExtension | null {
  const extension = path.extname(filename).replace(".", "").toLowerCase();
  if (
    (ALLOWED_DOCUMENT_EXTENSIONS as readonly string[]).includes(extension)
  ) {
    return extension as AllowedDocumentExtension;
  }
  return null;
}

export function sanitizeOriginalFilename(filename: string) {
  const base = path.basename(filename).replaceAll("\0", "");
  const cleaned = base.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_").trim();
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "document";
  }
  return cleaned.slice(0, 180);
}

export function validateUploadedFile(options: {
  originalFilename: string;
  mimeType: string;
  size: number;
  buffer: Buffer;
  maxBytes: number;
}) {
  const { originalFilename, mimeType, size, buffer, maxBytes } = options;

  if (size <= 0) {
    throw new HttpError(400, "Uploaded file is empty");
  }

  if (size > maxBytes) {
    throw new HttpError(
      400,
      `File exceeds the maximum upload size of ${Math.floor(maxBytes / (1024 * 1024))} MB`,
    );
  }

  if (buffer.length !== size) {
    throw new HttpError(400, "Uploaded file size mismatch");
  }

  const extension = getExtension(originalFilename);
  if (!extension) {
    throw new HttpError(
      400,
      "Unsupported file type. Allowed: PDF, XLSX, XLS, CSV, JPG, JPEG, PNG",
    );
  }

  const normalizedMime = mimeType.toLowerCase().split(";")[0]?.trim() || "";
  const allowedMimes = extensionMimeMap[extension];
  if (normalizedMime && !allowedMimes.includes(normalizedMime)) {
    // Browsers sometimes send generic types; still require signature checks below.
    if (
      normalizedMime !== "application/octet-stream" &&
      !(extension === "csv" && normalizedMime.startsWith("text/"))
    ) {
      throw new HttpError(400, "File MIME type does not match an allowed format");
    }
  }

  const kind = detectKindFromSignature(buffer);

  if (extension === "pdf" && kind !== "pdf") {
    throw new HttpError(400, "File content is not a valid PDF");
  }
  if ((extension === "jpg" || extension === "jpeg") && kind !== "jpeg") {
    throw new HttpError(400, "File content is not a valid JPEG image");
  }
  if (extension === "png" && kind !== "png") {
    throw new HttpError(400, "File content is not a valid PNG image");
  }
  if (extension === "xls" && kind !== "xls") {
    throw new HttpError(400, "File content is not a valid XLS document");
  }
  if (extension === "xlsx" && kind !== "zip") {
    throw new HttpError(400, "File content is not a valid XLSX document");
  }
  if (extension === "csv" && !looksLikeCsv(buffer)) {
    throw new HttpError(400, "File content is not a valid CSV document");
  }

  const canonicalMime =
    extension === "pdf"
      ? "application/pdf"
      : extension === "png"
        ? "image/png"
        : extension === "jpg" || extension === "jpeg"
          ? "image/jpeg"
          : extension === "csv"
            ? "text/csv"
            : extension === "xls"
              ? "application/vnd.ms-excel"
              : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

  return {
    extension,
    mimeType: canonicalMime,
    safeOriginalFilename: sanitizeOriginalFilename(originalFilename),
  };
}
