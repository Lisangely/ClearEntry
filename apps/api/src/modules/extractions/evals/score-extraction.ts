export interface GoldenFields {
  [field: string]: string | number | null;
}

export interface FieldScore {
  field: string;
  expected: string | number | null;
  actual: string | number | null;
  hit: boolean;
}

export interface ExtractionScoreSummary {
  fieldPrecision: number;
  fieldRecall: number;
  missingFieldRate: number;
  hits: number;
  expectedCount: number;
  predictedNonNull: number;
  fields: FieldScore[];
}

function normalizeComparable(value: string | number | null | undefined) {
  if (value == null) return null;
  if (typeof value === "number") return value;
  return String(value).trim().toLowerCase().replace(/\s+/g, " ");
}

export function scoreFields(input: {
  expected: GoldenFields;
  actual: GoldenFields;
}): ExtractionScoreSummary {
  const fields: FieldScore[] = [];
  let hits = 0;
  let expectedCount = 0;
  let predictedNonNull = 0;

  for (const [field, expected] of Object.entries(input.expected)) {
    if (expected == null || expected === "") continue;
    expectedCount += 1;
    const actual = input.actual[field] ?? null;
    if (actual != null && actual !== "") predictedNonNull += 1;
    const expNorm = normalizeComparable(expected);
    const actNorm = normalizeComparable(actual);
    const hit =
      expNorm != null &&
      actNorm != null &&
      (expNorm === actNorm ||
        (typeof expNorm === "string" &&
          typeof actNorm === "string" &&
          (actNorm.includes(expNorm) || expNorm.includes(actNorm))));
    if (hit) hits += 1;
    fields.push({ field, expected, actual, hit });
  }

  const fieldRecall = expectedCount === 0 ? 1 : hits / expectedCount;
  const fieldPrecision =
    predictedNonNull === 0 ? (expectedCount === 0 ? 1 : 0) : hits / predictedNonNull;
  const missingFieldRate =
    expectedCount === 0 ? 0 : (expectedCount - hits) / expectedCount;

  return {
    fieldPrecision,
    fieldRecall,
    missingFieldRate,
    hits,
    expectedCount,
    predictedNonNull,
    fields,
  };
}
