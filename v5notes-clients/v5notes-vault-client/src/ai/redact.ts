/**
 * Client-side secret redaction mirror (matches Rust `ai::redact::redact_sensitive_text`).
 * Used for previewing redacted context and non-Tauri browser fallback.
 */
export function redactSensitiveText(input: string): string {
  if (!input) return ''
  let out = input
  // PEM private key blocks
  out = out.replace(
    /-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/g,
    '[REDACTED:PRIVATE_KEY]',
  )
  // Known API key prefixes
  out = out.replace(/\b(?:sk-ant-|sk-proj-)[A-Za-z0-9_.-]{12,}\b/g, '[REDACTED:SECRET]')
  out = out.replace(/\b(?:sk-|ghp_|github_pat_|AKIA)[A-Za-z0-9_.-]{16,}\b/g, '[REDACTED:SECRET]')
  out = out.replace(/\bv5m_[A-Za-z0-9_.-]{12,}\b/g, '[REDACTED:SECRET]')
  // Bearer tokens
  out = out.replace(/Bearer\s+[A-Za-z0-9_.\-=+/]{12,}/g, 'Bearer [REDACTED:BEARER]')
  // Key-value secrets (password / api_key / secret_key / access_token)
  out = out.replace(
    /((?:password|passwd|api_key|apikey|secret_key|access_token)\s*[:=]\s*)([^\s\r\n]{4,})/gi,
    (_m, prefix: string, value: string) =>
      value.startsWith('[REDACTED') ? `${prefix}${value}` : `${prefix}[REDACTED:SECRET]`,
  )
  return out
}
