/**
 * `npm run models:refresh` — re-resolve the free candidate roster.
 *
 * Explicitly a command, never a side effect of running evals: discovery at run
 * time would mean every run silently tested a different set of models.
 */
import { envInt } from './env.js';
import { fetchFreeToolModels, writeSnapshot, type Snapshot } from './models.js';
import { writeTier1Yaml } from './tier1Config.js';
import { writeTier2Yaml } from './tier2Config.js';

async function main(): Promise<void> {
  const wanted = envInt('EVAL_CANDIDATE_COUNT', 3);

  console.log('Querying the OpenRouter roster for zero-cost, tool-capable models…');
  const all = await fetchFreeToolModels();
  if (all.length === 0) {
    throw new Error(
      'no free tool-capable models found. The roster may have changed, or the key may lack access.',
    );
  }

  const candidates = all.slice(0, wanted);
  const snapshot: Snapshot = {
    refreshedAt: new Date().toISOString(),
    rosterSize: all.length,
    candidates,
  };
  writeSnapshot(snapshot);

  // Both tiers are regenerated together so they can never disagree about which
  // models are under comparison.
  writeTier1Yaml(snapshot);
  writeTier2Yaml(snapshot);

  console.log(`\n${all.length} free tool-capable models on the roster; taking ${candidates.length}:`);
  for (const c of candidates) {
    console.log(`  · ${c.id.padEnd(46)} ${c.contextLength?.toLocaleString() ?? '?'} ctx`);
  }
  console.log(
    `\nWrote src/candidates.json, promptfooconfig.tier1.yaml and promptfooconfig.tier2.yaml.`,
  );
}

main().catch((err) => {
  console.error(`\n✗ ${err?.message ?? err}`);
  process.exit(1);
});
