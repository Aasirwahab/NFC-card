/**
 * Postgres rejects a malformed uuid with error 22P02, which surfaces as a 500. Check the
 * shape of any `[id]` route segment with this before it reaches a query, and answer 404.
 *
 * The pattern is Postgres's own (any hex in 8-4-4-4-12), not the stricter RFC-version
 * check, so every id the database can hold passes.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID.test(value);
}
