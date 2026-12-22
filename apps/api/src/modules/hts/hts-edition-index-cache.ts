import { eq } from "drizzle-orm";
import type { Database } from "../../database/client";
import { isPostgresProvider } from "../../database/postgres/pool";
import { htsCodes } from "../../database/schema";
import type { AutoApprovalEditionCode } from "./hts-auto-approval";
import { buildHtsIndexRow, type HtsIndexRow } from "./hts-matching";
import {
  listHtsCodeIndexRowsPostgres,
  type HtsCodeIndexRow,
} from "./hts.postgres";

const CACHE_TTL_MS = 10 * 60_000;

export type HtsEditionIndexPack = {
  rows: HtsIndexRow[];
  byNormalized: Map<string, HtsIndexRow>;
  /** Slim projection for auto-approval — shared, not rebuilt per evaluate. */
  editionCodes: AutoApprovalEditionCode[];
  builtAt: number;
};

const editionIndexCache = new Map<string, HtsEditionIndexPack>();
const inflightLoads = new Map<string, Promise<HtsEditionIndexPack>>();

function toCodeIndexRow(row: {
  id: string;
  htsCode: string;
  normalizedCode: string;
  parentCode: string | null;
  description: string;
  classificationLevel: string;
  generalRate: string | null;
  specialRate: string | null;
}): HtsCodeIndexRow {
  return {
    id: row.id,
    htsCode: row.htsCode,
    normalizedCode: row.normalizedCode,
    parentCode: row.parentCode ?? null,
    description: row.description,
    classificationLevel: row.classificationLevel,
    generalRate: row.generalRate,
    specialRate: row.specialRate,
  };
}

async function loadCodeRows(
  editionId: string,
  database?: Database,
): Promise<HtsCodeIndexRow[]> {
  if (isPostgresProvider()) {
    return listHtsCodeIndexRowsPostgres(editionId);
  }
  if (!database) {
    throw new Error(
      "SQLite HTS edition index load requires an explicit database handle",
    );
  }
  const rows = await database
    .select()
    .from(htsCodes)
    .where(eq(htsCodes.editionId, editionId));
  return rows.map((row) =>
    toCodeIndexRow({
      id: row.id,
      htsCode: row.htsCode,
      normalizedCode: row.normalizedCode,
      parentCode: row.parentCode ?? null,
      description: row.description,
      classificationLevel: row.classificationLevel,
      generalRate: row.generalRate,
      specialRate: row.specialRate,
    }),
  );
}

function buildPack(codeRows: HtsCodeIndexRow[]): HtsEditionIndexPack {
  const rows = codeRows.map((row) =>
    buildHtsIndexRow({
      id: row.id,
      htsCode: row.htsCode,
      normalizedCode: row.normalizedCode,
      parentCode: row.parentCode ?? null,
      description: row.description,
      classificationLevel: row.classificationLevel,
      generalRate: row.generalRate,
      specialRate: row.specialRate,
    }),
  );
  const byNormalized = new Map<string, HtsIndexRow>();
  const editionCodes: AutoApprovalEditionCode[] = [];
  for (const row of rows) {
    byNormalized.set(row.normalizedCode, row);
    editionCodes.push({
      normalizedCode: row.normalizedCode,
      htsCode: row.htsCode,
      classificationLevel: row.classificationLevel,
      parentCode: row.parentCode ?? null,
    });
  }
  return { rows, byNormalized, editionCodes, builtAt: Date.now() };
}

/**
 * Process-wide HTS edition index for Free-tier memory safety.
 * Single-flight: parallel Find Matches / assigned validation / auto-approval
 * share one build instead of duplicating ~30k tokenized rows.
 */
export async function getHtsEditionIndex(
  editionId: string,
  options?: { database?: Database },
): Promise<HtsEditionIndexPack> {
  const cached = editionIndexCache.get(editionId);
  if (cached && Date.now() - cached.builtAt < CACHE_TTL_MS) {
    return cached;
  }

  const pending = inflightLoads.get(editionId);
  if (pending) return pending;

  // Drop expired entry before rebuild so peak RAM is not 2× the catalog.
  if (cached) {
    editionIndexCache.delete(editionId);
  }

  const loadPromise = (async () => {
    const codeRows = await loadCodeRows(editionId, options?.database);
    const pack = buildPack(codeRows);
    editionIndexCache.set(editionId, pack);
    return pack;
  })();

  inflightLoads.set(editionId, loadPromise);
  try {
    return await loadPromise;
  } finally {
    inflightLoads.delete(editionId);
  }
}

export function clearHtsEditionIndexCache() {
  editionIndexCache.clear();
  inflightLoads.clear();
}
