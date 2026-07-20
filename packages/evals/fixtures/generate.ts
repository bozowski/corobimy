/**
 * Materialize every fixture case as a real git repository plus a text diff.
 *
 * Layout, one directory per case:
 *
 *   fixtures/.out/<id>/repo/              a git repo, base on `main`, defect on `change`
 *   fixtures/.out/<id>/diff.txt           the merge-base diff, for Tier 1
 *   fixtures/.out/<id>/ground-truth.json  the resolved expectations, for scoring
 *
 * The diff and the JSON live *outside* the repo on purpose: the repo must be
 * clean when Tier 2 points the agent at it, or the agent's own `git diff` would
 * see eval scaffolding and review that instead.
 *
 * Determinism matters because this runs on Windows locally and Linux in CI. The
 * committer identity, the commit dates, `core.autocrlf=false`, and a
 * `* -text` gitattributes rule together make the diffs byte-identical on both.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { FIXTURES } from './manifest.js';
import { OUT_DIR, caseDir, repoDir } from './paths.js';
import type { FixtureCase } from './types.js';

/** Frozen so commit SHAs — not just diff bytes — are reproducible. */
const FIXED_DATE = '2026-01-01T00:00:00+00:00';
const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_DATE: FIXED_DATE,
  GIT_COMMITTER_DATE: FIXED_DATE,
  GIT_AUTHOR_NAME: 'corobimy evals',
  GIT_AUTHOR_EMAIL: 'evals@corobimy.invalid',
  GIT_COMMITTER_NAME: 'corobimy evals',
  GIT_COMMITTER_EMAIL: 'evals@corobimy.invalid',
  // Keep a developer's system/global git config out of the fixture repos — a
  // stray core.autocrlf or commit.gpgsign would make output machine-dependent.
  // Git reads a missing config file as an empty one.
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: resolve(OUT_DIR, 'no-global-gitconfig'),
};

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8' });
}

/** Write `content` to `repo/relPath`, creating parent directories. */
function writeTreeFile(repo: string, relPath: string, content: string): void {
  const full = join(repo, relPath);
  mkdirSync(dirname(full), { recursive: true });
  // Explicit \n: the tree literals are LF and must stay LF on Windows too.
  writeFileSync(full, content, { encoding: 'utf8' });
}

function materialize(fixture: FixtureCase): void {
  const dir = caseDir(fixture.id);
  const repo = repoDir(fixture.id);
  mkdirSync(repo, { recursive: true });

  git(repo, ['init', '-b', 'main', '--quiet']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  git(repo, ['config', 'user.name', 'corobimy evals']);
  git(repo, ['config', 'user.email', 'evals@corobimy.invalid']);
  git(repo, ['config', 'commit.gpgsign', 'false']);

  // Belt and braces with core.autocrlf: no eol normalization, ever.
  writeTreeFile(repo, '.gitattributes', '* -text\n');

  for (const [path, content] of Object.entries(fixture.base)) {
    writeTreeFile(repo, path, content);
  }
  git(repo, ['add', '--all']);
  git(repo, ['commit', '--quiet', '-m', 'Base tree']);

  git(repo, ['checkout', '--quiet', '-b', 'change']);
  for (const [path, content] of Object.entries(fixture.change)) {
    if (content === null) {
      git(repo, ['rm', '--quiet', path]);
    } else {
      writeTreeFile(repo, path, content);
    }
  }
  git(repo, ['add', '--all']);
  git(repo, ['commit', '--quiet', '-m', fixture.description]);

  // The same invocation the reviewer makes in CI, so Tier 1 sees exactly what
  // Tier 2's agent would fetch for itself.
  const diff = git(repo, ['diff', '--merge-base', 'main']);
  if (!diff.trim()) {
    throw new Error(`fixture "${fixture.id}" produced an empty diff — the change is a no-op`);
  }

  writeFileSync(join(dir, 'diff.txt'), diff, 'utf8');
  writeFileSync(
    join(dir, 'ground-truth.json'),
    JSON.stringify(
      {
        id: fixture.id,
        description: fixture.description,
        rule: fixture.rule,
        repo: 'repo',
        diff: 'diff.txt',
        changedPaths: Object.keys(fixture.change),
        ...fixture.groundTruth,
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  const status = git(repo, ['status', '--porcelain']);
  if (status.trim()) {
    throw new Error(`fixture "${fixture.id}" repo is dirty after generation:\n${status}`);
  }

  console.log(`  ✓ ${fixture.id.padEnd(22)} ${diff.split('\n').length} diff lines`);
}

function main(): void {
  console.log(`Generating ${FIXTURES.length} fixtures into ${OUT_DIR}`);
  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(OUT_DIR, { recursive: true });

  for (const fixture of FIXTURES) {
    materialize(fixture);
  }

  console.log(`\nDone. ${FIXTURES.length} fixtures ready.`);
}

main();
