/**
 * Divide two decimal quantities using scaled integers so values such as
 * 75/5, 7440/496, and 7515/501 stay exact when the quotient terminates.
 * Repeating quotients are rounded half-up to 6 decimal places.
 */
export function divideDecimal(numerator: number, denominator: number): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
    return null;
  }

  const left = toScaled(numerator);
  const right = toScaled(denominator);
  if (right.value === 0n) return null;

  const negative = left.value < 0n !== right.value < 0n;
  const dividend = left.value < 0n ? -left.value : left.value;
  const divisor = right.value < 0n ? -right.value : right.value;

  // Align scales, then keep 6 extra digits for a half-up decision.
  const extra = 6;
  const scaleDiff = right.scale - left.scale;
  let num = dividend;
  let den = divisor;
  if (scaleDiff > 0) num *= 10n ** BigInt(scaleDiff);
  if (scaleDiff < 0) den *= 10n ** BigInt(-scaleDiff);

  const scaled = num * 10n ** BigInt(extra);
  const quotient = scaled / den;
  const remainder = scaled % den;
  let rounded = quotient;
  if (remainder * 2n >= den) rounded += 1n;

  const digits = rounded.toString().padStart(extra + 1, "0");
  const whole = digits.slice(0, -extra) || "0";
  const fraction = digits.slice(-extra).replace(/0+$/, "");
  const text = fraction ? `${whole}.${fraction}` : whole;
  const value = Number(text);
  if (!Number.isFinite(value)) return null;
  return negative ? -value : value;
}

function toScaled(value: number): { value: bigint; scale: number } {
  const text = normalizeDecimal(value);
  const negative = text.startsWith("-");
  const unsigned = negative ? text.slice(1) : text;
  const [whole = "0", fraction = ""] = unsigned.split(".");
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, "") || "0";
  const scaled = BigInt(digits);
  return { value: negative ? -scaled : scaled, scale: fraction.length };
}

function normalizeDecimal(value: number): string {
  if (Number.isInteger(value)) return String(value);
  // Drop binary floating tails such as 10.199999999999999 → 10.2
  // while keeping source decimals that are already exact.
  const fixed = value.toFixed(10).replace(/0+$/, "").replace(/\.$/, "");
  return fixed === "-0" ? "0" : fixed;
}

/** Keep tariff codes as strings, including periods, leading zeros, and trailing zeros. */
export function preserveHtsCode(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  return trimmed;
}

/** Punctuation-free lookup form. Does not replace the original document string. */
export function lookupHtsCode(value: string | null | undefined): string | null {
  if (value == null) return null;
  const lookup = String(value).replace(/[^0-9A-Za-z]/g, "");
  return lookup || null;
}

/** Six digits are HS. Eight or ten digits are a full US HTS code. */
export function documentHtsKind(
  value: string | null | undefined,
): "hs" | "hts" | "other" | null {
  if (value == null || !String(value).trim()) return null;
  const digits = String(value).replace(/\D/g, "");
  if (digits.length === 6) return "hs";
  if (digits.length === 8 || digits.length === 10) return "hts";
  return "other";
}
