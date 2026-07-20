/**
 * Fixture output locations.
 *
 * Separate from `generate.ts` so consumers (the verifier, both eval tiers, the
 * report) can learn where fixtures live without importing a module whose top
 * level regenerates them.
 */
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Gitignored: fixtures are generated, never committed. */
export const OUT_DIR = resolve(HERE, '.out');

export function caseDir(id: string): string {
  return join(OUT_DIR, id);
}

/** The git repo Tier 2 points the agent at. */
export function repoDir(id: string): string {
  return join(caseDir(id), 'repo');
}

/** The merge-base diff Tier 1 feeds to the prompt. */
export function diffPath(id: string): string {
  return join(caseDir(id), 'diff.txt');
}

export function groundTruthPath(id: string): string {
  return join(caseDir(id), 'ground-truth.json');
}
