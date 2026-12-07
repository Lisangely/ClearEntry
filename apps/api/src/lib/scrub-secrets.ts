/**
 * Best-effort redaction so bug reports never persist obvious secrets/docs payloads.
 * Does not claim to catch every secret format — UI also warns reporters.
 */
const SECRET_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  {
    pattern:
      /\b(sk|pk|rk|api|token|secret|password|passwd|bearer)[-_]?[a-z0-9]*\s*[:=]\s*['"]?[^\s'"]{8,}/gi,
    replacement: "[redacted-credential]",
  },
  {
    pattern: /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
    replacement: "[redacted-jwt]",
  },
  {
    pattern: /\b(sbp?_|supabase)[a-z0-9_-]{20,}\b/gi,
    replacement: "[redacted-supabase-key]",
  },
  {
    pattern: /\bAKIA[0-9A-Z]{16}\b/g,
    replacement: "[redacted-aws-key]",
  },
  {
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    replacement: "[redacted-private-key]",
  },
];

export function scrubSecrets(input: string): string {
  let value = input;
  for (const { pattern, replacement } of SECRET_PATTERNS) {
    value = value.replace(pattern, replacement);
  }
  return value;
}
