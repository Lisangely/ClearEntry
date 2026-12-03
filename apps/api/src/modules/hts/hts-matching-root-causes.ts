/**
 * Phase 2.11 — Root-cause audit of irrelevant HTS recommendations.
 *
 * Inspected (2026-11-26, America/Caracas):
 * - apps/api/src/modules/hts/hts-matching.ts (local-v2 in-memory scorer)
 * - apps/api/src/modules/hts/hts-recommendation.service.ts
 * - packages/shared/src/hts-recommendations.ts
 * - apps/web/src/pages/HtsRecommendationPage.tsx
 * - Active USITC edition in storage/clearentry.sqlite (~29,861 codes)
 *
 * There is no SQLite FTS/BM25 layer. Retrieval is a full scan of the edition
 * index with token/phrase overlap heuristics.
 *
 * Measured example — query "TABLET COVER" against the full active edition
 * (local-v2, no document HTS hint): top-15 were almost exclusively random
 * 3926.* leaf lines (gloves, gaskets, buckets, pacifiers, rainwear) that share
 * only the product-family chapter boost, not product identity. 3926.90.99 /
 * 4202.92 were crowded out. ~307 descriptions mention "cover".
 */
export const HTS_MATCHING_ROOT_CAUSES = [
  {
    id: "RC1_GENERIC_TOKEN_DOMINANCE",
    summary:
      "Isolated generic tokens (cover, tablet, case, part, other) produce retrieval hits across unrelated provisions.",
    evidence:
      "TABLET COVER previously surfaced writing/cover paper, lavatory covers, manhole covers, and braille tablets from a single shared word.",
  },
  {
    id: "RC2_NO_PRODUCT_IDENTITY_LAYER",
    summary:
      "Matching starts from free-text tokens without distinguishing the imported article from the object it serves.",
    evidence:
      "Tablet Cover is scored as if 'tablet' and 'cover' were equal product identity signals; Monitor Arm / Phone Holder have the same structural risk.",
  },
  {
    id: "RC3_FLAT_LEAF_COMPARISON",
    summary:
      "10-digit/statistical descriptions are scored largely as standalone text, so sparse leaves like 'Other', 'Seamless', or 'Disposable' compete without requiring parent context as the primary identity signal.",
    evidence:
      "Full-edition run ranked 3926.20.10 'Seamless' and 3926.90.16.00 'Pacifiers' above meaningful 3926.90.99 / 4202 candidates.",
  },
  {
    id: "RC4_CHAPTER_FAMILY_OVERBOOST",
    summary:
      "local-v2 product-family chapter preference boosted every 3926 row equally, flooding the top-N with incompatible articles of plastics.",
    evidence:
      "Top-15 for TABLET COVER were all 3926.* family-hint matches with no token overlap (score ~36-37).",
  },
  {
    id: "RC5_NO_SEMANTIC_COMPATIBILITY_FILTER",
    summary:
      "There is no second-stage filter for product-identity / function incompatibility before presenting recommendations.",
    evidence:
      "Vacuum vessels, fertilizers, and paper covers could remain visible whenever a generic token or chapter boost admits them.",
  },
  {
    id: "RC6_WEAK_RESULTS_IN_MAIN_LIST",
    summary:
      "The API/UI always returns a flat top-N list with no recommended vs other-search-results split and no empty credible-candidate state.",
    evidence:
      "HtsRecommendationPage renders all candidates as Recommendations (N) without a weak/unrelated bucket.",
  },
  {
    id: "RC7_NONSPECIFIC_CLARIFICATION_QUESTIONS",
    summary:
      "Missing-attribute questions are driven by provision text patterns (capacity/power/etc.) rather than distinctions between remaining candidate headings.",
    evidence:
      "Capacity was previously requested because many HTS lines contain 'not exceeding' / 'or more', unrelated to liquid capacity for covers.",
  },
  {
    id: "RC8_TEXT_SIMILARITY_AS_PRIMARY_DECISION",
    summary:
      "Search relevance is still primarily phrase/token overlap plus small heuristics; product type/function/material are secondary.",
    evidence:
      "Score formula historically weighted phrase + tokens + synonyms + hierarchy + level; identity/function compatibility was not a first-class factor.",
  },
  {
    id: "RC9_COMMERCIAL_STARTER_KIT_WSD",
    summary:
      "Commercial 'starter kit' modifiers were treated as product identity, so bare 'starter' matched engine starting equipment (8511) and 'kit' could reinforce unrelated kit senses.",
    evidence:
      "Astronaut Starter Kit previously recommended 8511.40 / starter motors / motor controllers; fungicide and clinical-trial kit provisions were at risk from shared 'kit' tokens without contents evidence.",
  },
] as const;

export type HtsMatchingRootCauseId =
  (typeof HTS_MATCHING_ROOT_CAUSES)[number]["id"];
