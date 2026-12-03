import { env } from "../config";
import { createLocalObjectStorage, type ObjectStorage } from "./object-storage";
import { documentsRoot } from "./paths";

let defaultStorage: ObjectStorage | null = null;

export function getDocumentStorage(): ObjectStorage {
  if (!defaultStorage) {
    defaultStorage = createLocalObjectStorage(documentsRoot);
  }
  return defaultStorage;
}

export function createDocumentStorage(
  rootDirectory = documentsRoot,
): ObjectStorage {
  return createLocalObjectStorage(rootDirectory);
}

export { env };
