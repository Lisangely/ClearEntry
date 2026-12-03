import {
  emptyPackingList,
  emptyTransportDocument,
  toMinorUnits,
  type PackingLine,
} from "@clearentry/shared";

export { emptyPackingList, emptyTransportDocument, toMinorUnits };

export function withPackingLinesSafe(lines: PackingLine[]): PackingLine[] {
  return lines.map((line) => ({
    ...line,
    selected: line.selected !== false,
    manuallyEdited: Boolean(line.manuallyEdited),
    unitPrice: line.unitPrice ?? null,
    // Preserve Ext.Bid / COO / document HTS from OCR and reviewer edits.
    lineTotal: line.lineTotal ?? null,
    countryOfOrigin: line.countryOfOrigin ?? null,
    documentHtsCode: line.documentHtsCode ?? null,
    fdaReference: line.fdaReference ?? null,
    productName: line.productName ?? null,
    packages: line.packages ?? null,
    grossWeight: line.grossWeight ?? null,
    netWeight: line.netWeight ?? null,
    dimensions: line.dimensions ?? null,
    packageReferences: line.packageReferences ?? null,
  }));
}
