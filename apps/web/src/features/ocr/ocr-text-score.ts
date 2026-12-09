/** Heuristic score for choosing among browser OCR PSM attempts. */
export function scoreUsableOcrText(text: string): number {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (!trimmed) return 0;
  const alnum = (trimmed.match(/[A-Za-z0-9]/g) ?? []).length;
  const digits = (trimmed.match(/\d/g) ?? []).length;
  const money = (trimmed.match(/\$[\d,]+(?:\.\d{2})?/g) ?? []).length;
  const hts = (trimmed.match(/\b\d{4}\.\d{2}\.\d{4}\b/g) ?? []).length;
  return alnum + digits * 2 + money * 20 + hts * 30;
}
