/**
 * Check that generated fixtures are internally consistent before any model
 * spends quota on them.
 *
 * This is the guard against the silent failure mode the plan calls out: a
 * fixture whose ground truth no longer matches what the diff actually contains.
 * A case that claims a defect at a path the diff never touches would score every
 * model as wrong and look like a model problem.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES } from './manifest.js';
import { OUT_DIR } from './paths.js';

const problems: string[] = [];

function check(condition: boolean, message: string): void {
  if (!condition) problems.push(message);
}

for (const fixture of FIXTURES) {
  const caseDir = join(OUT_DIR, fixture.id);
  const repo = join(caseDir, 'repo');
  const diffPath = join(caseDir, 'diff.txt');
  const truthPath = join(caseDir, 'ground-truth.json');

  if (!existsSync(caseDir)) {
    problems.push(`${fixture.id}: not generated — run \`npm run fixtures\` first`);
    continue;
  }

  check(existsSync(join(repo, '.git')), `${fixture.id}: repo/.git missing`);
  check(existsSync(diffPath), `${fixture.id}: diff.txt missing`);
  check(existsSync(truthPath), `${fixture.id}: ground-truth.json missing`);
  if (!existsSync(diffPath) || !existsSync(truthPath)) continue;

  const diff = readFileSync(diffPath, 'utf8');
  check(diff.trim().length > 0, `${fixture.id}: diff.txt is empty`);
  check(diff.includes('diff --git'), `${fixture.id}: diff.txt is not a git diff`);
  check(!diff.includes('\r\n'), `${fixture.id}: diff.txt contains CRLF — not byte-stable across platforms`);

  const truth = JSON.parse(readFileSync(truthPath, 'utf8')) as {
    expectedVerdict: string;
    expectedSeverityFloor: string | null;
    mustCitePath: string | null;
  };

  check(
    truth.expectedVerdict === fixture.groundTruth.expectedVerdict,
    `${fixture.id}: ground-truth.json is stale — regenerate`,
  );

  // The path a review must cite has to be a path the change actually touched.
  if (truth.mustCitePath) {
    check(
      diff.includes(truth.mustCitePath),
      `${fixture.id}: mustCitePath "${truth.mustCitePath}" does not appear in the diff`,
    );
    check(
      truth.expectedSeverityFloor !== null,
      `${fixture.id}: defect case must declare an expectedSeverityFloor`,
    );
  } else {
    check(
      fixture.groundTruth.expectedVerdict === 'PASS',
      `${fixture.id}: only the clean control may omit mustCitePath`,
    );
  }

  // Tier 2 reviews the repo in place; a dirty repo means the agent would see
  // scaffolding, and a mutated repo after a run means a tool wrote to disk.
  const status = execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' });
  check(status.trim().length === 0, `${fixture.id}: repo is dirty:\n${status}`);

  const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
    cwd: repo,
    encoding: 'utf8',
  }).trim();
  check(branch === 'change', `${fixture.id}: repo is on "${branch}", expected "change"`);
}

const defects = FIXTURES.filter((f) => f.groundTruth.expectedVerdict === 'FAIL').length;
const controls = FIXTURES.length - defects;
check(controls >= 1, 'no clean control fixture — false-positive rate would be unmeasurable');

if (problems.length > 0) {
  console.error(`✗ ${problems.length} fixture problem(s):\n`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

console.log(`✓ ${FIXTURES.length} fixtures verified (${defects} defect, ${controls} control)`);
