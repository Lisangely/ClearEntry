# Compliance Reports & Audit Trail (Local MVP)

ClearEntry can generate immutable **compliance report snapshots** for a shipment, export them to PDF/Excel, and retain a chronological **audit history**.

These reports are **internal workflow summaries**. They are not official customs rulings, entry filings, or legal certifications of import compliance.

## Generate a report

```bash
curl -X POST http://127.0.0.1:3001/api/shipments/<shipment-id>/compliance-reports \
  -H "Content-Type: application/json" \
  -d "{\"forceNewVersion\":false}"
```

Identical accidental retries with the same content checksum return the existing latest snapshot (HTTP 200). Use `"forceNewVersion": true` after meaningful changes when you still want an explicit new version.

## Exports

```bash
curl -OJ http://127.0.0.1:3001/api/compliance-reports/<report-id>/pdf
curl -OJ http://127.0.0.1:3001/api/compliance-reports/<report-id>/excel
```

Exports are generated from the stored snapshot, not from live mutable shipment state.

## Audit history

```bash
curl "http://127.0.0.1:3001/api/shipments/<shipment-id>/audit-history"
```

Audit events are append-only. The local MVP does not invent actor identities before authentication exists.

## UI

Shipment Details tabs:

- **Compliance Report** — generate, review readiness, export PDF/Excel
- **Audit History** — chronological event timeline with filters
