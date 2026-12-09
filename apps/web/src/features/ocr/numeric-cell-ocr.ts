import { PSM, type Worker } from "tesseract.js";
import type { BrowserOcrPage } from "./browser-ocr-types";

/**
 * Targeted qty / Ext.Bid re-OCR for Liquidation-style rows after full-page OCR.
 * Crops estimated column bands from each line bbox — does not invent values.
 * Caps retries to keep Free-browser memory/time bounded.
 */

const MAX_NUMERIC_RETRIES = 12;

function looksLikeProductRow(text: string) {
  return /[A-Za-z]{3,}/.test(text) && !/^(total|subtotal|feb|mar)\b/i.test(text.trim());
}

function hasLeadingQty(text: string) {
  return /^[\s|\[\(]*\d{1,4}\b/.test(text) || /\b(?:pt|po|ps|pts)\b/i.test(text);
}

function hasMoneyToken(text: string) {
  return /(?:\$|S|8)\s*\d|\d{1,3}(?:,\d{3})*\.\d{2}/.test(text);
}

async function recognizeCrop(
  worker: Worker,
  bitmap: ImageBitmap,
  bbox: { x: number; y: number; width: number; height: number },
  mode: "qty" | "money",
): Promise<string> {
  const padY = Math.max(bbox.height * 0.15, 0.004);
  const y0 = Math.max(0, bbox.y - padY);
  const y1 = Math.min(1, bbox.y + bbox.height + padY);
  const x0 =
    mode === "qty"
      ? Math.max(0, bbox.x)
      : Math.min(0.92, bbox.x + bbox.width * 0.28);
  const x1 =
    mode === "qty"
      ? Math.min(1, bbox.x + Math.max(bbox.width * 0.18, 0.08))
      : Math.min(1, bbox.x + bbox.width * 0.72);

  const sx = Math.floor(x0 * bitmap.width);
  const sy = Math.floor(y0 * bitmap.height);
  const sw = Math.max(8, Math.floor((x1 - x0) * bitmap.width));
  const sh = Math.max(8, Math.floor((y1 - y0) * bitmap.height));

  const canvas = document.createElement("canvas");
  // Upscale tiny crops slightly for digit OCR without ballooning memory.
  const scale = sw < 60 ? 2 : 1;
  canvas.width = sw * scale;
  canvas.height = sh * scale;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) return "";
  try {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = false;
    context.drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_LINE,
      tessedit_char_whitelist:
        mode === "qty" ? "0123456789" : "0123456789$.,",
      preserve_interword_spaces: "1",
    });
    const result = await worker.recognize(canvas);
    return (result.data.text ?? "").trim();
  } finally {
    context.clearRect(0, 0, canvas.width, canvas.height);
    canvas.width = 0;
    canvas.height = 0;
  }
}

function sanitizeQty(raw: string): string | null {
  const digits = raw.replace(/[^\d]/g, "");
  if (!digits || digits.length > 4) return null;
  const value = Number(digits);
  if (!Number.isFinite(value) || value <= 0 || value > 9999) return null;
  return String(value);
}

function sanitizeMoney(raw: string): string | null {
  const cleaned = raw.replace(/[^\d.,]/g, "");
  if (!cleaned) return null;
  // Prefer xxx.xx forms; also accept integer dollar amounts.
  const match = cleaned.match(/(\d{1,3}(?:,\d{3})*(?:\.\d{2})?|\d{2,6}(?:\.\d{2})?)/);
  if (!match?.[1]) return null;
  return match[1];
}

/**
 * Append recovered qty/money tokens onto page text for lines that look incomplete.
 * Preserves original OCR text; recovered tokens are additive hints for the parser.
 */
export async function enrichPageWithNumericCellOcr(
  worker: Worker,
  bitmap: ImageBitmap,
  page: BrowserOcrPage,
): Promise<BrowserOcrPage> {
  if (!page.segments?.length || page.status !== "completed") return page;

  const additions: string[] = [];
  let retries = 0;

  for (const segment of page.segments) {
    if (retries >= MAX_NUMERIC_RETRIES) break;
    const text = segment.text?.trim() ?? "";
    const bbox = segment.bbox;
    if (!bbox || !looksLikeProductRow(text)) continue;

    let nextText = text;
    if (!hasLeadingQty(text)) {
      retries += 1;
      const raw = await recognizeCrop(worker, bitmap, bbox, "qty");
      const qty = sanitizeQty(raw);
      if (qty) {
        nextText = `${qty} ${nextText}`;
        additions.push(`qty:${qty}`);
      }
    }
    if (!hasMoneyToken(nextText)) {
      retries += 1;
      const raw = await recognizeCrop(worker, bitmap, bbox, "money");
      const money = sanitizeMoney(raw);
      if (money) {
        nextText = `${nextText} $${money}`;
        additions.push(`money:${money}`);
      }
    }
    if (nextText !== text) {
      segment.text = nextText;
    }
  }

  if (additions.length === 0) return page;

  const enrichedText = [
    page.text,
    "",
    // Parser-visible recovery hints (also keep original page text above).
    ...page.segments.map((segment) => segment.text).filter(Boolean),
  ].join("\n");

  return {
    ...page,
    text: enrichedText,
    segments: page.segments,
  };
}
