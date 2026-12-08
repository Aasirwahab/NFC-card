/**
 * Build gate — spec Phase 0: "deliberately removing one environment variable fails
 * the build rather than the request."
 *
 * Runs as `prebuild`. Loads the same .env files Next.js would, then validates both
 * halves of the environment against the one Zod schema in lib/env.schema.ts.
 */
import { config as loadEnv } from 'dotenv';
import { clientEnvSchema, formatEnvIssues, serverEnvSchema } from '../lib/env.schema';

// Next.js load order: .env, .env.[mode], .env.local, .env.[mode].local (last wins).
// dotenv does not overwrite already-set keys, so load highest priority first.
const mode = process.env.NODE_ENV ?? 'development';
for (const file of [`.env.${mode}.local`, '.env.local', `.env.${mode}`, '.env']) {
  loadEnv({ path: file, quiet: true });
}

const results = [
  { label: 'server', result: serverEnvSchema.safeParse(process.env) },
  { label: 'public', result: clientEnvSchema.safeParse(process.env) },
];

const failures = results.filter((r) => !r.result.success);

if (failures.length > 0) {
  console.error('\nEnvironment check failed.\n');
  for (const { label, result } of failures) {
    if (!result.success) {
      console.error(`${label} environment:\n${formatEnvIssues(result.error)}\n`);
    }
  }
  console.error('Copy .env.example to .env.local and fill in the missing values.\n');
  process.exit(1);
}

// Not a failure: a hard stop would block unrelated hotfix deploys of a live app. But a
// production deploy on the mock pitch model writes no pitches (enrich is switched off),
// so every prospect gets the template page; say so where the build log cannot be missed.
if (
  (process.env.VERCEL_ENV ?? '') === 'production' &&
  (!process.env.MODEL_PITCH?.trim() || process.env.MODEL_PITCH.trim() === 'mock')
) {
  console.warn(
    '\n!! WARNING: VERCEL_ENV=production but MODEL_PITCH is "mock" or unset.\n' +
      '!! No pitches will be written; prospects see the template page and /api/health\n' +
      '!! reports checks.enrichment: "degraded". Set MODEL_PITCH and MODEL_API_KEY.\n',
  );
}

// Same idea for chat: with the mock model, visitors get canned answers. Loud, not fatal.
if (
  (process.env.VERCEL_ENV ?? '') === 'production' &&
  (process.env.CHAT_ENABLED ?? 'true').trim() !== 'false' &&
  (!process.env.MODEL_CHAT?.trim() || process.env.MODEL_CHAT.trim() === 'mock')
) {
  console.warn(
    '\n!! WARNING: VERCEL_ENV=production, CHAT_ENABLED is on, but MODEL_CHAT is "mock" or unset.\n' +
      '!! Visitors will get canned chat replies and /api/health reports checks.chat: "degraded".\n' +
      '!! Set MODEL_CHAT and MODEL_API_KEY, or set CHAT_ENABLED=false.\n',
  );
}

// A short webhook secret is easy to brute-force. Warn only: a hard stop could block a
// deploy of a live app whose secret we cannot see from here.
const calSecret = process.env.CAL_WEBHOOK_SECRET?.trim();
if (calSecret && calSecret.length < 24) {
  console.warn(
    '\n!! WARNING: CAL_WEBHOOK_SECRET is shorter than 24 characters. Use a long random value.\n',
  );
}

console.log('Environment check passed.');
