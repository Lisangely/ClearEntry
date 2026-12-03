import path from "node:path";
import { env } from "../config";

export const storageRoot = path.resolve(env.repoRoot, "storage");
export const documentsRoot = env.documentsPath;
