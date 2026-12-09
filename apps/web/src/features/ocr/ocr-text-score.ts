const LIQUIDATION_PRODUCT_HINT =
  /\b(DOCKING(?:\s+STATION)?|HARD(?:\s*DRIVE)?|MONITOR|KEYBOARD|LAPTOP|MEMORY|HEADSET|ADAPTER|BATTERY|DESKTOP|STYLUS|TONER|TRANSCEIVER|WALL(?:\s*MOUNT)?|INVERTER|PRINTER|TABLET|UPS)\b/gi;

/** Heuristic score for choosing among browser OCR PSM attempts. */
export function scoreUsableOcrText(text: string): number {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (!trimmed) return 0;
  const alnum = (trimmed.match(/[A-Za-z0-9]/g) ?? []).length;
  const digits = (trimmed.match(/\d/g) ?? []).length;
  const money = (trimmed.match(/\$[\d,]+(?:\.\d{2})?/g) ?? []).length;
  const moneyLoose = (trimmed.match(/\b\d{1,4}[.,]\d{2}\b/g) ?? []).length;
  const hts = (trimmed.match(/\b\d{4}\.\d{2}\.\d{2,4}\b/g) ?? []).length;
  const htsLoose = (trimmed.match(/\b\d{8,10}\b/g) ?? []).length;
  const products = (trimmed.match(LIQUIDATION_PRODUCT_HINT) ?? []).length;
  const coo = (trimmed.match(/\b(?:CN|PH|VN|MX|TW|TH|MY|US|KR|JP)\b/g) ?? [])
    .length;
  // Prefer readable schedule tokens over long alnum garbage from wrong PSM.
  return (
    Math.min(alnum, 400) +
    digits * 3 +
    money * 40 +
    moneyLoose * 15 +
    hts * 50 +
    htsLoose * 12 +
    products * 55 +
    coo * 8
  );
}
