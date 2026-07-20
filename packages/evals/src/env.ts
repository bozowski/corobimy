/**
 * Resolve the OpenRouter key without duplicating it.
 *
 * The reviewer package already holds a working key in its own `.env`. Copying
 * it into a second dotenv file means two places to rotate and two chances to
 * commit it, so this package reads its own `.env` if present and otherwise
 * falls back to the reviewer's. The resolved value is handed to the promptfoo
 * child process explicitly rather than written to disk.
 */
import { config as loadDotenv } from 'dotenv';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const PACKAGE_ROOT = resolve(HERE, '..');
const REVIEWER_ENV = resolve(PACKAGE_ROOT, '..', 'code-reviewer', '.env');

let loaded = false;

function ensureLoaded(): void {
  if (loaded) return;
  const own = resolve(PACKAGE_ROOT, '.env');
  if (existsSync(own)) loadDotenv({ path: own });
  if (!process.env.OPENROUTER_API_KEY && existsSync(REVIEWER_ENV)) {
    loadDotenv({ path: REVIEWER_ENV });
  }
  loaded = true;
}

export function openRouterKey(): string {
  ensureLoaded();
  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (!key || key.includes('REPLACE_ME')) {
    throw new Error(
      'OPENROUTER_API_KEY is not set. Add it to packages/evals/.env or ' +
        'packages/code-reviewer/.env (https://openrouter.ai/keys).',
    );
  }
  return key;
}

/** Read an integer env var with a default, so run parameters land in one place. */
export function envInt(name: string, fallback: number): number {
  ensureLoaded();
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}
