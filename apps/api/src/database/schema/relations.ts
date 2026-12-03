import { relations } from "drizzle-orm";
import { companies } from "./companies";
import {
  documentComparisonResults,
  documentComparisons,
} from "./document-comparisons";
import { documentExtractions } from "./document-extractions";
import { extractionJobs } from "./extraction-jobs";
import { documents } from "./documents";
import {
  dutyEstimates,
  htsClassificationReviews,
  htsCodes,
  htsEditions,
} from "./hts";
import { products } from "./products";
import { shipments } from "./shipments";
import {
  adcvdCases,
  productAdcvdReviews,
  productTariffReviews,
  tariffMeasures,
} from "./trade-remedies";
import { auditEvents, complianceReports } from "./compliance-reports";

export const companiesRelations = relations(companies, ({ many }) => ({
  shipments: many(shipments),
}));

export const shipmentsRelations = relations(shipments, ({ one, many }) => ({
  company: one(companies, {
    fields: [shipments.companyId],
    references: [companies.id],
  }),
  products: many(products),
  documents: many(documents),
  documentExtractions: many(documentExtractions),
  extractionJobs: many(extractionJobs),
  documentComparisons: many(documentComparisons),
  htsClassificationReviews: many(htsClassificationReviews),
  dutyEstimates: many(dutyEstimates),
  productTariffReviews: many(productTariffReviews),
  productAdcvdReviews: many(productAdcvdReviews),
  complianceReports: many(complianceReports),
  auditEvents: many(auditEvents),
}));

export const productsRelations = relations(products, ({ one, many }) => ({
  shipment: one(shipments, {
    fields: [products.shipmentId],
    references: [shipments.id],
  }),
  sourceDocument: one(documents, {
    fields: [products.sourceDocumentId],
    references: [documents.id],
  }),
  sourceExtraction: one(documentExtractions, {
    fields: [products.sourceExtractionId],
    references: [documentExtractions.id],
  }),
  dutyEstimates: many(dutyEstimates),
  productTariffReviews: many(productTariffReviews),
  productAdcvdReviews: many(productAdcvdReviews),
}));

export const documentsRelations = relations(documents, ({ one, many }) => ({
  shipment: one(shipments, {
    fields: [documents.shipmentId],
    references: [shipments.id],
  }),
  extractions: many(documentExtractions),
  extractionJobs: many(extractionJobs),
}));

export const documentExtractionsRelations = relations(
  documentExtractions,
  ({ one }) => ({
    document: one(documents, {
      fields: [documentExtractions.documentId],
      references: [documents.id],
    }),
    shipment: one(shipments, {
      fields: [documentExtractions.shipmentId],
      references: [shipments.id],
    }),
  }),
);

export const extractionJobsRelations = relations(extractionJobs, ({ one }) => ({
  document: one(documents, {
    fields: [extractionJobs.documentId],
    references: [documents.id],
  }),
  shipment: one(shipments, {
    fields: [extractionJobs.shipmentId],
    references: [shipments.id],
  }),
  extraction: one(documentExtractions, {
    fields: [extractionJobs.extractionId],
    references: [documentExtractions.id],
  }),
}));

export const documentComparisonsRelations = relations(
  documentComparisons,
  ({ one, many }) => ({
    shipment: one(shipments, {
      fields: [documentComparisons.shipmentId],
      references: [shipments.id],
    }),
    invoiceDocument: one(documents, {
      fields: [documentComparisons.invoiceDocumentId],
      references: [documents.id],
    }),
    packingListDocument: one(documents, {
      fields: [documentComparisons.packingListDocumentId],
      references: [documents.id],
    }),
    invoiceExtraction: one(documentExtractions, {
      fields: [documentComparisons.invoiceExtractionId],
      references: [documentExtractions.id],
    }),
    packingListExtraction: one(documentExtractions, {
      fields: [documentComparisons.packingListExtractionId],
      references: [documentExtractions.id],
    }),
    results: many(documentComparisonResults),
  }),
);

export const documentComparisonResultsRelations = relations(
  documentComparisonResults,
  ({ one }) => ({
    comparison: one(documentComparisons, {
      fields: [documentComparisonResults.comparisonId],
      references: [documentComparisons.id],
    }),
  }),
);

export const htsEditionsRelations = relations(htsEditions, ({ many }) => ({
  codes: many(htsCodes),
  reviews: many(htsClassificationReviews),
  dutyEstimates: many(dutyEstimates),
}));

export const htsCodesRelations = relations(htsCodes, ({ one }) => ({
  edition: one(htsEditions, {
    fields: [htsCodes.editionId],
    references: [htsEditions.id],
  }),
}));

export const htsClassificationReviewsRelations = relations(
  htsClassificationReviews,
  ({ one }) => ({
    product: one(products, {
      fields: [htsClassificationReviews.productId],
      references: [products.id],
    }),
    shipment: one(shipments, {
      fields: [htsClassificationReviews.shipmentId],
      references: [shipments.id],
    }),
    edition: one(htsEditions, {
      fields: [htsClassificationReviews.referenceEditionId],
      references: [htsEditions.id],
    }),
  }),
);

export const dutyEstimatesRelations = relations(dutyEstimates, ({ one }) => ({
  shipment: one(shipments, {
    fields: [dutyEstimates.shipmentId],
    references: [shipments.id],
  }),
  product: one(products, {
    fields: [dutyEstimates.productId],
    references: [products.id],
  }),
  edition: one(htsEditions, {
    fields: [dutyEstimates.htsEditionId],
    references: [htsEditions.id],
  }),
}));

export const tariffMeasuresRelations = relations(tariffMeasures, ({ many }) => ({
  reviews: many(productTariffReviews),
}));

export const productTariffReviewsRelations = relations(
  productTariffReviews,
  ({ one }) => ({
    shipment: one(shipments, {
      fields: [productTariffReviews.shipmentId],
      references: [shipments.id],
    }),
    product: one(products, {
      fields: [productTariffReviews.productId],
      references: [products.id],
    }),
    measure: one(tariffMeasures, {
      fields: [productTariffReviews.tariffMeasureId],
      references: [tariffMeasures.id],
    }),
    edition: one(htsEditions, {
      fields: [productTariffReviews.htsEditionId],
      references: [htsEditions.id],
    }),
  }),
);

export const adcvdCasesRelations = relations(adcvdCases, ({ many }) => ({
  reviews: many(productAdcvdReviews),
}));

export const productAdcvdReviewsRelations = relations(
  productAdcvdReviews,
  ({ one }) => ({
    product: one(products, {
      fields: [productAdcvdReviews.productId],
      references: [products.id],
    }),
    shipment: one(shipments, {
      fields: [productAdcvdReviews.shipmentId],
      references: [shipments.id],
    }),
    adcvdCase: one(adcvdCases, {
      fields: [productAdcvdReviews.adcvdCaseId],
      references: [adcvdCases.id],
    }),
  }),
);

export const complianceReportsRelations = relations(
  complianceReports,
  ({ one }) => ({
    shipment: one(shipments, {
      fields: [complianceReports.shipmentId],
      references: [shipments.id],
    }),
  }),
);

export const auditEventsRelations = relations(auditEvents, ({ one }) => ({
  shipment: one(shipments, {
    fields: [auditEvents.shipmentId],
    references: [shipments.id],
  }),
}));
