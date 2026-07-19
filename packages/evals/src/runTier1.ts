/**
 * `npm run eval:tier1` — run the prompt-level evals.
 *
 * A thin wrapper around the promptfoo CLI that does three things the CLI cannot:
 * fails early with a useful message when fixtures or the candidate snapshot are
 * missing, hands the API key to the child process without writing it to a second
 * dotenv file, and projects the request cost before spending any of it.
 *
 * Tier 1 is one request per (fixture, model) pair, so the projection is exact
 * rather than worst-case — that only gets interesting in Tier 2, where each case
 * can cost up to `maxSteps` requests.
 *
 * Extra CLI arguments pass straight through, so `npm run eval:tier1 --
 * --filter-providers anthropic` works as documented.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { FIXTURES } from '../fixtures/manifest.js';
import { diffPath } from '../fixtures/paths.js';
import { envInt, openRouterKey, PACKAGE_ROOT } from './env.js';
import { readSnapshot } from './models.js';
import { providerIds } from './models.js';

const CONFIG_PATH = resolve(PACKAGE_ROOT, 'promptfooconfig.tier1.yaml');
const RESULTS_DIR = resolve(PACKAGE_ROOT, 'results');
const RESULTS_PATH = resolve(RESULTS_DIR, 'tier1.json');

function main(): void {
  const missing = FIXTURES.filter((f) => !existsSync(diffPath(f.id)));
  if (missing.length > 0) {
    throw new Error(
      `${missing.length} fixture(s) not generated (${missing.map((f) => f.id).join(', ')}) — ` +
        'run `npm run fixtures` first',
    );
  }
  if (!existsSync(CONFIG_PATH)) {
    throw new Error('promptfooconfig.tier1.yaml is missing — run `npm run models:refresh` first');
  }
  // The reviewer's dist/ is gitignored, and the assertions import from it. A
  // missing build surfaces deep inside promptfoo as a module-resolution error,
  // so catch it here where the fix is obvious.
  const reviewerDist = resolve(PACKAGE_ROOT, '..', 'code-reviewer', 'dist', 'parse.js');
  if (!existsSync(reviewerDist)) {
    throw new Error(
      'the reviewer package is not built — run `npm run build` in packages/code-reviewer',
    );
  }

  const snapshot = readSnapshot();
  const providers = providerIds(snapshot);
  const projected = FIXTURES.length * providers.length;
  const budget = envInt('EVAL_DAILY_BUDGET', 1000);

  console.log(`Tier 1 — ${FIXTURES.length} fixtures × ${providers.length} providers`);
  for (const id of providers) console.log(`  · ${id}`);
  console.log(`\nProjected: ${projected} requests (daily budget ${budget}).`);
  if (projected > budget) {
    throw new Error(
      `projected ${projected} requests exceeds the ${budget}/day budget — ` +
        'lower EVAL_CANDIDATE_COUNT or raise EVAL_DAILY_BUDGET',
    );
  }

  mkdirSync(RESULTS_DIR, { recursive: true });

  // Well inside the 20 req/min free-tier ceiling, and slow enough that a
  // misconfigured run is cheap to notice and cancel.
  const concurrency = envInt('EVAL_CONCURRENCY', 2);
  const passthrough = process.argv.slice(2);

  const args = [
    'eval',
    '--config',
    CONFIG_PATH,
    '--output',
    RESULTS_PATH,
    '--max-concurrency',
    String(concurrency),
    ...passthrough,
  ];

  console.log(`\npromptfoo ${args.join(' ')}\n`);

  const result = spawnSync('npx', ['promptfoo', ...args], {
    cwd: PACKAGE_ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, OPENROUTER_API_KEY: openRouterKey() },
  });

  if (result.error) throw result.error;
  console.log(`\nResults written to ${RESULTS_PATH}`);
  // promptfoo exits non-zero when assertions fail. That is expected here — most
  // free candidates are expected to fail — so a failing grade must not read as a
  // broken run. Phase 5 reads the JSON; the exit code is not the artifact.
  process.exit(0);
}

try {
  main();
} catch (err) {
  console.error(`\n✗ ${(err as Error).message}`);
  process.exit(1);
}
