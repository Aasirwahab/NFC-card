import { describe, expect, it } from 'vitest';
import { serverEnvSchema } from '@/lib/env.schema';

/** The smallest environment that should boot. */
const valid = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
  NEXT_PUBLIC_APP_URL: 'https://taplead.app',
  WORKER_SECRET: 'a'.repeat(32),
  CRON_SECRET: 'b'.repeat(32),
};

describe('server environment (§22.3)', () => {
  it('accepts a minimal valid environment and applies defaults', () => {
    const parsed = serverEnvSchema.parse(valid);
    expect(parsed.JOB_CONCURRENCY).toBe(4);
    expect(parsed.JOB_BATCH).toBe(10);
    expect(parsed.CHAT_ENABLED).toBe(true);
    expect(parsed.MODEL_PITCH).toBe('mock');
  });

  it('rejects a missing required secret (Phase 0 done-when)', () => {
    for (const key of Object.keys(valid) as (keyof typeof valid)[]) {
      const without: Partial<typeof valid> = { ...valid };
      delete without[key];
      const result = serverEnvSchema.safeParse(without);
      expect(result.success, `removing ${key} should fail`).toBe(false);
    }
  });

  it('rejects a short worker or cron secret', () => {
    expect(serverEnvSchema.safeParse({ ...valid, WORKER_SECRET: 'short' }).success).toBe(false);
    expect(serverEnvSchema.safeParse({ ...valid, CRON_SECRET: 'short' }).success).toBe(false);
  });

  it('requires Upstash in production only, so limits cannot be silently off', () => {
    const prod = {
      ...valid,
      VERCEL_ENV: 'production',
      MODEL_PROVIDER: 'openrouter',
      MODEL_PITCH: 'anthropic/claude-x',
      MODEL_CHAT: 'anthropic/claude-x',
      MODEL_API_KEY: 'key',
    };
    const result = serverEnvSchema.safeParse(prod);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path[0])).toEqual([
      'UPSTASH_REDIS_REST_URL',
      'UPSTASH_REDIS_REST_TOKEN',
    ]);
    expect(
      serverEnvSchema.safeParse({
        ...prod,
        UPSTASH_REDIS_REST_URL: 'https://redis.example.com',
        UPSTASH_REDIS_REST_TOKEN: 'token',
      }).success,
    ).toBe(true);
    expect(serverEnvSchema.safeParse({ ...valid, VERCEL_ENV: 'preview' }).success).toBe(true);
    expect(serverEnvSchema.safeParse(valid).success).toBe(true);
  });

  it('refuses mock models and non-ZDR routing in production only', () => {
    const prod = {
      ...valid,
      VERCEL_ENV: 'production',
      UPSTASH_REDIS_REST_URL: 'https://redis.example.com',
      UPSTASH_REDIS_REST_TOKEN: 'token',
      MODEL_PITCH: 'mock',
      MODEL_CHAT: 'mock',
    };
    const result = serverEnvSchema.safeParse(prod);
    expect(result.error?.issues.map((i) => i.path[0])).toEqual([
      'MODEL_PITCH',
      'MODEL_CHAT',
      'MODEL_PROVIDER',
    ]);
    const real = {
      ...prod,
      MODEL_PITCH: 'anthropic/claude-x',
      MODEL_CHAT: 'anthropic/claude-x',
      MODEL_API_KEY: 'key',
    };
    expect(serverEnvSchema.safeParse({ ...real, MODEL_PROVIDER: 'gateway' }).success).toBe(false);
    expect(serverEnvSchema.safeParse({ ...real, MODEL_PROVIDER: 'openrouter' }).success).toBe(true);
    // Local, test and preview keep the offline mock.
    expect(serverEnvSchema.safeParse({ ...prod, VERCEL_ENV: 'preview' }).success).toBe(true);
    expect(serverEnvSchema.safeParse({ ...prod, VERCEL_ENV: undefined }).success).toBe(true);
  });

  it('refuses a Resend key with no sender, rather than failing on the first alert', () => {
    expect(serverEnvSchema.safeParse({ ...valid, RESEND_API_KEY: 're_123' }).success).toBe(false);
    expect(
      serverEnvSchema.safeParse({
        ...valid,
        RESEND_API_KEY: 're_123',
        EMAIL_FROM: 'INSIGNAR <alerts@taplead.app>',
      }).success,
    ).toBe(true);
  });

  it('refuses any real search provider without a key, serpapi included (T-010)', () => {
    for (const SEARCH_PROVIDER of ['brave', 'serper', 'serpapi']) {
      expect(serverEnvSchema.safeParse({ ...valid, SEARCH_PROVIDER }).success).toBe(false);
      expect(
        serverEnvSchema.safeParse({ ...valid, SEARCH_PROVIDER, SEARCH_API_KEY: 'k' }).success,
      ).toBe(true);
    }
    expect(serverEnvSchema.safeParse({ ...valid, SEARCH_PROVIDER: 'mock' }).success).toBe(true);
  });

  it('rejects a malformed URL rather than booting half-configured', () => {
    expect(serverEnvSchema.safeParse({ ...valid, SUPABASE_URL: 'not-a-url' }).success).toBe(false);
  });

  it('treats a blank optional value as unset, not as invalid', () => {
    // .env files carry unset variables as empty strings.
    const parsed = serverEnvSchema.parse({
      ...valid,
      UPSTASH_REDIS_REST_URL: '',
      MODEL_API_KEY: '',
      RESEND_API_KEY: '',
    });
    expect(parsed.UPSTASH_REDIS_REST_URL).toBeUndefined();
    expect(parsed.MODEL_API_KEY).toBeUndefined();
  });

  it('turns the chat kill switch into a boolean', () => {
    expect(serverEnvSchema.parse({ ...valid, CHAT_ENABLED: 'false' }).CHAT_ENABLED).toBe(false);
    expect(serverEnvSchema.safeParse({ ...valid, CHAT_ENABLED: 'yes' }).success).toBe(false);
  });
});
