import {
  hybridSemanticSearchSchema,
  normalizeClassificationDescription,
  type HybridSemanticSearchInput,
} from "@clearentry/shared";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import {
  buildHtsTsQuery,
  HTS_PG_ILIKE_FALLBACK_SQL,
  HTS_PG_SEARCH_SQL,
  mapHtsPgSearchRow,
  type HtsPgSearchRow,
} from "../../database/postgres/hts-search";
import {
  getAppPostgresPool,
  isPostgresProvider,
} from "../../database/postgres/pool";
import {
  htsCodes,
  htsCodesFts,
  semanticSearchIndexMetadata,
} from "../../database/schema";
import { parseOrThrow } from "../../lib/parse";

/** Small closed synonym/expansion map — no paid AI, no large embeddings. */
const LOCAL_SYNONYM_MAP: Record<string, string[]> = {
  toilet: ["bathroom", "lavatory", "wc", "restroom"],
  bathroom: ["toilet", "lavatory", "restroom"],
  seat: ["cover", "lid", "bench"],
  cover: ["lid", "top", "cap"],
  lid: ["cover", "top"],
  plastic: ["polymeric", "polymer", "resin"],
  polymeric: ["plastic", "polymer"],
  wood: ["timber", "wooden", "lumber"],
  wooden: ["wood", "timber"],
  metal: ["steel", "aluminum", "iron", "alloy"],
  steel: ["metal", "iron"],
  aluminum: ["aluminium", "metal"],
  aluminium: ["aluminum", "metal"],
  textile: ["fabric", "woven", "cloth"],
  fabric: ["textile", "cloth", "woven"],
  garment: ["apparel", "clothing", "wear"],
  apparel: ["garment", "clothing"],
  furniture: ["furnishing", "seat", "table"],
  machine: ["apparatus", "equipment", "device"],
  apparatus: ["machine", "device", "equipment"],
  parts: ["accessories", "components"],
  accessories: ["parts", "fittings"],
  packaging: ["packing", "containers", "boxes"],
  container: ["box", "case", "packaging"],
  ceramic: ["porcelain", "earthenware", "pottery"],
  porcelain: ["ceramic", "china"],
  glass: ["glazed", "crystal"],
  rubber: ["elastomer", "latex"],
  leather: ["hide", "skin"],
  paper: ["board", "cardboard", "pulp"],
  cardboard: ["paperboard", "paper", "board"],
  electronic: ["electrical", "circuit"],
  electrical: ["electronic", "electric"],
  vehicle: ["automobile", "motor", "car"],
  automobile: ["vehicle", "motor", "car"],
  toy: ["plaything", "doll", "game"],
  tool: ["implement", "handtool"],
  fastener: ["screw", "bolt", "nail", "rivet"],
  screw: ["fastener", "bolt"],
  pump: ["compressor", "blower"],
  valve: ["tap", "cock", "regulator"],
  hose: ["tube", "pipe", "tubing"],
  pipe: ["tube", "hose", "tubing"],
  tube: ["pipe", "hose", "tubing"],
  filter: ["strainer", "purifier"],
  lamp: ["light", "lighting", "luminaire"],
  light: ["lamp", "lighting"],
  battery: ["cell", "accumulator"],
  cable: ["wire", "cord", "conductor"],
  wire: ["cable", "conductor"],
  sensor: ["detector", "transducer"],
  camera: ["imaging", "photographic"],
  speaker: ["loudspeaker", "audio"],
  microphone: ["mic", "audio"],
  keyboard: ["keypad", "input"],
  display: ["monitor", "screen", "panel"],
  monitor: ["display", "screen"],
  printer: ["printing", "plotter"],
  medical: ["surgical", "diagnostic", "healthcare"],
  surgical: ["medical", "operative"],
  pharmaceutical: ["medicament", "drug", "medicine"],
  cosmetic: ["toiletry", "beauty", "makeup"],
  toiletry: ["cosmetic", "hygiene"],
  food: ["edible", "nutritional"],
  beverage: ["drink", "liquid"],
  chemical: ["compound", "substance"],
  adhesive: ["glue", "cement", "bonding"],
  paint: ["coating", "varnish", "lacquer"],
  coating: ["paint", "finish"],
  insulation: ["insulating", "thermal"],
  flooring: ["floor", "covering", "tile"],
  tile: ["flooring", "ceramic"],
  roofing: ["roof", "covering"],
  window: ["glazing", "fenestration"],
  door: ["gate", "portal"],
  hinge: ["pivot", "joint"],
  lock: ["latch", "padlock"],
  handle: ["grip", "knob"],
  knob: ["handle", "grip"],
  brush: ["broom", "sweeping"],
  mop: ["cleaning", "swab"],
  sponge: ["pad", "cleaning"],
  towel: ["cloth", "linen"],
  soap: ["cleanser", "detergent"],
  detergent: ["soap", "cleanser", "cleaner"],
  cleaner: ["detergent", "cleanser"],
  disinfectant: ["sanitizer", "antiseptic"],
  sterilizer: ["autoclave", "sanitizer"],
  incubator: ["hatching", "culture"],
  laboratory: ["lab", "scientific"],
  optical: ["lens", "vision"],
  lens: ["optical", "glass"],
  mirror: ["reflector", "looking"],
  clock: ["watch", "timepiece"],
  watch: ["clock", "timepiece"],
  jewelry: ["jewellery", "ornament"],
  jewellery: ["jewelry", "ornament"],
  footwear: ["shoe", "boot", "sandal"],
  shoe: ["footwear", "boot"],
  boot: ["footwear", "shoe"],
  glove: ["mitten", "handwear"],
  hat: ["cap", "headgear"],
  bag: ["sack", "pouch", "handbag"],
  suitcase: ["luggage", "baggage", "trunk"],
  luggage: ["suitcase", "baggage"],
  umbrella: ["parasol", "sunshade"],
  tent: ["canopy", "shelter"],
  carpet: ["rug", "flooring"],
  rug: ["carpet", "mat"],
  curtain: ["drape", "blind"],
  bedding: ["linen", "sheet", "quilt"],
  mattress: ["bedding", "pad"],
  pillow: ["cushion", "bolster"],
  cushion: ["pillow", "pad"],
  chair: ["seat", "stool"],
  table: ["desk", "furniture"],
  desk: ["table", "furniture"],
  cabinet: ["cupboard", "furniture"],
  shelf: ["rack", "furniture"],
  rack: ["shelf", "frame"],
  frame: ["mount", "chassis"],
  chassis: ["frame", "body"],
  engine: ["motor", "powerplant"],
  motor: ["engine", "electric"],
  generator: ["alternator", "dynamo"],
  transformer: ["converter", "electrical"],
  switch: ["relay", "breaker"],
  relay: ["switch", "contactor"],
  connector: ["plug", "socket", "terminal"],
  plug: ["connector", "socket"],
  socket: ["connector", "receptacle"],
  bearing: ["bushing", "roller"],
  gear: ["cog", "transmission"],
  pulley: ["sheave", "wheel"],
  belt: ["band", "strap"],
  chain: ["link", "sprocket"],
  spring: ["coil", "resilient"],
  gasket: ["seal", "packing"],
  seal: ["gasket", "packing"],
  oring: ["seal", "gasket", "o-ring"],
  tablet: ["pad", "slate"],
  phone: ["mobile", "smartphone", "cellular"],
  smartphone: ["phone", "mobile"],
  laptop: ["notebook", "computer"],
  case: ["cover", "shell", "enclosure"],
  arm: ["support", "mount", "bracket"],
  bracket: ["support", "mount", "arm"],
  stand: ["support", "base", "holder"],
};

const INDEX_VERSION_SQLITE = "fts5_synonym_lexical_v1";
const INDEX_VERSION_POSTGRES = "pg_tsvector_synonym_lexical_v1";
const MODEL_VERSION = "local_synonym_map_v1";

function activeIndexVersion() {
  return isPostgresProvider() ? INDEX_VERSION_POSTGRES : INDEX_VERSION_SQLITE;
}

function expandQueryTokens(tokens: string[]): {
  expanded: string[];
  expansionsUsed: Array<{ token: string; synonyms: string[] }>;
} {
  const expanded = new Set(tokens);
  const expansionsUsed: Array<{ token: string; synonyms: string[] }> = [];
  for (const token of tokens) {
    const synonyms = LOCAL_SYNONYM_MAP[token];
    if (!synonyms?.length) continue;
    expansionsUsed.push({ token, synonyms });
    for (const syn of synonyms) expanded.add(syn);
  }
  return { expanded: [...expanded], expansionsUsed };
}

function tokenize(query: string): string[] {
  return normalizeClassificationDescription(query)
    .split(" ")
    .filter((token) => token.length >= 2);
}

function lexicalOverlapScore(
  queryTokens: string[],
  description: string,
): number {
  const desc = new Set(tokenize(description));
  if (queryTokens.length === 0 || desc.size === 0) return 0;
  let hits = 0;
  for (const token of queryTokens) {
    if (desc.has(token)) hits += 1;
  }
  return hits / queryTokens.length;
}

function ftsQueryFromTokens(tokens: string[]): string {
  const cleaned = tokens
    .map((t) => t.replace(/["*^:]/g, ""))
    .filter((t) => t.length >= 2)
    .slice(0, 24);
  if (!cleaned.length) return '""';
  return cleaned.map((t) => `"${t}"`).join(" OR ");
}

export type HybridHit = {
  htsCodeId: string;
  code: string;
  description: string;
  chapter: string | null;
  heading: string | null;
  indent: number;
  statisticalSuffix: string | null;
  unit: string | null;
  ftsRank: number;
  lexicalScore: number;
  synonymBoost: number;
  hybridScore: number;
  matchReasons: string[];
};

export function createHybridSemanticSearchService(options?: {
  database?: Database;
}) {
  const database = options?.database ?? defaultDb;

  return {
    expandQuery(query: string) {
      const normalized = normalizeClassificationDescription(query);
      const tokens = tokenize(query);
      // WSD: "starter kit" must not expand toward motor/engine senses.
      const commercialStarterKit =
        /\bstarter\s+kit\b/.test(normalized) &&
        !/\b(motor|engine|ignition|electric|electrical|automotive)\b/.test(
          normalized,
        );
      // Protective cover/case: do not expand "tablet"→pad/slate or "cover"→lid/cap (FTS noise).
      const protectiveCover =
        /\b(cover|case|sleeve|protector)\b/.test(normalized) &&
        /\b(tablet|phone|laptop|ipad|smartphone)\b/.test(normalized);
      const filteredTokens = commercialStarterKit
        ? tokens.filter((token) => token !== "starter")
        : tokens;
      const { expanded, expansionsUsed } = expandQueryTokens(filteredTokens);
      let expandedTokens = commercialStarterKit
        ? expanded.filter((token) => token !== "starter")
        : expanded;
      const wordSenseNotes: string[] = [];
      if (commercialStarterKit) {
        wordSenseNotes.push(
          '"starter" treated as commercial beginner-kit modifier; excluded from synonym/FTS expansion toward starter motors.',
        );
      }
      if (protectiveCover) {
        const block = new Set(["pad", "slate", "lid", "top", "cap"]);
        expandedTokens = expandedTokens.filter((token) => !block.has(token));
        wordSenseNotes.push(
          "Protective cover/case sense: blocked tablet/cover synonym expansions (pad/slate/lid/top/cap) that inflate unrelated FTS hits.",
        );
      }
      return {
        originalTokens: tokens,
        expandedTokens,
        expansionsUsed,
        method: MODEL_VERSION,
        wordSenseNotes,
      };
    },

    async rebuildEditionIndex(editionId: string) {
      // Postgres maintains hts_codes.search_vector via trigger on import.
      // Never open SQLite FTS5 when DATABASE_PROVIDER=postgres.
      if (isPostgresProvider()) {
        const pool = getAppPostgresPool();
        const countResult = await pool.query<{ count: string }>(
          `SELECT count(*)::text AS count
           FROM hts_codes
           WHERE edition_id = $1
             AND search_vector IS NOT NULL`,
          [editionId],
        );
        const indexed = Number(countResult.rows[0]?.count ?? 0);
        const now = Date.now();
        await pool.query(
          `INSERT INTO semantic_search_index_metadata (
             id, source_type, source_record_id, model_version, index_version,
             payload_json, indexed_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [
            createId(),
            "hts_code",
            editionId,
            MODEL_VERSION,
            activeIndexVersion(),
            JSON.stringify({
              indexed,
              editionId,
              provider: "postgres",
              note: "search_vector maintained by trigger; no FTS5 rebuild",
            }),
            now,
          ],
        );
        return {
          data: {
            editionId,
            indexed,
            modelVersion: MODEL_VERSION,
            indexVersion: activeIndexVersion(),
          },
        };
      }

      try {
        await database.run(
          sql`DELETE FROM hts_codes_fts WHERE edition_id = ${editionId}`,
        );
      } catch {
        // Table may be empty on first run
      }

      // Page through codes so Free 512Mi does not load a full revision at once.
      const PAGE_SIZE = 100;
      let indexed = 0;
      let offset = 0;
      for (;;) {
        const page = await database
          .select()
          .from(htsCodes)
          .where(eq(htsCodes.editionId, editionId))
          .limit(PAGE_SIZE)
          .offset(offset);
        if (page.length === 0) break;

        for (const code of page) {
          const hierarchical = [
            code.htsCode,
            code.description,
            code.parentCode ?? "",
          ]
            .filter(Boolean)
            .join(" ");
          try {
            await database.insert(htsCodesFts).values({
              htsCodeId: code.id,
              htsCode: code.htsCode,
              description: code.description,
              hierarchicalText: hierarchical,
              normalizedCode: code.normalizedCode,
              editionId: code.editionId,
            });
            indexed += 1;
          } catch {
            // Skip malformed rows
          }
        }

        offset += page.length;
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (page.length < PAGE_SIZE) break;
      }

      const now = new Date();
      await database.insert(semanticSearchIndexMetadata).values({
        id: createId(),
        sourceType: "hts_code",
        sourceRecordId: editionId,
        modelVersion: MODEL_VERSION,
        indexVersion: activeIndexVersion(),
        payloadJson: JSON.stringify({ indexed, editionId }),
        indexedAt: now,
      });

      return {
        data: {
          editionId,
          indexed,
          modelVersion: MODEL_VERSION,
          indexVersion: activeIndexVersion(),
        },
      };
    },

    async search(rawInput: HybridSemanticSearchInput) {
      const input = parseOrThrow(
        hybridSemanticSearchSchema.safeParse(rawInput),
      );
      const expansion = this.expandQuery(input.query);
      const limit = Math.min(Math.max(input.limit ?? 25, 1), 100);

      // Fail closed: empty/misconfigured query or edition → no invented hits.
      if (!input.editionId?.trim() || !expansion.expandedTokens.length) {
        return {
          data: [] as HybridHit[],
          meta: {
            editionId: input.editionId,
            query: input.query,
            expansion,
            method: activeIndexVersion(),
            count: 0,
            note: "Search refused: missing editionId or empty query tokens (fail closed).",
          },
        };
      }

      let ftsRows: Array<{
        htsCodeId: string;
        code: string;
        description: string;
        chapter: string | null;
        heading: string | null;
        indent: number;
        statisticalSuffix: string | null;
        unit: string | null;
        rank: number;
      }> = [];
      let searchMisconfigured = false;

      if (isPostgresProvider()) {
        const pool = getAppPostgresPool();
        const tsQuery = buildHtsTsQuery(expansion.expandedTokens, "or");
        if (!tsQuery) {
          return {
            data: [] as HybridHit[],
            meta: {
              editionId: input.editionId,
              query: input.query,
              expansion,
              method: activeIndexVersion(),
              count: 0,
              note: "Search refused: empty tsquery after token cleanup (fail closed).",
            },
          };
        }
        try {
          const result = await pool.query<HtsPgSearchRow>(HTS_PG_SEARCH_SQL, [
            tsQuery,
            input.editionId,
            limit * 3,
          ]);
          ftsRows = result.rows.map(mapHtsPgSearchRow);
        } catch {
          // Do not fabricate ranks; attempt ILIKE only as last resort over stored text.
          searchMisconfigured = true;
          ftsRows = [];
        }
        if (!ftsRows.length && !searchMisconfigured) {
          const likePatterns = expansion.expandedTokens
            .slice(0, 8)
            .map((token) => `%${token}%`);
          if (likePatterns.length) {
            try {
              const result = await pool.query<HtsPgSearchRow>(
                HTS_PG_ILIKE_FALLBACK_SQL,
                [input.editionId, likePatterns, limit * 3],
              );
              ftsRows = result.rows.map(mapHtsPgSearchRow);
            } catch {
              ftsRows = [];
            }
          }
        }
        if (searchMisconfigured && !ftsRows.length) {
          return {
            data: [] as HybridHit[],
            meta: {
              editionId: input.editionId,
              query: input.query,
              expansion,
              method: activeIndexVersion(),
              count: 0,
              note: "Search refused: Postgres tsvector query failed (fail closed; no invented hits).",
            },
          };
        }
      } else {
        const ftsQuery = ftsQueryFromTokens(expansion.expandedTokens);
        try {
          ftsRows = await database
            .select({
              htsCodeId: htsCodes.id,
              code: htsCodes.htsCode,
              description: htsCodes.description,
              chapter: sql<string | null>`substr(${htsCodes.normalizedCode}, 1, 2)`,
              heading: sql<string | null>`substr(${htsCodes.normalizedCode}, 1, 4)`,
              indent: sql<number>`coalesce(${htsCodes.indent}, 0)`,
              statisticalSuffix: htsCodes.statisticalSuffix,
              unit: htsCodes.unitOfQuantity,
              rank: sql<number>`bm25(${htsCodesFts})`,
            })
            .from(htsCodesFts)
            .innerJoin(htsCodes, eq(htsCodes.id, htsCodesFts.htsCodeId))
            .where(
              and(
                eq(htsCodes.editionId, input.editionId),
                sql`${htsCodesFts} MATCH ${ftsQuery}`,
              ),
            )
            .orderBy(sql`bm25(${htsCodesFts})`)
            .limit(limit * 3);
        } catch {
          ftsRows = [];
        }

        if (!ftsRows.length) {
          const likePatterns = expansion.expandedTokens
            .slice(0, 8)
            .map((t) => `%${t}%`);
          if (likePatterns.length) {
            const orClauses = likePatterns.map(
              (pattern) =>
                sql`lower(${htsCodes.description}) like ${pattern.toLowerCase()}`,
            );
            const rows = await database
              .select({
                htsCodeId: htsCodes.id,
                code: htsCodes.htsCode,
                description: htsCodes.description,
                chapter: sql<string | null>`substr(${htsCodes.normalizedCode}, 1, 2)`,
                heading: sql<string | null>`substr(${htsCodes.normalizedCode}, 1, 4)`,
                indent: sql<number>`coalesce(${htsCodes.indent}, 0)`,
                statisticalSuffix: htsCodes.statisticalSuffix,
                unit: htsCodes.unitOfQuantity,
              })
              .from(htsCodes)
              .where(
                and(
                  eq(htsCodes.editionId, input.editionId),
                  sql`(${sql.join(orClauses, sql` or `)})`,
                ),
              )
              .limit(limit * 3);
            ftsRows = rows.map((row) => ({ ...row, rank: 0 }));
          }
        }
      }

      const synonymTokenSet = new Set(
        expansion.expansionsUsed.flatMap((e) => e.synonyms),
      );
      const usePostgresRank = isPostgresProvider();

      const scored: HybridHit[] = ftsRows.map((row) => {
        const lexical = lexicalOverlapScore(
          expansion.originalTokens,
          row.description,
        );
        const expandedLexical = lexicalOverlapScore(
          expansion.expandedTokens,
          row.description,
        );
        const descTokens = tokenize(row.description);
        let synonymBoost = 0;
        const matchReasons: string[] = [];
        for (const token of descTokens) {
          if (synonymTokenSet.has(token)) {
            synonymBoost += 0.08;
            matchReasons.push(`Synonym expansion hit: "${token}"`);
          }
        }
        synonymBoost = Math.min(0.35, synonymBoost);

        const ftsContribution =
          row.rank === 0
            ? expandedLexical
            : usePostgresRank
              ? Math.max(0, Math.min(1, Number(row.rank)))
              : Math.max(0, Math.min(1, 1 / (1 + Math.abs(row.rank))));

        const hybridScore =
          ftsContribution * 0.45 +
          lexical * 0.35 +
          expandedLexical * 0.15 +
          synonymBoost;

        if (lexical > 0) {
          matchReasons.unshift(
            `Lexical overlap ${(lexical * 100).toFixed(0)}% on original query tokens`,
          );
        }
        if (row.rank !== 0) {
          matchReasons.push(
            usePostgresRank
              ? `Postgres ts_rank ${row.rank.toFixed(3)}`
              : `FTS5 bm25 rank ${row.rank.toFixed(3)}`,
          );
        }

        return {
          htsCodeId: row.htsCodeId,
          code: row.code,
          description: row.description,
          chapter: row.chapter,
          heading: row.heading,
          indent: row.indent,
          statisticalSuffix: row.statisticalSuffix,
          unit: row.unit,
          ftsRank: row.rank,
          lexicalScore: Number(lexical.toFixed(4)),
          synonymBoost: Number(synonymBoost.toFixed(4)),
          hybridScore: Number(hybridScore.toFixed(4)),
          matchReasons,
        };
      });

      scored.sort((a, b) => b.hybridScore - a.hybridScore);
      const data = scored.slice(0, limit);

      return {
        data,
        meta: {
          editionId: input.editionId,
          query: input.query,
          expansion,
          method: activeIndexVersion(),
          count: data.length,
          note: usePostgresRank
            ? "Local hybrid search only (Postgres tsvector + closed synonym map + lexical overlap). No paid AI embeddings; ranks use stored official HTS text only."
            : "Local hybrid search only (FTS5 + closed synonym map + lexical overlap). No paid AI embeddings.",
        },
      };
    },
  };
}

export const hybridSemanticSearchService =
  createHybridSemanticSearchService();
