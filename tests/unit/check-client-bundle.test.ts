import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

const script = join(process.cwd(), 'scripts', 'check-client-bundle.mjs');
let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

/** Runs the gate against a fake build whose only client chunk holds `contents`. */
function gate(contents: string) {
  dir = mkdtempSync(join(tmpdir(), 'bundle-'));
  mkdirSync(join(dir, '.next', 'static'), { recursive: true });
  writeFileSync(join(dir, '.next', 'static', 'chunk.js'), contents);
  return spawnSync(process.execPath, [script], {
    cwd: dir,
    env: { NODE_ENV: 'production', PATH: process.env.PATH, WORKER_SECRET: 'w'.repeat(32) },
    encoding: 'utf8',
  });
}

it('fails a client bundle that names NEXT_PUBLIC_SUPABASE_SECRET_KEY', () => {
  const leaked = gate('const k = process.env.NEXT_PUBLIC_SUPABASE_SECRET_KEY;');
  expect(leaked.status).toBe(1);
  expect(leaked.stderr).toContain('"NEXT_PUBLIC_SUPABASE_SECRET_KEY"');
  expect(gate('const ok = 1;').status).toBe(0);
});
