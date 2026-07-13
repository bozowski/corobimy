import { config as loadDotenv } from 'dotenv';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Load .env from the package root (one level up from src/).
loadDotenv({ path: resolve(__dirname, '..', '.env') });

export interface ReviewerConfig {
  apiKey: string;
  model: string;
  /** Absolute path to the git repository the agent reviews. */
  repoRoot: string;
  /** Max characters returned by any single tool call before truncation. */
  maxToolOutputChars: number;
  /** Hard ceiling on agent reasoning/tool steps. */
  maxSteps: number;
}

function resolveRepoRoot(): string {
  const fromEnv = process.env.REVIEW_REPO_ROOT;
  if (fromEnv && fromEnv.trim().length > 0) {
    return resolve(fromEnv);
  }
  // Default: the corobimy repo root, two levels up from this package
  // (packages/code-reviewer/src -> packages/code-reviewer -> packages -> repo root).
  const guess = resolve(__dirname, '..', '..', '..');
  return guess;
}

export function loadConfig(): ReviewerConfig {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey || apiKey.includes('REPLACE_ME')) {
    throw new Error(
      'OPENROUTER_API_KEY is not set. Add it to packages/code-reviewer/.env ' +
        '(get a key at https://openrouter.ai/keys).',
    );
  }

  const repoRoot = resolveRepoRoot();
  if (!existsSync(resolve(repoRoot, '.git'))) {
    throw new Error(
      `REVIEW_REPO_ROOT "${repoRoot}" does not look like a git repository (no .git directory found).`,
    );
  }

  return {
    apiKey,
    model: process.env.REVIEWER_MODEL?.trim() || 'anthropic/claude-sonnet-4.5',
    repoRoot,
    maxToolOutputChars: Number(process.env.REVIEWER_MAX_TOOL_OUTPUT ?? 60_000),
    maxSteps: Number(process.env.REVIEWER_MAX_STEPS ?? 40),
  };
}
