import {
  submitClarificationAnswersSchema,
  type ClarificationQuestion,
  type ProductClassificationAttributes,
  type SubmitClarificationAnswersInput,
} from "@clearentry/shared";
import { and, desc, eq } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import { isPostgresProvider } from "../../database/postgres/pool";
import {
  classificationAnswers,
  classificationQuestions,
  productClassificationAttributes,
  products,
} from "../../database/schema";
import { HttpError } from "../../lib/http-error";
import { parseOrThrow } from "../../lib/parse";
import type { ProductUnderstanding } from "./product-understanding";
import type { ScoredHtsCandidate } from "./hts-matching";
import {
  getClarificationQuestionPostgres,
  insertClarificationAnswerPostgres,
  insertClarificationQuestionsPostgres,
  listClarificationQuestionsForProductPostgres,
  loadProductPostgres,
  markClarificationQuestionAnsweredPostgres,
  markPendingClarificationQuestionsOutdatedPostgres,
} from "./hts-satellites.postgres";
import { saveClassificationAttributesPostgres } from "./hts-recommendation.postgres";

function parseJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

type QuestionTemplate = {
  attributeKey: string;
  question: string;
  explanation: string;
  answerOptions: string[];
  allowFreeText: boolean;
  priority: number;
  applies: (input: {
    understanding: ProductUnderstanding;
    attributes: ProductClassificationAttributes;
    candidates: ScoredHtsCandidate[];
  }) => boolean;
  relatedCodes: (candidates: ScoredHtsCandidate[]) => string[];
};

const TEMPLATES: QuestionTemplate[] = [
  {
    attributeKey: "kitContents",
    question: "What items are included in the kit?",
    explanation:
      "Sets and kits cannot be researched against a credible HTS heading until the included articles are known. Do not invent contents.",
    answerOptions: [],
    allowFreeText: true,
    priority: 120,
    applies: ({ understanding, attributes }) =>
      Boolean(understanding.isKitOrSet) &&
      !(attributes.notes ?? "").match(/includes?:|contents?:|components?:/i),
    relatedCodes: (candidates) =>
      candidates.slice(0, 4).map((c) => c.row.htsCode),
  },
  {
    attributeKey: "kitProductType",
    question:
      "Is it primarily intended as a toy, costume, science activity, or another type of product?",
    explanation:
      "Commercial starter kits are ambiguous; product type must be clarified before any heading can be recommended.",
    answerOptions: [
      "toy / play activity",
      "costume / dress-up",
      "science / educational activity",
      "tool / repair assortment",
      "other / unknown",
    ],
    allowFreeText: true,
    priority: 115,
    applies: ({ understanding, attributes }) =>
      Boolean(understanding.isKitOrSet) && !attributes.productType?.trim(),
    relatedCodes: (candidates) =>
      candidates.slice(0, 4).map((c) => c.row.htsCode),
  },
  {
    attributeKey: "intendedUse",
    question: "What is the primary purpose of the kit?",
    explanation:
      "Principal use guides whether set/composite research paths are relevant; GRI 3 is not applied automatically.",
    answerOptions: [],
    allowFreeText: true,
    priority: 110,
    applies: ({ understanding, attributes }) =>
      Boolean(understanding.isKitOrSet) && !attributes.intendedUse?.trim(),
    relatedCodes: (candidates) =>
      candidates.slice(0, 4).map((c) => c.row.htsCode),
  },
  {
    attributeKey: "material",
    question: "What materials are the main components made from?",
    explanation:
      "Material of principal components is often decisive once kit contents are known.",
    answerOptions: [
      "plastic",
      "silicone",
      "textile",
      "leather",
      "steel",
      "aluminum",
      "mixed / unknown",
    ],
    allowFreeText: true,
    priority: 105,
    applies: ({ attributes, understanding }) =>
      Boolean(understanding.isKitOrSet) &&
      !attributes.material?.trim() &&
      !understanding.explicitMaterial,
    relatedCodes: (candidates) =>
      candidates.slice(0, 4).map((c) => c.row.htsCode),
  },
  {
    attributeKey: "isCompleteUnit",
    question: "Is it sold as one retail set packaged together?",
    explanation:
      "Whether articles are put up together for retail sale is relevant to set classification research.",
    answerOptions: ["yes — one retail set", "no — separate articles", "unknown"],
    allowFreeText: false,
    priority: 102,
    applies: ({ understanding, attributes }) =>
      Boolean(understanding.isKitOrSet) && attributes.isCompleteUnit == null,
    relatedCodes: (candidates) =>
      candidates.slice(0, 4).map((c) => c.row.htsCode),
  },
  {
    attributeKey: "material",
    question: "What is the primary material?",
    explanation:
      "Material often distinguishes plastics articles (ch. 39), textile/leather cases (4202), and metal supports.",
    answerOptions: [
      "plastic",
      "silicone",
      "textile",
      "leather",
      "steel",
      "aluminum",
      "mixed / unknown",
    ],
    allowFreeText: true,
    priority: 100,
    applies: ({ attributes, understanding, candidates }) =>
      !understanding.isKitOrSet &&
      !attributes.material?.trim() &&
      !understanding.explicitMaterial &&
      candidates.length > 0,
    relatedCodes: (candidates) =>
      candidates.slice(0, 6).map((c) => c.row.htsCode),
  },
  {
    attributeKey: "intendedUse",
    question:
      "Is the product a fitted protective cover or a carrying/storage case?",
    explanation:
      "Fitted protective covers and travel/storage cases are researched under different tariff paths (e.g. residual plastics vs heading 4202).",
    answerOptions: [
      "fitted protective cover",
      "carrying / storage case",
      "both / unclear",
    ],
    allowFreeText: true,
    priority: 95,
    applies: ({ understanding, attributes, candidates }) =>
      understanding.categories.includes("protective_cases_and_covers") &&
      !attributes.intendedUse?.trim() &&
      candidates.some(
        (c) =>
          c.row.normalizedCode.startsWith("3926") ||
          c.row.normalizedCode.startsWith("4202"),
      ),
    relatedCodes: (candidates) =>
      candidates
        .filter(
          (c) =>
            c.row.normalizedCode.startsWith("3926") ||
            c.row.normalizedCode.startsWith("4202"),
        )
        .slice(0, 6)
        .map((c) => c.row.htsCode),
  },
  {
    attributeKey: "construction",
    question: "Is the product rigid, flexible, or composed of multiple materials?",
    explanation:
      "Construction details help separate sheeting/plastic covers from structured containers and multi-material cases.",
    answerOptions: ["rigid", "flexible", "multi-material", "unknown"],
    allowFreeText: true,
    priority: 80,
    applies: ({ understanding, attributes }) =>
      understanding.categories.includes("protective_cases_and_covers") &&
      !(attributes.notes ?? "").match(/rigid|flexible|construction/i),
    relatedCodes: (candidates) =>
      candidates.slice(0, 4).map((c) => c.row.htsCode),
  },
  {
    attributeKey: "constructionDetails",
    question:
      "Is it designed primarily to remain attached during use or to transport the device?",
    explanation:
      "Principal function (protection in use vs transport) is a common CBP distinction for covers and cases.",
    answerOptions: [
      "remain attached during use",
      "transport / storage",
      "both / unclear",
    ],
    allowFreeText: true,
    priority: 85,
    applies: ({ understanding, attributes }) =>
      understanding.categories.includes("protective_cases_and_covers") &&
      !attributes.intendedUse?.trim(),
    relatedCodes: (candidates) =>
      candidates.slice(0, 4).map((c) => c.row.htsCode),
  },
  {
    attributeKey: "isCompleteUnit",
    question: "Is it a complete support/unit or a replacement component/part?",
    explanation:
      "HTS often separates complete articles from parts and accessories.",
    answerOptions: ["complete unit", "part / replacement component", "unknown"],
    allowFreeText: false,
    priority: 90,
    applies: ({ understanding, attributes }) =>
      (understanding.categories.includes("furniture_and_supports") ||
        understanding.categories.includes("mechanical_components")) &&
      attributes.isCompleteUnit == null,
    relatedCodes: (candidates) =>
      candidates.slice(0, 5).map((c) => c.row.htsCode),
  },
  {
    attributeKey: "intendedUse",
    question: "Is it designed to attach to a desk, wall, or vehicle?",
    explanation:
      "Mounting location helps distinguish furniture fittings, vehicle accessories, and other supports.",
    answerOptions: ["desk", "wall", "vehicle", "other / unknown"],
    allowFreeText: true,
    priority: 75,
    applies: ({ understanding, attributes }) =>
      understanding.categories.includes("furniture_and_supports") &&
      !attributes.intendedUse?.trim(),
    relatedCodes: (candidates) =>
      candidates.slice(0, 4).map((c) => c.row.htsCode),
  },
  {
    attributeKey: "capacity",
    question: "What is the capacity (for example in liters or milliliters)?",
    explanation:
      "Some vessel provisions split by capacity ranges.",
    answerOptions: [],
    allowFreeText: true,
    priority: 70,
    applies: ({ understanding, attributes }) =>
      understanding.categories.includes("containers_and_vessels") &&
      attributes.capacityLiters == null &&
      !attributes.capacityRaw?.trim(),
    relatedCodes: (candidates) =>
      candidates
        .filter((c) => /capacity|liter|litre|ml/i.test(c.hierarchicalDescription))
        .slice(0, 5)
        .map((c) => c.row.htsCode),
  },
  {
    attributeKey: "powerRating",
    question: "What is the electrical power rating (voltage/watts/kW)?",
    explanation:
      "Electrical machine provisions often depend on output characteristics.",
    answerOptions: [],
    allowFreeText: true,
    priority: 70,
    applies: ({ understanding, attributes }) =>
      understanding.categories.includes("industrial_equipment") &&
      !attributes.powerRating?.trim(),
    relatedCodes: (candidates) =>
      candidates
        .filter((c) => /output|watt|kw|motor|pump/i.test(c.hierarchicalDescription))
        .slice(0, 5)
        .map((c) => c.row.htsCode),
  },
];

/**
 * Candidate-aware clarification questions — only asks what distinguishes remaining
 * plausible HTS research candidates. Does not invent product facts.
 */
export function generateClarificationQuestions(input: {
  productId: string;
  recommendationRunId?: string | null;
  understanding: ProductUnderstanding;
  attributes: ProductClassificationAttributes;
  candidates: ScoredHtsCandidate[];
}): Omit<ClarificationQuestion, "id" | "status">[] {
  const generated: Omit<ClarificationQuestion, "id" | "status">[] = [];
  for (const template of TEMPLATES) {
    if (!template.applies(input)) continue;
    const related = template.relatedCodes(input.candidates);
    // Kit/unknown products may have zero candidates — still ask clarifying questions.
    if (
      related.length === 0 &&
      input.candidates.length === 0 &&
      !input.understanding.isKitOrSet &&
      !input.understanding.categories.includes("unknown")
    ) {
      continue;
    }
    generated.push({
      productId: input.productId,
      recommendationRunId: input.recommendationRunId ?? null,
      question: template.question,
      attributeKey: template.attributeKey,
      explanation: template.explanation,
      relatedCandidateCodes: related,
      answerOptions: template.answerOptions,
      allowFreeText: template.allowFreeText,
      priority: template.priority,
    });
  }
  return generated
    .sort((a, b) => b.priority - a.priority)
    .slice(0, 6);
}

export function mapAnswerToAttributePatch(
  attributeKey: string,
  answerValue: string,
): Partial<ProductClassificationAttributes> & { construction?: string } {
  const value = answerValue.trim();
  switch (attributeKey) {
    case "material":
      return { material: value };
    case "intendedUse":
    case "constructionDetails":
      return { intendedUse: value };
    case "capacity":
      return { capacityRaw: value };
    case "powerRating":
      return { powerRating: value };
    case "isCompleteUnit":
      return {
        isCompleteUnit: /complete/i.test(value)
          ? true
          : /part|replacement/i.test(value)
            ? false
            : null,
      };
    case "construction":
      return { notes: `Construction: ${value}` };
    case "kitContents":
      return { notes: `Kit contents: ${value}` };
    case "kitProductType":
      return { productType: value };
    default:
      return { notes: `${attributeKey}: ${value}` };
  }
}

export function createClarificationQuestionsService(options?: {
  database?: Database;
}) {
  const database = options?.database ?? defaultDb;

  return {
    generateClarificationQuestions,

    async persistQuestions(
      productId: string,
      recommendationRunId: string | null,
      drafts: Omit<ClarificationQuestion, "id" | "status">[],
    ) {
      const now = new Date();
      const created: ClarificationQuestion[] = [];
      const payloads = drafts.map((draft) => {
        const id = createId();
        created.push({
          id,
          ...draft,
          status: "pending",
        });
        return {
          id,
          productId,
          recommendationRunId,
          question: draft.question,
          attributeKey: draft.attributeKey,
          explanation: draft.explanation,
          relatedCandidateCodesJson: JSON.stringify(
            draft.relatedCandidateCodes,
          ),
          answerOptionsJson: JSON.stringify(draft.answerOptions),
          allowFreeText: draft.allowFreeText,
          priority: draft.priority,
          createdAt: now,
        };
      });

      if (isPostgresProvider()) {
        await markPendingClarificationQuestionsOutdatedPostgres(productId);
        await insertClarificationQuestionsPostgres(payloads);
        return created;
      }

      await database
        .update(classificationQuestions)
        .set({ status: "outdated" })
        .where(
          and(
            eq(classificationQuestions.productId, productId),
            eq(classificationQuestions.status, "pending"),
          ),
        );

      for (const payload of payloads) {
        await database.insert(classificationQuestions).values({
          ...payload,
          status: "pending",
        });
      }
      return created;
    },

    async listForProduct(productId: string) {
      if (isPostgresProvider()) {
        return {
          data: await listClarificationQuestionsForProductPostgres(productId),
        };
      }
      const rows = await database
        .select()
        .from(classificationQuestions)
        .where(eq(classificationQuestions.productId, productId))
        .orderBy(desc(classificationQuestions.priority));
      return {
        data: rows.map((row) => ({
          id: row.id,
          productId: row.productId,
          recommendationRunId: row.recommendationRunId,
          question: row.question,
          attributeKey: row.attributeKey,
          explanation: row.explanation,
          relatedCandidateCodes: parseJsonArray(row.relatedCandidateCodesJson),
          answerOptions: parseJsonArray(row.answerOptionsJson),
          allowFreeText: Boolean(row.allowFreeText),
          status: row.status,
          priority: row.priority,
        })),
      };
    },

    async submitAnswers(
      productId: string,
      rawInput: SubmitClarificationAnswersInput,
    ) {
      if (isPostgresProvider()) {
        await loadProductPostgres(productId);
      } else {
        const productRows = await database
          .select()
          .from(products)
          .where(eq(products.id, productId))
          .limit(1);
        if (!productRows[0]) throw new HttpError(404, "Product not found");
      }

      const input = parseOrThrow(
        submitClarificationAnswersSchema.safeParse(rawInput),
      );
      const now = new Date();
      let attributePatch: ProductClassificationAttributes = {};

      for (const answer of input.answers) {
        if (isPostgresProvider()) {
          const question = await getClarificationQuestionPostgres(
            answer.questionId,
          );
          if (!question || question.productId !== productId) {
            throw new HttpError(404, `Question ${answer.questionId} not found`);
          }
          await insertClarificationAnswerPostgres({
            id: createId(),
            questionId: answer.questionId,
            productId,
            answerValue: answer.answerValue.trim(),
            answerSource: answer.answerSource ?? "user",
            answeredAt: now,
          });
          await markClarificationQuestionAnsweredPostgres(answer.questionId);
          attributePatch = {
            ...attributePatch,
            ...mapAnswerToAttributePatch(
              question.attributeKey,
              answer.answerValue,
            ),
          };
          continue;
        }

        const questionRows = await database
          .select()
          .from(classificationQuestions)
          .where(eq(classificationQuestions.id, answer.questionId))
          .limit(1);
        const question = questionRows[0];
        if (!question || question.productId !== productId) {
          throw new HttpError(404, `Question ${answer.questionId} not found`);
        }

        await database.insert(classificationAnswers).values({
          id: createId(),
          questionId: answer.questionId,
          productId,
          answerValue: answer.answerValue.trim(),
          answerSource: answer.answerSource ?? "user",
          answeredAt: now,
        });
        await database
          .update(classificationQuestions)
          .set({ status: "answered" })
          .where(eq(classificationQuestions.id, answer.questionId));

        attributePatch = {
          ...attributePatch,
          ...mapAnswerToAttributePatch(
            question.attributeKey,
            answer.answerValue,
          ),
        };
      }

      if (isPostgresProvider()) {
        const merged = await saveClassificationAttributesPostgres(
          productId,
          attributePatch,
        );
        return {
          data: {
            productId,
            updatedAttributes: merged,
            answeredCount: input.answers.length,
            rerunRecommendations: input.rerunRecommendations !== false,
          },
        };
      }

      const existingAttrs = await database
        .select()
        .from(productClassificationAttributes)
        .where(eq(productClassificationAttributes.productId, productId))
        .limit(1);
      let previous: ProductClassificationAttributes = {};
      if (existingAttrs[0]) {
        try {
          previous = JSON.parse(
            existingAttrs[0].attributesJson,
          ) as ProductClassificationAttributes;
        } catch {
          previous = {};
        }
      }
      const merged = { ...previous, ...attributePatch };
      if (existingAttrs[0]) {
        await database
          .update(productClassificationAttributes)
          .set({
            attributesJson: JSON.stringify(merged),
            updatedAt: now,
          })
          .where(eq(productClassificationAttributes.productId, productId));
      } else {
        await database.insert(productClassificationAttributes).values({
          productId,
          attributesJson: JSON.stringify(merged),
          updatedAt: now,
        });
      }

      return {
        data: {
          productId,
          updatedAttributes: merged,
          answeredCount: input.answers.length,
          rerunRecommendations: input.rerunRecommendations !== false,
        },
      };
    },
  };
}

export const clarificationQuestionsService =
  createClarificationQuestionsService();
