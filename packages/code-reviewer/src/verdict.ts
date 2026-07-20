#!/usr/bin/env node
/**
 * Derive the machine-readable verdict from a review file, for CI.
 *
 * stdout carries exactly one word — `PASS`, `FAIL`, or `MISSING` — so the
 * calling shell can capture it with a plain command substitution. Contract
 * violations go to stderr, one per line, prefixed so a human reading the job log
 * can tell them apart from the verdict. This mirrors the stdout/stderr split the
 * review CLI already uses (`cli.ts`): stdout is the machine surface.
 *
 * Exit code is always 0. A missing token is a reviewer outcome, not a tool
 * failure, and the action decides what to do about it (fail-closed to
 * `ai-cr:failed`). Exiting non-zero here would make `set -e` swallow that
 * decision.
 */
import { readFileSync } from 'node:fs';
import { parseReview } from './parse.js';

function main(): void {
  const path = process.argv[2];
  if (!path) {
    console.error('usage: corobimy-verdict <review-file>');
    console.log('MISSING');
    return;
  }

  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    console.error(`could not read ${path}: ${(err as Error).message}`);
    console.log('MISSING');
    return;
  }

  const result = parseReview(text);

  for (const violation of result.violations) {
    console.error(`contract-violation: ${violation}`);
  }

  console.log(result.verdict ?? 'MISSING');
}

main();
