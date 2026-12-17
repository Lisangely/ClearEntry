/**
 * Coerce Postgres timestamps (epoch ms as number/bigint string, ISO, Date)
 * into ISO-8601. Never throws on Invalid Date.
 */
export function pgTimestampToIso(
  value: Date | number | string | null | undefined,
  fallback: string = new Date(0).toISOString(),
): string {
  if (value == null) return fallback;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? fallback : value.toISOString();
  }
  if (typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
  }
  const trimmed = String(value).trim();
  if (/^-?\d+$/.test(trimmed)) {
    const date = new Date(Number(trimmed));
    return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
  }
  const date = new Date(trimmed);
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
}

export function pgTimestampToIsoOrNull(
  value: Date | number | string | null | undefined,
): string | null {
  if (value == null) return null;
  const iso = pgTimestampToIso(value, "");
  return iso || null;
}
