/**
 * `npm run eval:tier2` — run the agent-level evals.
 *
 * Tier 1's projection was exact: one request per (fixture, model). Tier 2's is
 * not — each case drives a tool loop that can take up to `maxSteps` requests, so
 * the honest number is a worst case, and the worst case is what has to fit
 * inside the daily cap. `7 fixtures × 4 models × 20 steps = 560` against a
 * 1000/day floor: affordable once, not twice, and not at `maxSteps: 40`.
 *
 * The guard therefore runs *before* the first request rather than discovering
 * the ceiling somewhere around fixture five with the quota already spent and no
 * complete result set to show for it. `--dry-run` is the same arithmetic with
 * the spending removed.
 *
 * Rate-limit handling lives in the provider (`agentProvider.ts`), because that
 * is the only place that sees a 429; this runner just sets the concurrency that
 * makes them unlikely.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { FIXTURES } from '../fixtures/manifest.js';
import { repoDir } from '../fixtures/paths.js';
import { envInt, openRouterKey, PACKAGE_ROOT } from './env.js';
import { readSnapshot } from './models.js';
import { CONFIG_PATH } from './tier2Config.js';
import { tier2Models } from './tier2Config.js';

const RESULTS_DIR = resolve(PACKAGE_ROOT, 'results');
const RESULTS_PATH = resolve(RESULTS_DIR, 'tier2.json');

/** The free tier's documented ceilings, for the projection message. */
const FREE_TIER_RPM = 20;

function main(): void {
  const passthrough = process.argv.slice(2);
  const dryRun = passthrough.includes('--dry-run');
  const args = passthrough.filter((a) => a !== '--dry-run');

  const missing = FIXTURES.filter((f) => !existsSync(repoDir(f.id)));
  if (missing.length > 0) {
    throw new Error(
      `${missing.length} fixture repo(s) not generated (${missing.map((f) => f.id).join(', ')}) — ` +
        'run `npm run fixtures` first',
    );
  }
  if (!existsSync(CONFIG_PATH)) {
    throw new Error('promptfooconfig.tier2.yaml is missing — run `npm run config:write` first');
  }
  // The provider imports the reviewer's compiled output; a missing build would
  // otherwise surface as a module-resolution error deep inside promptfoo.
  const reviewerDist = resolve(PACKAGE_ROOT, '..', 'code-reviewer', 'dist', 'agent.js');
  if (!existsSync(reviewerDist)) {
    throw new Error(
      'the reviewer package is not built — run `npm run build` in packages/code-reviewer',
    );
  }

  const snapshot = readSnapshot();
  let models = tier2Models(snapshot);

  // `--filter-providers` is a promptfoo flag, but the budget is projected here,
  // before promptfoo starts. Honouring the filter in the projection keeps the
  // documented baseline-only run (4.2) from being rejected for the cost of a
  // full four-model sweep it is not going to incur.
  const filterIndex = args.indexOf('--filter-providers');
  if (filterIndex !== -1 && args[filterIndex + 1]) {
    const pattern = new RegExp(args[filterIndex + 1], 'i');
    const filtered = models.filter((m) => pattern.test(`agent:${m}`));
    if (filtered.length === 0) {
      throw new Error(
        `--filter-providers "${args[filterIndex + 1]}" matched none of: ${models.join(', ')}`,
      );
    }
    models = filtered;
  }

  // 40, not the plan's 20 — see the note in agentProvider.ts. Keep this in sync
  // with the provider's default; they are read in different processes.
  const maxSteps = envInt('REVIEWER_MAX_STEPS', 40);
  const budget = envInt('EVAL_DAILY_BUDGET', 1000);
  const worstCase = FIXTURES.length * models.length * maxSteps;

  console.log(`Tier 2 — ${FIXTURES.length} fixtures × ${models.length} models × ${maxSteps} steps`);
  for (const model of models) console.log(`  · agent:${model}`);
  console.log(`\nWorst case: ${worstCase} requests (daily budget ${budget}).`);
  console.log(
    `At ${FREE_TIER_RPM} req/min that is up to ~${Math.ceil(worstCase / FREE_TIER_RPM)} minutes.`,
  );

  if (worstCase > budget) {
    throw new Error(
      `projected worst case of ${worstCase} requests exceeds the ${budget}/day budget — ` +
        'lower REVIEWER_MAX_STEPS or EVAL_CANDIDATE_COUNT, narrow with --filter-providers, ' +
        'or raise EVAL_DAILY_BUDGET if you know the quota is there',
    );
  }

  if (dryRun) {
    console.log('\n--dry-run: budget guard passed, no requests made.');
    return;
  }

  mkdirSync(RESULTS_DIR, { recursive: true });

  // Serialized, unlike Tier 1. One agent run is itself a burst of up to
  // `maxSteps` requests, so two in parallel is the fastest way to trip the
  // 20 req/min ceiling and start spending quota on 429s.
  const promptfooArgs = [
    'eval',
    '--config',
    CONFIG_PATH,
    '--output',
    RESULTS_PATH,
    '--max-concurrency',
    '1',
    ...args,
  ];

  console.log(`\npromptfoo ${promptfooArgs.join(' ')}\n`);

  const result = spawnSync('npx', ['promptfoo', ...promptfooArgs], {
    cwd: PACKAGE_ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      OPENROUTER_API_KEY: openRouterKey(),
      REVIEWER_MAX_STEPS: String(maxSteps),
    },
  });

  if (result.error) throw result.error;
  console.log(`\nResults written to ${RESULTS_PATH}`);
  // As in Tier 1: failing assertions are the measurement, not a broken run.
  // Most free candidates are expected to fail, and several may not reach the
  // tool loop at all.
  process.exit(0);
}

try {
  main();
} catch (err) {
  console.error(`\n✗ ${(err as Error).message}`);
  process.exit(1);
}
