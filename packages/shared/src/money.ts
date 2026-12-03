/** ClearEntry stores money as integer minor units (e.g. cents for USD). */

export const MONEY_SCALE = 100;

/** Convert a major-unit number to minor units with banker's-free half-up rounding. */
export function toMinorUnits(majorAmount: number): number {
  if (!Number.isFinite(majorAmount)) {
    return 0;
  }
  return Math.round(majorAmount * MONEY_SCALE);
}

export function fromMinorUnits(minorAmount: number): number {
  return minorAmount / MONEY_SCALE;
}

/**
 * Parse a user/extraction money string into minor units.
 * Returns null when the value is empty or not a valid decimal amount.
 */
export function parseMajorAmountToMinor(value: string | number | null | undefined): number | null {
  if (value == null) {
    return null;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return null;
    }
    return toMinorUnits(value);
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const normalized = trimmed
    .replace(/[^\d,.\-]/g, "")
    .replace(/,(?=\d{3}(\D|$))/g, "")
    .replace(",", ".");

  if (!/^-?\d+(\.\d+)?$/.test(normalized)) {
    return null;
  }

  const [wholePart, fractionPart = ""] = normalized.split(".");
  const sign = wholePart!.startsWith("-") ? -1 : 1;
  const whole = wholePart!.replace("-", "") || "0";
  const fraction = `${fractionPart}00`.slice(0, 2);
  const minor = Number(whole) * MONEY_SCALE + Number(fraction.padEnd(2, "0"));
  if (!Number.isFinite(minor)) {
    return null;
  }
  return sign * minor;
}

/** Line total in minor units: quantity × unit price (minor), rounded to nearest minor unit. */
export function lineTotalMinor(
  quantity: number,
  unitPriceMinor: number,
): number {
  if (!Number.isFinite(quantity) || !Number.isFinite(unitPriceMinor)) {
    return 0;
  }
  return Math.round(quantity * unitPriceMinor);
}

export function sumMinor(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

export function formatMinorAsCurrency(
  minorAmount: number,
  currency: string,
): string {
  const major = fromMinorUnits(minorAmount);
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(major);
  } catch {
    return `${currency} ${major.toFixed(2)}`;
  }
}
