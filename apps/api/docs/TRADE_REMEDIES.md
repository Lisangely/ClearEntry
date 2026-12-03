# Additional Tariffs & AD/CVD Review (Local MVP)

ClearEntry helps users research **possible** additional U.S. tariff measures and AD/CVD exposure. It does **not** automatically determine legal applicability or invent rates.

## Authoritative sources

- USITC HTS: https://hts.usitc.gov/
- CBP Trade: https://www.cbp.gov/trade
- Commerce Trade.gov: https://www.trade.gov/
- AD/CVD Search: https://access.trade.gov/adcvd

Prefer official structured datasets and manually verified source records. ClearEntry does not invent undocumented public APIs.

## Local import gate

Measure and AD/CVD case imports reuse `HTS_IMPORT_TOKEN` (default `local-hts-import`). This is a development control, not production authentication.

```bash
curl -X POST http://127.0.0.1:3001/api/tariff-measures/import \
  -H "Content-Type: application/json" \
  -d @verified-measures.json

curl -X POST http://127.0.0.1:3001/api/adcvd-cases/import \
  -H "Content-Type: application/json" \
  -d @verified-adcvd-cases.json
```

## Critical rules

- Never invent tariff percentages or AD/CVD case numbers.
- An HTS or country match is not proof of applicability.
- Written AD/CVD scope controls applicability.
- Producer/exporter-specific rates are never applied when parties are unknown.
- Unverified measures are never added into duty totals.
- Incomplete results are labeled **Partial Estimate — Additional Review Required**.

## Synthetic fixtures

`apps/api/src/modules/trade-remedies/fixtures/synthetic-trade-remedy-seed.json` is clearly labeled synthetic test data. It is **not** official tariff or AD/CVD content.
