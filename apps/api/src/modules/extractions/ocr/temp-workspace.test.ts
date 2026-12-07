import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createLocalObjectStorage } from "../../../storage/object-storage";
import {
  createOcrTempDir,
  materializeStorageObjectToTemp,
  removeOcrTempDir,
  resolveOcrTempRoot,
} from "./temp-workspace";

describe("OCR temp workspace", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs) {
      await removeOcrTempDir(dir);
    }
  });

  it("resolves temp root and cleans materialized storage files", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-ocr-root-"));
    tempDirs.push(root);
    expect(resolveOcrTempRoot(root)).toBe(root);

    const storageRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "clearentry-docs-"),
    );
    tempDirs.push(storageRoot);
    const storage = createLocalObjectStorage(storageRoot);
    await storage.putObject("shipments/s1/doc.pdf", Buffer.from("%PDF-demo"));

    const materialized = await materializeStorageObjectToTemp({
      storage,
      storageKey: "shipments/s1/doc.pdf",
      tempDir: await createOcrTempDir("clearentry-doc-"),
    });
    tempDirs.push(materialized.tempDir);

    expect(fs.existsSync(materialized.absolutePath)).toBe(true);
    expect(materialized.size).toBe(9);

    await materialized.cleanup();
    expect(fs.existsSync(materialized.absolutePath)).toBe(false);
  });
});
