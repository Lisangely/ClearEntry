import fs from "node:fs/promises";
import path from "node:path";
import { HttpError } from "../lib/http-error";

export interface StoredObject {
  key: string;
  absolutePath: string;
  size: number;
}

export interface ObjectStorage {
  putObject(key: string, data: Buffer): Promise<StoredObject>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  resolvePath(key: string): string;
  /** Optional: remote providers may issue time-limited download URLs. */
  createSignedUrl?(key: string, expiresIn?: number): Promise<string>;
}

function assertSafeKey(key: string) {
  if (!key || key.includes("\0")) {
    throw new HttpError(400, "Invalid storage key");
  }

  const normalized = key.replaceAll("\\", "/");
  if (
    normalized.startsWith("/") ||
    normalized.includes("..") ||
    path.isAbsolute(normalized)
  ) {
    throw new HttpError(400, "Invalid storage key");
  }
}

export function createLocalObjectStorage(rootDirectory: string): ObjectStorage {
  const root = path.resolve(rootDirectory);

  function resolvePath(key: string) {
    assertSafeKey(key);
    const absolutePath = path.resolve(root, key);
    const relative = path.relative(root, absolutePath);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new HttpError(400, "Invalid storage key");
    }
    return absolutePath;
  }

  return {
    resolvePath,

    async putObject(key, data) {
      const absolutePath = resolvePath(key);
      await fs.mkdir(path.dirname(absolutePath), { recursive: true });
      await fs.writeFile(absolutePath, data);
      const stats = await fs.stat(absolutePath);
      return {
        key,
        absolutePath,
        size: stats.size,
      };
    },

    async getObject(key) {
      const absolutePath = resolvePath(key);
      try {
        return await fs.readFile(absolutePath);
      } catch (error) {
        if (
          error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "ENOENT"
        ) {
          throw new HttpError(404, "Document file not found");
        }
        throw error;
      }
    },

    async deleteObject(key) {
      const absolutePath = resolvePath(key);
      try {
        await fs.unlink(absolutePath);
      } catch (error) {
        if (
          error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "ENOENT"
        ) {
          return;
        }
        throw error;
      }
    },

    async exists(key) {
      const absolutePath = resolvePath(key);
      try {
        await fs.access(absolutePath);
        return true;
      } catch {
        return false;
      }
    },
  };
}
