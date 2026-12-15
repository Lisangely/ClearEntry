import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { sql } from "drizzle-orm";
import { drizzle, type SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
import { env } from "../config";
import { storageRoot } from "../storage/paths";
import {
  DatabaseConfigurationError,
  sqliteUnavailableUnderPostgresMessage,
} from "./configuration-error";
import {
  bugReports,
  companies,
  companiesRelations,
  clientHtsReferences,
  documentComparisonResults,
  documentComparisonResultsRelations,
  documentComparisons,
  documentComparisonsRelations,
  documentExtractions,
  documentExtractionsRelations,
  documentOcrPages,
  extractionJobs,
  extractionJobsRelations,
  documents,
  documentsRelations,
  dutyEstimates,
  dutyEstimatesRelations,
  htsAssignedCodeValidations,
  htsClassificationReviews,
  htsClassificationReviewsRelations,
  htsCodes,
  htsCodesRelations,
  htsEditions,
  htsEditionsRelations,
  htsRecommendationCandidates,
  htsRecommendationRuns,
  productClassificationAttributes,
  htsAutoApprovals,
  htsAutoApprovalHistory,
  htsClassificationJobs,
  cbpRulings,
  cbpRulingRelationships,
  classificationEvidence,
  htsLegalNotes,
  productClassificationProfiles,
  classificationAnswers,
  classificationQuestions,
  htsCodesFts,
  semanticSearchIndexMetadata,
  verifiedClassificationVersions,
  verifiedClassifications,
  productEnrichedProfiles,
  productWebResearchAutoRuns,
  productWebResearchCache,
  productWebResearchUsage,
  productComplianceWarnings,
  productMaterialProfiles,
  adcvdCases,
  adcvdCasesRelations,
  productAdcvdReviews,
  productAdcvdReviewsRelations,
  productTariffReviews,
  productTariffReviewsRelations,
  tariffMeasures,
  tariffMeasuresRelations,
  auditEvents,
  auditEventsRelations,
  complianceReports,
  complianceReportsRelations,
  products,
  productsRelations,
  shipments,
  shipmentsRelations,
} from "./schema";

const schema = {
  bugReports,
  companies,
  companiesRelations,
  clientHtsReferences,
  documentComparisonResults,
  documentComparisonResultsRelations,
  documentComparisons,
  documentComparisonsRelations,
  documentExtractions,
  documentExtractionsRelations,
  documentOcrPages,
  extractionJobs,
  extractionJobsRelations,
  documents,
  documentsRelations,
  dutyEstimates,
  dutyEstimatesRelations,
  htsAssignedCodeValidations,
  htsClassificationReviews,
  htsClassificationReviewsRelations,
  htsCodes,
  htsCodesRelations,
  htsEditions,
  htsEditionsRelations,
  htsRecommendationCandidates,
  htsRecommendationRuns,
  productClassificationAttributes,
  htsAutoApprovals,
  htsAutoApprovalHistory,
  htsClassificationJobs,
  cbpRulings,
  cbpRulingRelationships,
  classificationEvidence,
  htsLegalNotes,
  productClassificationProfiles,
  classificationAnswers,
  classificationQuestions,
  htsCodesFts,
  semanticSearchIndexMetadata,
  verifiedClassificationVersions,
  verifiedClassifications,
  productEnrichedProfiles,
  productWebResearchAutoRuns,
  productWebResearchCache,
  productWebResearchUsage,
  productComplianceWarnings,
  productMaterialProfiles,
  adcvdCases,
  adcvdCasesRelations,
  productAdcvdReviews,
  productAdcvdReviewsRelations,
  productTariffReviews,
  productTariffReviewsRelations,
  tariffMeasures,
  tariffMeasuresRelations,
  auditEvents,
  auditEventsRelations,
  complianceReports,
  complianceReportsRelations,
  products,
  productsRelations,
  shipments,
  shipmentsRelations,
};

export type Database = SqliteRemoteDatabase<typeof schema>;

type SqlValue = string | number | bigint | Uint8Array | null;

function bind(params: unknown[]) {
  return params as SqlValue[];
}

export type OpenSqliteOptions = {
  /**
   * Opt-in for offline tooling (e.g. one-off dump scripts) that must read a
   * SQLite file even when the API process is configured for Postgres.
   * Application modules must never set this.
   */
  allowUnderPostgres?: boolean;
};

export function assertSqliteProviderAllowed(context: string) {
  if (env.databaseProvider === "postgres") {
    throw new DatabaseConfigurationError(
      sqliteUnavailableUnderPostgresMessage(context),
    );
  }
}

export function resolveDatabasePath(databasePath: string) {
  if (databasePath === ":memory:") {
    return databasePath;
  }

  const absolutePath = path.isAbsolute(databasePath)
    ? databasePath
    : path.resolve(env.repoRoot, databasePath);

  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  return absolutePath;
}

export function openSqlite(
  databasePath = env.databasePath,
  options?: OpenSqliteOptions,
) {
  if (!options?.allowUnderPostgres) {
    assertSqliteProviderAllowed("openSqlite");
  }

  const resolvedPath = resolveDatabasePath(databasePath);
  const sqlite = new DatabaseSync(resolvedPath, {
    returnArrays: true,
  });

  // Required for relationship integrity across companies → shipments → children.
  sqlite.exec("PRAGMA foreign_keys = ON;");

  if (databasePath !== ":memory:") {
    fs.mkdirSync(storageRoot, { recursive: true });
  }

  return sqlite;
}

export function createDb(sqlite: DatabaseSync): Database {
  return drizzle(
    async (query, params, method) => {
      const statement = sqlite.prepare(query);
      const values = bind(params);

      if (method === "run") {
        statement.run(...values);
        return { rows: [] };
      }

      if (method === "get") {
        const row = statement.get(...values) as unknown[] | undefined;
        return { rows: row ?? [] };
      }

      const rows = statement.all(...values) as unknown as unknown[][];
      return { rows };
    },
    { schema },
  );
}

export function createDatabase(
  databasePath = env.databasePath,
  options?: OpenSqliteOptions,
) {
  const sqlite = openSqlite(databasePath, options);
  const db = createDb(sqlite);

  return {
    sqlite,
    db,
    close() {
      sqlite.close();
    },
  };
}

/**
 * Lazy default SQLite connection for local/dev/tests.
 * Never opened when DATABASE_PROVIDER=postgres — property access throws a
 * clear configuration error instead of silently writing ephemeral SQLite.
 */
let defaultSqliteHandle: ReturnType<typeof createDatabase> | null = null;

function getDefaultSqliteHandle() {
  assertSqliteProviderAllowed("database/client default connection");
  if (!defaultSqliteHandle) {
    defaultSqliteHandle = createDatabase();
  }
  return defaultSqliteHandle;
}

function createLazyProxy<T extends object>(resolve: () => T): T {
  return new Proxy({} as T, {
    get(_target, property) {
      const source = resolve();
      const value = Reflect.get(source, property, source);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(source)
        : value;
    },
    set(_target, property, value) {
      return Reflect.set(resolve(), property, value);
    },
    has(_target, property) {
      return Reflect.has(resolve(), property);
    },
    ownKeys() {
      return Reflect.ownKeys(resolve());
    },
    getOwnPropertyDescriptor(_target, property) {
      const descriptor = Reflect.getOwnPropertyDescriptor(resolve(), property);
      if (descriptor) {
        // Proxy invariants require configurable own keys.
        return { ...descriptor, configurable: true };
      }
      return undefined;
    },
  });
}

export const sqlite = createLazyProxy(
  () => getDefaultSqliteHandle().sqlite,
) as DatabaseSync;
export const db = createLazyProxy(() => getDefaultSqliteHandle().db);

export async function checkDatabase(database?: Database) {
  const target = database ?? getDefaultSqliteHandle().db;
  const rows = await target.all(sql`SELECT 1 AS ok`);
  const first = rows[0] as unknown;

  if (Array.isArray(first)) {
    return first[0] === 1;
  }

  return false;
}

/** Test helper — drop the cached default SQLite handle between cases. */
export function resetDefaultSqliteForTests() {
  if (defaultSqliteHandle) {
    try {
      defaultSqliteHandle.close();
    } catch {
      // ignore double-close in tests
    }
  }
  defaultSqliteHandle = null;
}
