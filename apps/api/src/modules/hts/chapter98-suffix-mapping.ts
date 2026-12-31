import { normalizeHtsCode } from "@clearentry/shared";
import type { Chapter98MappingCandidate } from "@clearentry/shared";

export const CHAPTER98_MAPPING_RULE_VERSION = "chapter98-catalog-suffix-v1";

export interface Chapter98CatalogLine {
  htsCode: string;
  normalizedCode: string;
  description: string;
  statisticalSuffix: string | null;
  classificationLevel: string;
  indent: number | null;
}

export interface Chapter98Coverage {
  chapters: number[];
  headings: string[];
  subheadings: string[];
  isOther: boolean;
  circumstance: "temporary_use" | "repair_reexport" | null;
}

export interface Chapter98MappingInput {
  regularHtsCode: string | null | undefined;
  returnReason?: string | null;
  returnedGoodsStatus?: string | null;
  catalogLines: Chapter98CatalogLine[];
}

export interface Chapter98MappingResult {
  regularHtsNormalized: string | null;
  proposed: Chapter98MappingCandidate | null;
  alternatives: Chapter98MappingCandidate[];
  unresolved: string[];
  usedLastTwoDigitCopy: false;
}

function digitsOnly(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

function headingOf(normalized: string): string {
  return normalized.slice(0, 4);
}

function chapterOf(normalized: string): number | null {
  if (normalized.length < 2) return null;
  const chapter = Number(normalized.slice(0, 2));
  return Number.isFinite(chapter) ? chapter : null;
}

function parseDottedCodes(text: string): string[] {
  const matches = text.match(/\d{4}(?:\.\d{2}){0,3}/g) ?? [];
  return matches.map((item) => item.replace(/\./g, ""));
}

export function parseChapter98Coverage(description: string): Chapter98Coverage {
  const text = description.trim();
  const lower = text.toLowerCase();
  const circumstance = /temporary use abroad/.test(lower)
    ? "temporary_use"
    : /repair, alteration, processing/.test(lower)
      ? "repair_reexport"
      : null;

  const chapters = [
    ...text.matchAll(/\bchapters?\s+(\d{1,2}(?:\s*(?:,|or|and)\s*\d{1,2})*)/gi),
  ].flatMap((match) =>
    (match[1] ?? "")
      .split(/\s*(?:,|or|and)\s*/i)
      .map((part) => Number(part))
      .filter((value) => Number.isFinite(value)),
  );

  const headingChunks = [
    ...text.matchAll(
      /\bheadings?\s+([0-9.,\sorand]+?)(?=\s+or\s+subheadings?|\s+or\s+chapters?|$)/gi,
    ),
  ];
  const headingCodes = headingChunks.flatMap((match) =>
    parseDottedCodes(match[1] ?? ""),
  );
  // Official Chapter 98 lines sometimes list 6-digit provisions under "headings"
  // (for example 8407.10 and 8412.10). Those are prefix matches, not 4-digit headings.
  const headings = headingCodes.filter((code) => code.length === 4);
  const headingSubheadings = headingCodes.filter((code) => code.length >= 6);

  const subheadingChunks = [
    ...text.matchAll(/\bsubheadings?\s+([0-9.,\sorand]+)/gi),
  ];
  const subheadings = [
    ...subheadingChunks.flatMap((match) =>
      parseDottedCodes(match[1] ?? "").filter((code) => code.length >= 6),
    ),
    ...headingSubheadings,
  ];

  return {
    chapters: [...new Set(chapters)],
    headings: [...new Set(headings)],
    subheadings: [...new Set(subheadings)],
    isOther: /^other$/i.test(text),
    circumstance,
  };
}

function lineCandidate(
  line: Chapter98CatalogLine,
  evidence: string,
): Chapter98MappingCandidate {
  return {
    chapter98HtsCode: line.htsCode,
    officialDescription: line.description,
    statisticalSuffix: line.statisticalSuffix,
    mappingEvidence: evidence,
    indent: line.indent,
  };
}

function coverageMatches(
  coverage: Chapter98Coverage,
  regularNormalized: string,
): string | null {
  for (const subheading of coverage.subheadings) {
    if (regularNormalized.startsWith(subheading)) {
      return `regular HTS matches official subheading ${subheading}`;
    }
  }
  const heading = headingOf(regularNormalized);
  if (coverage.headings.includes(heading)) {
    return `regular HTS matches official heading ${heading}`;
  }
  const chapter = chapterOf(regularNormalized);
  if (chapter != null && coverage.chapters.includes(chapter)) {
    return `regular HTS matches official chapter ${chapter}`;
  }
  return null;
}

function statisticalLines(catalogLines: Chapter98CatalogLine[]) {
  return catalogLines
    .filter((line) => {
      const normalized = digitsOnly(line.normalizedCode || line.htsCode);
      return normalized.startsWith("98010010") && normalized.length === 10;
    })
    .sort((a, b) =>
      digitsOnly(a.normalizedCode).localeCompare(digitsOnly(b.normalizedCode)),
    );
}

/**
 * Residual "Other" lines are assigned from official catalog order and indent,
 * never from the last two digits of the regular HTS.
 */
function residualOtherLine(
  lines: Chapter98CatalogLine[],
  regularNormalized: string,
): { line: Chapter98CatalogLine; evidence: string } | null {
  const chapter = chapterOf(regularNormalized);
  if (chapter == null) return null;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const coverage = parseChapter98Coverage(line.description);
    if (!coverage.isOther) continue;
    const otherIndent = line.indent ?? 0;
    const groupChapters = new Set<number>();
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
      const member = lines[cursor]!;
      const memberCoverage = parseChapter98Coverage(member.description);
      if (memberCoverage.circumstance) break;
      if ((member.indent ?? 0) < otherIndent) break;
      if (memberCoverage.isOther) break;
      for (const value of memberCoverage.chapters) groupChapters.add(value);
      for (const heading of memberCoverage.headings) {
        groupChapters.add(Number(heading.slice(0, 2)));
      }
      for (const sub of memberCoverage.subheadings) {
        groupChapters.add(Number(sub.slice(0, 2)));
      }
    }
    if (groupChapters.has(chapter)) {
      return {
        line,
        evidence: `No specific official heading match; residual Other ${line.htsCode} covers remaining articles of chapter ${chapter} per active edition order.`,
      };
    }
  }

  const fallback = [...lines]
    .reverse()
    .find((line) => parseChapter98Coverage(line.description).isOther);
  if (!fallback) return null;
  return {
    line: fallback,
    evidence: `No specific official chapter/heading match; residual Other ${fallback.htsCode} from the active Chapter 98 schedule.`,
  };
}

function circumstanceMatch(
  lines: Chapter98CatalogLine[],
  input: Chapter98MappingInput,
): Chapter98CatalogLine | null {
  const reason = `${input.returnReason ?? ""} ${input.returnedGoodsStatus ?? ""}`.toLowerCase();
  if (/temporary.?use|intent to reimport/.test(reason)) {
    return (
      lines.find(
        (line) => parseChapter98Coverage(line.description).circumstance === "temporary_use",
      ) ?? null
    );
  }
  if (/repair|alteration|processing/.test(reason) && /reexport|re-export/.test(reason)) {
    return (
      lines.find(
        (line) =>
          parseChapter98Coverage(line.description).circumstance === "repair_reexport",
      ) ?? null
    );
  }
  return null;
}

export function mapRegularHtsToChapter98(
  input: Chapter98MappingInput,
): Chapter98MappingResult {
  const regularNormalized = digitsOnly(
    normalizeHtsCode(input.regularHtsCode ?? "") ?? input.regularHtsCode,
  );
  const lines = statisticalLines(input.catalogLines);
  const unresolved: string[] = [];

  if (!regularNormalized || regularNormalized.length < 4) {
    return {
      regularHtsNormalized: regularNormalized || null,
      proposed: null,
      alternatives: [],
      unresolved: ["Regular HTS is missing or incomplete; Chapter 98 mapping is not finalized."],
      usedLastTwoDigitCopy: false,
    };
  }

  if (lines.length === 0) {
    return {
      regularHtsNormalized: regularNormalized,
      proposed: null,
      alternatives: [],
      unresolved: [
        "Active HTS edition has no 9801.00.10 statistical lines. Import the official Chapter 98 catalog.",
      ],
      usedLastTwoDigitCopy: false,
    };
  }

  const circumstance = circumstanceMatch(lines, input);
  if (circumstance) {
    return {
      regularHtsNormalized: regularNormalized,
      proposed: lineCandidate(
        circumstance,
        `Return circumstance matches official description: ${circumstance.description}`,
      ),
      alternatives: [],
      unresolved,
      usedLastTwoDigitCopy: false,
    };
  }

  const specific: Chapter98MappingCandidate[] = [];
  for (const line of lines) {
    const coverage = parseChapter98Coverage(line.description);
    if (coverage.circumstance || coverage.isOther) continue;
    const evidence = coverageMatches(coverage, regularNormalized);
    if (evidence) {
      specific.push(lineCandidate(line, evidence));
    }
  }

  if (specific.length === 1) {
    return {
      regularHtsNormalized: regularNormalized,
      proposed: specific[0]!,
      alternatives: [],
      unresolved,
      usedLastTwoDigitCopy: false,
    };
  }

  if (specific.length > 1) {
    unresolved.push(
      "Multiple official Chapter 98 statistical lines match this regular HTS; review alternatives.",
    );
    return {
      regularHtsNormalized: regularNormalized,
      proposed: null,
      alternatives: specific,
      unresolved,
      usedLastTwoDigitCopy: false,
    };
  }

  const residual = residualOtherLine(lines, regularNormalized);
  if (residual) {
    return {
      regularHtsNormalized: regularNormalized,
      proposed: lineCandidate(residual.line, residual.evidence),
      alternatives: [],
      unresolved,
      usedLastTwoDigitCopy: false,
    };
  }

  unresolved.push("No official 9801.00.10 statistical suffix could be mapped from the active edition.");
  return {
    regularHtsNormalized: regularNormalized,
    proposed: null,
    alternatives: [],
    unresolved,
    usedLastTwoDigitCopy: false,
  };
}

export function copiedLastTwoDigitsWouldBeWrong(
  regularHtsCode: string,
  mappedChapter98: string,
): boolean {
  const regular = digitsOnly(regularHtsCode);
  const mapped = digitsOnly(mappedChapter98);
  if (regular.length < 2 || mapped.length !== 10) return false;
  const copied = `98010010${regular.slice(-2)}`;
  return copied !== mapped;
}
