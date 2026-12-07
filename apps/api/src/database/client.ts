import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { sql } from "drizzle-orm";
import { drizzle, type SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
import { env } from "../config";
import { storageRoot } from "../storage/paths";
import {
  bugReports,
  companies,
  companiesRelations,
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

export function openSqlite(databasePath = env.databasePath) {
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

export function createDatabase(databasePath = env.databasePath) {
  const sqlite = openSqlite(databasePath);
  const db = createDb(sqlite);

  return {
    sqlite,
    db,
    close() {
      sqlite.close();
    },
  };
}

const defaultDatabase = createDatabase();

export const sqlite = defaultDatabase.sqlite;
export const db = defaultDatabase.db;

export async function checkDatabase(database: Database = db) {
  const rows = await database.all(sql`SELECT 1 AS ok`);
  const first = rows[0] as unknown;

  if (Array.isArray(first)) {
    return first[0] === 1;
  }

  return false;
}
