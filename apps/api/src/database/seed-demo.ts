/**
 * Optional development seed with clearly labeled fictional demo data.
 *
 * - Safe to re-run: removes previous DEMO-* companies/shipments/products first
 * - Does NOT create uploaded documents (upload those live during a demo)
 */
import { inArray, like } from "drizzle-orm";
import { toMinorUnits } from "@clearentry/shared";
import { db } from "./client";
import { createId } from "./ids";
import { companies, documents, products, shipments } from "./schema";

const DEMO_COMPANY_CODES = ["DEMO-ATLAS", "DEMO-PACIFIC", "DEMO-MERIDIAN"] as const;

function daysFromNow(days: number) {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + days);
  return date;
}

async function clearPreviousDemoData() {
  const demoCompanies = await db
    .select({ id: companies.id })
    .from(companies)
    .where(inArray(companies.code, [...DEMO_COMPANY_CODES]));

  const companyIds = demoCompanies.map((row) => row.id);

  const demoShipmentsByReference = await db
    .select({ id: shipments.id })
    .from(shipments)
    .where(like(shipments.reference, "DEMO-%"));

  const demoShipmentsByCompany =
    companyIds.length > 0
      ? await db
          .select({ id: shipments.id })
          .from(shipments)
          .where(inArray(shipments.companyId, companyIds))
      : [];

  const shipmentIds = [
    ...new Set(
      [...demoShipmentsByReference, ...demoShipmentsByCompany].map(
        (row) => row.id,
      ),
    ),
  ];

  if (shipmentIds.length > 0) {
    await db.delete(documents).where(inArray(documents.shipmentId, shipmentIds));
    await db.delete(products).where(inArray(products.shipmentId, shipmentIds));
    await db.delete(shipments).where(inArray(shipments.id, shipmentIds));
  }

  if (companyIds.length > 0) {
    await db.delete(companies).where(inArray(companies.id, companyIds));
  }
}

async function seed() {
  console.log(
    "Seeding ClearEntry demo data (fictional, for local demos only)...",
  );
  await clearPreviousDemoData();

  const atlasId = createId();
  const pacificId = createId();
  const meridianId = createId();

  await db.insert(companies).values([
    {
      id: atlasId,
      name: "[DEMO] Atlas Import Partners",
      code: "DEMO-ATLAS",
      contactName: "Maya Chen",
      contactEmail: "maya.chen@demo-atlas.example",
      phone: "+1-415-555-0142",
      address: "1200 Market Street",
      city: "San Francisco",
      state: "CA",
      country: "United States",
      status: "active",
    },
    {
      id: pacificId,
      name: "[DEMO] Pacific Rim Trading",
      code: "DEMO-PACIFIC",
      contactName: "Jordan Blake",
      contactEmail: "jordan.blake@demo-pacific.example",
      phone: "+1-206-555-0198",
      address: "88 Pier Avenue",
      city: "Seattle",
      state: "WA",
      country: "United States",
      status: "active",
    },
    {
      id: meridianId,
      name: "[DEMO] Meridian Goods LLC",
      code: "DEMO-MERIDIAN",
      contactName: "Sofia Alvarez",
      contactEmail: "sofia.alvarez@demo-meridian.example",
      phone: "+1-305-555-0117",
      address: "450 Brickell Ave",
      city: "Miami",
      state: "FL",
      country: "United States",
      status: "inactive",
    },
  ]);

  const shipmentDefs = [
    {
      id: createId(),
      companyId: atlasId,
      reference: "DEMO-SHP-001",
      description: "[DEMO] Consumer electronics from Shenzhen",
      originCountry: "China",
      destinationCountry: "United States",
      supplier: "Shenzhen Bright Components",
      consignee: "Atlas Import Partners",
      transportationMode: "ocean",
      billOfLadingNumber: "DEMO-BOL-88021",
      containerNumber: "DEMOCU1234567",
      estimatedDeparture: daysFromNow(-12),
      estimatedArrival: daysFromNow(4),
      currency: "USD",
      status: "in_progress",
      products: [
        {
          sku: "DEMO-LCD-24",
          description: "24-inch LED monitor",
          htsCode: "8528.52.00",
          countryOfOrigin: "China",
          quantity: 120,
          unitOfMeasure: "EA",
          unitPriceMajor: 89.5,
          grossWeight: 840,
          netWeight: 720,
        },
        {
          sku: "DEMO-KB-101",
          description: "Wired USB keyboard",
          htsCode: "8471.60.20",
          countryOfOrigin: "China",
          quantity: 400,
          unitOfMeasure: "EA",
          unitPriceMajor: 12.25,
          grossWeight: 260,
          netWeight: 220,
        },
      ],
    },
    {
      id: createId(),
      companyId: atlasId,
      reference: "DEMO-SHP-002",
      description: "[DEMO] Apparel sample order",
      originCountry: "Vietnam",
      destinationCountry: "United States",
      supplier: "Saigon Textile Co.",
      consignee: "Atlas Import Partners",
      transportationMode: "air",
      billOfLadingNumber: "DEMO-AWB-44190",
      containerNumber: null,
      estimatedDeparture: daysFromNow(-3),
      estimatedArrival: daysFromNow(1),
      currency: "USD",
      status: "under_review",
      products: [
        {
          sku: "DEMO-TEE-M",
          description: "Cotton t-shirt, medium",
          htsCode: "6109.10.00",
          countryOfOrigin: "Vietnam",
          quantity: 800,
          unitOfMeasure: "EA",
          unitPriceMajor: 4.75,
          grossWeight: 190,
          netWeight: 160,
        },
        {
          sku: "DEMO-HOOD-L",
          description: "Fleece hoodie, large",
          htsCode: "6110.20.20",
          countryOfOrigin: "Vietnam",
          quantity: 250,
          unitOfMeasure: "EA",
          unitPriceMajor: 14.9,
          grossWeight: 210,
          netWeight: 175,
        },
        {
          sku: "DEMO-CAP-01",
          description: "Embroidered baseball cap",
          htsCode: "6505.00.60",
          countryOfOrigin: "Vietnam",
          quantity: 500,
          unitOfMeasure: "EA",
          unitPriceMajor: 3.4,
          grossWeight: 55,
          netWeight: 40,
        },
      ],
    },
    {
      id: createId(),
      companyId: pacificId,
      reference: "DEMO-SHP-003",
      description: "[DEMO] Industrial fasteners",
      originCountry: "Taiwan",
      destinationCountry: "United States",
      supplier: "Formosa Fastener Works",
      consignee: "Pacific Rim Trading",
      transportationMode: "ocean",
      billOfLadingNumber: "DEMO-BOL-22011",
      containerNumber: "DEMOTW7654321",
      estimatedDeparture: daysFromNow(-20),
      estimatedArrival: daysFromNow(-2),
      currency: "USD",
      status: "completed",
      products: [
        {
          sku: "DEMO-BOLT-M8",
          description: "M8 stainless bolt pack",
          htsCode: "7318.15.20",
          countryOfOrigin: "Taiwan",
          quantity: 1500,
          unitOfMeasure: "PKG",
          unitPriceMajor: 2.15,
          grossWeight: 980,
          netWeight: 900,
        },
        {
          sku: "DEMO-NUT-M8",
          description: "M8 hex nut pack",
          htsCode: "7318.16.00",
          countryOfOrigin: "Taiwan",
          quantity: 1500,
          unitOfMeasure: "PKG",
          unitPriceMajor: 1.05,
          grossWeight: 420,
          netWeight: 390,
        },
      ],
    },
    {
      id: createId(),
      companyId: pacificId,
      reference: "DEMO-SHP-004",
      description: "[DEMO] Kitchenware assortment",
      originCountry: "Mexico",
      destinationCountry: "United States",
      supplier: "Baja Housewares",
      consignee: "Pacific Rim Trading",
      transportationMode: "truck",
      billOfLadingNumber: "DEMO-TRK-9088",
      containerNumber: null,
      estimatedDeparture: daysFromNow(2),
      estimatedArrival: daysFromNow(5),
      currency: "USD",
      status: "draft",
      products: [
        {
          sku: "DEMO-PAN-10",
          description: "10-inch nonstick skillet",
          htsCode: "7615.10.30",
          countryOfOrigin: "Mexico",
          quantity: 300,
          unitOfMeasure: "EA",
          unitPriceMajor: 18.0,
          grossWeight: 360,
          netWeight: 300,
        },
        {
          sku: "DEMO-CUT-SET",
          description: "5-piece knife set",
          htsCode: "8211.91.50",
          countryOfOrigin: "Mexico",
          quantity: 180,
          unitOfMeasure: "SET",
          unitPriceMajor: 27.5,
          grossWeight: 210,
          netWeight: 170,
        },
      ],
    },
    {
      id: createId(),
      companyId: meridianId,
      reference: "DEMO-SHP-005",
      description: "[DEMO] Cancelled furniture trial order",
      originCountry: "Italy",
      destinationCountry: "United States",
      supplier: "Milano Living",
      consignee: "Meridian Goods LLC",
      transportationMode: "ocean",
      billOfLadingNumber: "DEMO-BOL-CANCEL",
      containerNumber: "DEMOIT5555555",
      estimatedDeparture: daysFromNow(-30),
      estimatedArrival: daysFromNow(-10),
      currency: "USD",
      status: "cancelled",
      products: [
        {
          sku: "DEMO-CHAIR-01",
          description: "Dining chair, oak finish",
          htsCode: "9401.61.40",
          countryOfOrigin: "Italy",
          quantity: 40,
          unitOfMeasure: "EA",
          unitPriceMajor: 95.0,
          grossWeight: 520,
          netWeight: 460,
        },
      ],
    },
  ] as const;

  for (const shipment of shipmentDefs) {
    await db.insert(shipments).values({
      id: shipment.id,
      companyId: shipment.companyId,
      reference: shipment.reference,
      description: shipment.description,
      originCountry: shipment.originCountry,
      destinationCountry: shipment.destinationCountry,
      supplier: shipment.supplier,
      consignee: shipment.consignee,
      transportationMode: shipment.transportationMode,
      billOfLadingNumber: shipment.billOfLadingNumber,
      containerNumber: shipment.containerNumber,
      estimatedDeparture: shipment.estimatedDeparture,
      estimatedArrival: shipment.estimatedArrival,
      currency: shipment.currency,
      status: shipment.status,
    });

    for (const product of shipment.products) {
      await db.insert(products).values({
        id: createId(),
        shipmentId: shipment.id,
        sku: product.sku,
        description: product.description,
        htsCode: product.htsCode,
        countryOfOrigin: product.countryOfOrigin,
        quantity: product.quantity,
        unitOfMeasure: product.unitOfMeasure,
        unitPrice: toMinorUnits(product.unitPriceMajor),
        grossWeight: product.grossWeight,
        netWeight: product.netWeight,
        notes: "[DEMO] Sample product line",
      });
    }
  }

  console.log("Demo seed complete.");
  console.log(`  Companies: ${DEMO_COMPANY_CODES.join(", ")}`);
  console.log("  Shipments: DEMO-SHP-001 … DEMO-SHP-005");
  console.log("  Documents: none (upload manually during the demo)");
  console.log(
    "  Labels: company names and shipment descriptions include [DEMO]",
  );
}

seed().catch((error) => {
  console.error("Demo seed failed:", error);
  process.exitCode = 1;
});
