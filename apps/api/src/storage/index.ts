import { env } from "../config";
import { createLocalObjectStorage, type ObjectStorage } from "./object-storage";
import { createSupabaseObjectStorage } from "./supabase-object-storage";
import { documentsRoot } from "./paths";

export type DocumentStorage = ObjectStorage & {
  createSignedUrl?(key: string, expiresIn?: number): Promise<string>;
};

let defaultStorage: DocumentStorage | null = null;

export function createDocumentStorage(
  rootDirectory = documentsRoot,
): DocumentStorage {
  if (env.storageProvider === "supabase") {
    if (!env.supabaseUrl || !env.supabaseServiceRoleKey) {
      throw new Error(
        "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required when STORAGE_PROVIDER=supabase",
      );
    }
    return createSupabaseObjectStorage({
      url: env.supabaseUrl,
      serviceRoleKey: env.supabaseServiceRoleKey,
      bucket: env.supabaseStorageBucket,
    });
  }

  return createLocalObjectStorage(rootDirectory);
}

export function getDocumentStorage(): DocumentStorage {
  if (!defaultStorage) {
    defaultStorage = createDocumentStorage();
  }
  return defaultStorage;
}

/** Test helper to clear the singleton between cases. */
export function resetDocumentStorageForTests() {
  defaultStorage = null;
}

export { env };
