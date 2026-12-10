/**
 * Thrown when the process is misconfigured for the selected database provider.
 * Messages must never include DATABASE_URL or other secrets.
 */
export class DatabaseConfigurationError extends Error {
  readonly code = "DATABASE_CONFIGURATION_ERROR";

  constructor(message: string) {
    super(message);
    this.name = "DatabaseConfigurationError";
  }
}

export function sqliteUnavailableUnderPostgresMessage(context: string) {
  return (
    `SQLite is not available when DATABASE_PROVIDER=postgres (${context}). ` +
    "Use the shared Postgres pool / dual-path repository instead. " +
    "Fix DATABASE_PROVIDER or migrate the calling module off SQLite."
  );
}

export function missingDatabaseUrlMessage() {
  return (
    "DATABASE_URL is required when DATABASE_PROVIDER=postgres. " +
    "Set a postgres:// or postgresql:// connection string (Supabase pooler URL on beta)."
  );
}

export function invalidDatabaseUrlMessage() {
  return (
    "DATABASE_URL must be a postgres:// or postgresql:// connection string " +
    "when DATABASE_PROVIDER=postgres."
  );
}
