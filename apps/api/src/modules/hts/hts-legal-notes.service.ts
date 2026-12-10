import type { GriRuleCode } from "@clearentry/shared";
import { and, eq, or, like } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { isPostgresProvider } from "../../database/postgres/pool";
import { htsCodes, htsLegalNotes } from "../../database/schema";
import {
  reconstructHierarchy,
  type HtsIndexRow,
  buildHtsIndexRow,
} from "./hts-matching";
import {
  listHtsCodesByNormalizedPrefixPostgres,
  listHtsLegalNotesPostgres,
} from "./hts-satellites.postgres";

export interface GriConsideration {
  rule: GriRuleCode;
  title: string;
  relevantFacts: string[];
  supportingHtsText: string[];
  potentialConflicts: string[];
  missingInformation: string[];
  reviewExplanation: string;
  requiresManualReview: boolean;
}

const GRI_FRAMEWORK: Array<{
  rule: GriRuleCode;
  title: string;
  guidance: string;
}> = [
  {
    rule: "GRI1",
    title: "Terms of the headings and relative section/chapter notes",
    guidance:
      "Classification is determined according to the terms of the headings and any relative section or chapter notes.",
  },
  {
    rule: "GRI2",
    title: "Incomplete/unfinished articles; mixtures and combinations",
    guidance:
      "Consider whether the good is incomplete/unfinished or a mixture/combination referenced by heading terms.",
  },
  {
    rule: "GRI3",
    title: "Competing headings — specificity / essential character",
    guidance:
      "When goods are classifiable under two or more headings, compare specificity and essential character with human legal review.",
  },
  {
    rule: "GRI4",
    title: "Most akin goods",
    guidance:
      "Goods that cannot be classified under GRI 1–3 may be classified under the heading appropriate to goods to which they are most akin.",
  },
  {
    rule: "GRI5",
    title: "Cases, containers, and packing materials",
    guidance:
      "Special provisions may apply to cases/containers presented with articles and to packing materials.",
  },
  {
    rule: "GRI6",
    title: "Subheading comparison at the same level",
    guidance:
      "Classification in subheadings is determined according to the terms of those subheadings and related notes, mutatis mutandis.",
  },
];

export function createHtsLegalNotesService(options?: { database?: Database }) {
  const database = options?.database ?? defaultDb;

  return {
    async getLegalContext(htsCode: string, editionId?: string) {
      const normalized = htsCode.replace(/\D/g, "");
      const chapter = normalized.slice(0, 2);
      const heading = normalized.slice(0, 4);

      let indexRows: HtsIndexRow[] = [];
      let notes: Array<{
        id: string;
        noteType: string;
        chapterOrSection: string;
        noteReference: string | null;
        officialText: string;
        sourceReference: string | null;
      }> = [];

      if (isPostgresProvider()) {
        const codeRows = await listHtsCodesByNormalizedPrefixPostgres({
          normalizedPrefix: normalized,
          editionId,
          limit: 50,
        });
        indexRows = codeRows.map((row) =>
          buildHtsIndexRow({
            id: row.id,
            htsCode: row.htsCode,
            normalizedCode: row.normalizedCode,
            parentCode: row.parentCode,
            description: row.description,
            classificationLevel: row.classificationLevel,
            generalRate: row.generalRate,
            specialRate: row.specialRate,
          }),
        );
        notes = await listHtsLegalNotesPostgres({
          chapter,
          heading,
          editionId,
          limit: 50,
        });
      } else {
        const codeFilters = [like(htsCodes.normalizedCode, `${normalized}%`)];
        if (editionId) {
          codeFilters.push(eq(htsCodes.editionId, editionId));
        }

        const codeRows = await database
          .select()
          .from(htsCodes)
          .where(and(...codeFilters))
          .limit(50);

        indexRows = codeRows.map((row) =>
          buildHtsIndexRow({
            id: row.id,
            htsCode: row.htsCode,
            normalizedCode: row.normalizedCode,
            parentCode: row.parentCode,
            description: row.description,
            classificationLevel: row.classificationLevel,
            generalRate: row.generalRate,
            specialRate: row.specialRate,
          }),
        );

        const noteFilters = [
          or(
            eq(htsLegalNotes.chapterOrSection, chapter),
            eq(htsLegalNotes.chapterOrSection, heading),
            like(htsLegalNotes.chapterOrSection, `${chapter}%`),
          ),
        ];
        if (editionId) {
          noteFilters.push(eq(htsLegalNotes.htsEditionId, editionId));
        }

        const noteRows = await database
          .select()
          .from(htsLegalNotes)
          .where(and(...noteFilters))
          .limit(50);
        notes = noteRows.map((note) => ({
          id: note.id,
          noteType: note.noteType,
          chapterOrSection: note.chapterOrSection,
          noteReference: note.noteReference,
          officialText: note.officialText,
          sourceReference: note.sourceReference,
        }));
      }

      const byNormalized = new Map<string, HtsIndexRow>();
      for (const built of indexRows) {
        byNormalized.set(built.normalizedCode, built);
      }

      const primary =
        indexRows.find((row) => row.normalizedCode === normalized) ??
        indexRows[0] ??
        null;

      const hierarchy = primary
        ? reconstructHierarchy(primary, byNormalized)
        : null;

      const notesAvailable = notes.length > 0;

      return {
        data: {
          htsCode,
          normalizedCode: normalized,
          hierarchy,
          headingTerms: primary
            ? {
                code: primary.htsCode,
                description: primary.description,
                classificationLevel: primary.classificationLevel,
              }
            : null,
          legalNotes: notes,
          legalNotesAvailable: notesAvailable,
          legalNotesMessage: notesAvailable
            ? null
            : "Official legal notes not available locally.",
          officialSourceUrl: "https://hts.usitc.gov/",
          griConsiderations: buildGriConsiderations({
            hierarchy,
            productHints: [],
          }),
        },
      };
    },
  };
}

export function buildGriConsiderations(input: {
  hierarchy: string | null;
  productHints: string[];
}): GriConsideration[] {
  return GRI_FRAMEWORK.map((item) => {
    const supporting: string[] = [];
    if (input.hierarchy) {
      supporting.push(`Hierarchy under review: ${input.hierarchy}`);
    }
    if (input.productHints.length) {
      supporting.push(`Product facts: ${input.productHints.join("; ")}`);
    }

    return {
      rule: item.rule,
      title: item.title,
      relevantFacts: input.productHints,
      supportingHtsText: supporting,
      potentialConflicts: [],
      missingInformation: input.hierarchy
        ? []
        : ["Complete hierarchical HTS context"],
      reviewExplanation: `${item.guidance} Manual Classification Review Required for legal conclusions.`,
      requiresManualReview: true,
    };
  });
}

export const htsLegalNotesService = createHtsLegalNotesService();
