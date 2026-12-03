/**
 * Critical regression: "Astronaut Starter Kit" must not recommend
 * engine starters (8511), fungicide kits (9902), or clinical placebos (3006).
 *
 * Root cause: commercial "starter kit" was treated as product identity,
 * so bare "starter" / "kit" tokens survived into recommendations.
 */
import { describe, expect, it } from "vitest";
import {
  buildHtsIndexRow,
  rankHtsCandidates,
  type HtsIndexRow,
} from "./hts-matching";
import { understandProduct } from "./product-understanding";
import { generateClarificationQuestions } from "./clarification-questions.service";

function row(
  code: string,
  description: string,
  level = "tariff_line",
  parent: string | null = null,
): HtsIndexRow {
  return buildHtsIndexRow({
    id: `id-${code}`,
    htsCode: code,
    normalizedCode: code.replace(/\./g, ""),
    parentCode: parent,
    description,
    classificationLevel: level,
    generalRate: "Free",
    specialRate: null,
  });
}

/** Minimal adversarial index containing the known false positives + distractors. */
function astronautBugIndex(): {
  rows: HtsIndexRow[];
  byNormalized: Map<string, HtsIndexRow>;
} {
  const rows = [
    row(
      "8511",
      "Electrical ignition or starting equipment of a kind used for spark-ignition or compression-ignition internal combustion engines",
      "heading",
    ),
    row(
      "8511.40.00.00",
      "Starter motors and dual purpose starter-generators",
      "tariff_line",
      "8511.40",
    ),
    row(
      "8511.40",
      "Starter motors and dual purpose starter-generators",
      "subheading",
      "8511",
    ),
    row(
      "8533.40.80.40",
      "Motor starters and motor controllers",
      "statistical",
      "8533.40.80",
    ),
    row(
      "9902.09.83",
      "Fungicide kit containing formulated fungicidal preparations",
      "tariff_line",
    ),
    row(
      "3006.93",
      "Placebos and blinded clinical trial kits for a clinical trial",
      "subheading",
      "3006",
    ),
    row(
      "3006.93.50.00",
      "Placebos and blinded (or double-blinded) clinical trial kits",
      "tariff_line",
      "3006.93",
    ),
    // Legitimate motor-starter path (must still work for electric descriptions)
    row(
      "8536.50.90",
      "Other switches; motor starters for electric motors",
      "tariff_line",
      "8536.50",
    ),
    // Unrelated noise that should also stay out of recommendations for astronaut kit
    row("9503.00.00", "Tricycles, scooters, dolls and similar toys", "heading"),
    row("3926.90.99", "Other articles of plastics", "tariff_line", "3926.90"),
  ];
  return {
    rows,
    byNormalized: new Map(rows.map((r) => [r.normalizedCode, r])),
  };
}

const FORBIDDEN_PREFIXES = ["8511", "8533", "9902", "3006"];

function recommendedCodes(query: string, attributes = {}) {
  const index = astronautBugIndex();
  return rankHtsCandidates({
    rows: index.rows,
    byNormalized: index.byNormalized,
    queryText: query,
    attributes,
    limit: 15,
  });
}

describe("Astronaut Starter Kit — false positive regression", () => {
  it("interprets starter as a commercial kit modifier, not an engine starter", () => {
    const understanding = understandProduct({
      description: "Astronaut Starter Kit",
    });
    expect(understanding.ambiguities.join(" ").toLowerCase()).toMatch(
      /starter|kit|ambiguous|unknown/,
    );
    // Must NOT claim electrical/automotive product identity from "starter"
    expect(understanding.mainProductType.toLowerCase()).not.toMatch(
      /starter motor|ignition|engine/,
    );
    expect(understanding.categories).not.toContain("industrial_equipment");
    expect(understanding.categories).not.toContain("automotive_parts");
  });

  it("does not recommend 8511 / fungicide / placebo for Astronaut Starter Kit", () => {
    const { recommended, otherSearchResults, understanding } =
      recommendedCodes("Astronaut Starter Kit");

    const forbiddenRecommended = recommended.filter((c) =>
      FORBIDDEN_PREFIXES.some((prefix) =>
        c.row.normalizedCode.startsWith(prefix),
      ),
    );

    expect(
      forbiddenRecommended.map((c) => c.row.htsCode),
      "engine starters, fungicide kits, and clinical placebos must not be recommended",
    ).toEqual([]);

    // Zero credible recommendations is acceptable for this vague description
    expect(
      recommended.every(
        (c) =>
          c.candidateLabel === "requires_more_information" ||
          !FORBIDDEN_PREFIXES.some((p) =>
            c.row.normalizedCode.startsWith(p),
          ),
      ),
    ).toBe(true);

    // If anything is recommended, it must not be only-generic-token noise
    for (const c of recommended) {
      expect(c.matchingAttributes).not.toEqual(["keyword_tokens"]);
      expect(c.conflictFlags.join(" ")).not.toMatch(/forced_fill/i);
    }

    // Raw retrieval may still surface lexical hits, but they stay out of recommended
    expect(understanding.missingCriticalInformation.length).toBeGreaterThan(0);
    void otherSearchResults;
  });

  it("allows zero recommended candidates when description is too vague", () => {
    const { recommended, questions } = recommendedCodes(
      "Astronaut Starter Kit",
    );
    // Either empty recommended list OR only requires_more_information with no forbidden codes
    const credibleConcrete = recommended.filter(
      (c) =>
        c.candidateLabel === "strong_candidate" ||
        c.candidateLabel === "possible_candidate",
    );
    expect(
      credibleConcrete.filter((c) =>
        FORBIDDEN_PREFIXES.some((p) => c.row.normalizedCode.startsWith(p)),
      ),
    ).toEqual([]);

    // Prefer empty recommendations for this vague kit
    expect(recommended.length === 0 || credibleConcrete.length === 0).toBe(
      true,
    );
    expect(questions.length + understandingMissing()).toBeGreaterThan(0);

    function understandingMissing() {
      return understandProduct({ description: "Astronaut Starter Kit" })
        .missingCriticalInformation.length;
    }
  });

  it("asks kit-content clarification questions for Astronaut Starter Kit", () => {
    const understanding = understandProduct({
      description: "Astronaut Starter Kit",
    });
    const { recommended } = recommendedCodes("Astronaut Starter Kit");
    const questions = generateClarificationQuestions({
      productId: "astro-1",
      understanding,
      attributes: {},
      candidates: recommended,
    });
    const text = questions.map((q) => q.question).join(" ").toLowerCase();
    expect(text).toMatch(/include|content|item|component|kit/);
    expect(text).toMatch(/toy|costume|science|purpose|intend|type/);
  });

  it("still retrieves motor-starting provisions for Electric Motor Starter", () => {
    const { recommended, otherSearchResults, candidates } = recommendedCodes(
      "Electric Motor Starter",
    );
    const pool = [...recommended, ...otherSearchResults, ...candidates];
    const motorRelated = pool.filter(
      (c) =>
        c.row.normalizedCode.startsWith("8511") ||
        c.row.normalizedCode.startsWith("8536") ||
        c.row.normalizedCode.startsWith("8533") ||
        /starter|motor/i.test(c.row.description),
    );
    expect(motorRelated.length).toBeGreaterThan(0);
  });

  it("still retrieves starter motor assembly as electrical starting equipment research", () => {
    const { recommended, otherSearchResults } = recommendedCodes(
      "Starter Motor Assembly",
    );
    const pool = [...recommended, ...otherSearchResults];
    expect(
      pool.some(
        (c) =>
          c.row.normalizedCode.startsWith("8511") ||
          /starter motor/i.test(c.hierarchicalDescription),
      ),
    ).toBe(true);
  });

  it("keeps Phone Case from recommending phones via identity gate", () => {
    const phone = row("8517.13.00", "Smartphones", "tariff_line", "8517.13");
    const plasticCase = row(
      "3926.90.99",
      "Other articles of plastics",
      "tariff_line",
      "3926.90",
    );
    const index = {
      rows: [phone, plasticCase],
      byNormalized: new Map(
        [phone, plasticCase].map((r) => [r.normalizedCode, r]),
      ),
    };
    const { recommended } = rankHtsCandidates({
      rows: index.rows,
      byNormalized: index.byNormalized,
      queryText: "Phone Case plastic protective",
      attributes: { material: "plastic" },
      limit: 5,
    });
    expect(
      recommended.every((c) => !c.row.normalizedCode.startsWith("8517")),
    ).toBe(true);
  });
});
