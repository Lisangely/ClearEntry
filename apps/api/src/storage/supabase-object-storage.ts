import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "../lib/http-error";
import type { ObjectStorage, StoredObject } from "./object-storage";

export interface SupabaseStorageOptions {
  url: string;
  serviceRoleKey: string;
  bucket: string;
  /** Signed URL lifetime in seconds. */
  signedUrlExpiresIn?: number;
}

function assertSafeKey(key: string) {
  if (!key || key.includes("\0")) {
    throw new HttpError(400, "Invalid storage key");
  }
  const normalized = key.replaceAll("\\", "/");
  if (
    normalized.startsWith("/") ||
    normalized.includes("..") ||
    normalized.includes("\\")
  ) {
    throw new HttpError(400, "Invalid storage key");
  }
}

/**
 * Private Supabase Storage provider for document binaries.
 * Secrets stay on the backend — never expose the service role key to the web app.
 */
export function createSupabaseObjectStorage(
  options: SupabaseStorageOptions,
): ObjectStorage & {
  createSignedUrl(key: string, expiresIn?: number): Promise<string>;
  getClient(): SupabaseClient;
} {
  const bucket = options.bucket || "clearentry-documents";
  const expiresInDefault = options.signedUrlExpiresIn ?? 60 * 15;
  const client = createClient(options.url, options.serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  return {
    getClient() {
      return client;
    },

    resolvePath(key: string) {
      assertSafeKey(key);
      // Remote object — no local filesystem path.
      return `supabase://${bucket}/${key}`;
    },

    async putObject(key, data) {
      assertSafeKey(key);
      const { error } = await client.storage.from(bucket).upload(key, data, {
        upsert: true,
        contentType: "application/octet-stream",
      });
      if (error) {
        throw new HttpError(502, `Storage upload failed: ${error.message}`);
      }
      return {
        key,
        absolutePath: `supabase://${bucket}/${key}`,
        size: data.byteLength,
      } satisfies StoredObject;
    },

    async getObject(key) {
      assertSafeKey(key);
      const { data, error } = await client.storage.from(bucket).download(key);
      if (error || !data) {
        throw new HttpError(
          404,
          `Document file not found${error ? `: ${error.message}` : ""}`,
        );
      }
      const buffer = Buffer.from(await data.arrayBuffer());
      return buffer;
    },

    async deleteObject(key) {
      assertSafeKey(key);
      const { error } = await client.storage.from(bucket).remove([key]);
      if (error) {
        // Treat missing objects as success for idempotent deletes.
        if (/not found|does not exist/i.test(error.message)) {
          return;
        }
        // Best-effort: callers (document delete) already removed metadata.
        // Never block UX on transient Storage errors for remove().
        return;
      }
    },

    async exists(key) {
      assertSafeKey(key);
      const directory = key.includes("/")
        ? key.slice(0, key.lastIndexOf("/"))
        : "";
      const filename = key.includes("/")
        ? key.slice(key.lastIndexOf("/") + 1)
        : key;
      const { data, error } = await client.storage.from(bucket).list(directory, {
        search: filename,
        limit: 100,
      });
      if (error) {
        return false;
      }
      return (data ?? []).some((entry) => entry.name === filename);
    },

    async createSignedUrl(key: string, expiresIn = expiresInDefault) {
      assertSafeKey(key);
      const { data, error } = await client.storage
        .from(bucket)
        .createSignedUrl(key, expiresIn);
      if (error || !data?.signedUrl) {
        throw new HttpError(
          502,
          `Signed URL failed${error ? `: ${error.message}` : ""}`,
        );
      }
      return data.signedUrl;
    },
  };
}
