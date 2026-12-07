import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { env } from "../../../config";
import type { ObjectStorage } from "../../../storage/object-storage";

/**
 * OCR temp workspace helpers for beta/Render.
 *
 * Flow: storage.getObject(key) → Buffer (memory) → optional page PNG temps under
 * OCR_TEMP_DIR / os.tmpdir() → persist OCR text/results in DB → cleanup temps.
 *
 * Never keep document binaries on the Render ephemeral disk after the job ends.
 */
export function resolveOcrTempRoot(override?: string) {
  return override ?? env.ocrTempDir ?? os.tmpdir();
}

export async function createOcrTempDir(prefix = "clearentry-ocr-") {
  return fs.mkdtemp(path.join(resolveOcrTempRoot(), prefix));
}

export async function removeOcrTempDir(tempDir: string | null | undefined) {
  if (!tempDir) return;
  await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
}

/**
 * Download a stored document into a temp file when a path is required
 * (e.g. tools that cannot consume a Buffer). Caller must cleanup.
 */
export async function materializeStorageObjectToTemp(options: {
  storage: ObjectStorage;
  storageKey: string;
  tempDir?: string;
  filename?: string;
}) {
  const buffer = await options.storage.getObject(options.storageKey);
  const dir = options.tempDir ?? (await createOcrTempDir("clearentry-doc-"));
  const filename =
    options.filename ??
    (path.basename(options.storageKey.replaceAll("\\", "/")) || "document.bin");
  const absolutePath = path.join(dir, filename);
  await fs.writeFile(absolutePath, buffer);
  return {
    absolutePath,
    tempDir: dir,
    size: buffer.byteLength,
    async cleanup() {
      await fs.unlink(absolutePath).catch(() => undefined);
      await removeOcrTempDir(dir);
    },
  };
}
