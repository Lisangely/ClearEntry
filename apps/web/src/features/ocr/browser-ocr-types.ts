import type { SubmitBrowserOcrInput } from "@clearentry/shared";

export type BrowserOcrPage = SubmitBrowserOcrInput["pages"][number];

export interface BrowserOcrProgress {
  pageNumber: number;
  pageCount: number;
  label: string;
}

export interface BrowserOcrRunOptions {
  blob: Blob;
  mimeType: string;
  language?: string;
  maxPages?: number;
  signal?: AbortSignal;
  onProgress?: (progress: BrowserOcrProgress) => void;
}

export interface BrowserOcrRunResult {
  pages: BrowserOcrPage[];
  cancelled: boolean;
}
