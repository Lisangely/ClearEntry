import { PDFDocument } from "pdf-lib";

/**
 * Extract a 1-based inclusive page range into a new PDF buffer.
 */
export async function splitPdfPages(
  sourcePdf: Buffer,
  pageNumbers: number[],
): Promise<Buffer> {
  const uniqueSorted = [...new Set(pageNumbers)]
    .filter((page) => Number.isInteger(page) && page >= 1)
    .sort((a, b) => a - b);
  if (uniqueSorted.length === 0) {
    throw new Error("At least one page number is required to split a PDF");
  }

  const source = await PDFDocument.load(sourcePdf, {
    ignoreEncryption: true,
  });
  const total = source.getPageCount();
  for (const pageNumber of uniqueSorted) {
    if (pageNumber > total) {
      throw new Error(
        `Page ${pageNumber} is outside the source PDF (${total} pages)`,
      );
    }
  }

  const target = await PDFDocument.create();
  const copied = await target.copyPages(
    source,
    uniqueSorted.map((pageNumber) => pageNumber - 1),
  );
  for (const page of copied) {
    target.addPage(page);
  }

  const bytes = await target.save();
  return Buffer.from(bytes);
}
