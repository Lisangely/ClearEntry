import { createApp } from "../src/app.ts";

const app = createApp();

const health = await app.request("/api/health");
const dash = await app.request("/api/dashboard/summary");
const missing = await app.request("/api/shipments/not-a-real-id");
const invalid = await app.request("/api/companies", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ name: "", code: "", country: "" }),
});

const dashboard = await dash.json();
const distribution = Object.fromEntries(
  dashboard.data.statusDistribution.map((row) => [row.status, row.count]),
);

console.log(
  JSON.stringify(
    {
      health: await health.json(),
      totals: dashboard.data.totals,
      statusDistribution: distribution,
      recentShipments: dashboard.data.recentShipments.length,
      missingShipment: {
        status: missing.status,
        body: await missing.json(),
      },
      invalidCompany: {
        status: invalid.status,
        body: await invalid.json(),
      },
    },
    null,
    2,
  ),
);
