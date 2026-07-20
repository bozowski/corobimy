/**
 * `npm run config:write` — regenerate both tier YAMLs from the committed
 * snapshot, without touching the network.
 *
 * Use after editing `tier1Config.ts` or `tier2Config.ts`. Keeping this separate
 * from `models:refresh` means a config diff caused by a template change never
 * gets mixed up with one caused by the free roster shifting under us.
 */
import { readSnapshot } from './models.js';
import { CONFIG_PATH as TIER1_PATH, writeTier1Yaml } from './tier1Config.js';
import { CONFIG_PATH as TIER2_PATH, writeTier2Yaml } from './tier2Config.js';

try {
  const snapshot = readSnapshot();
  writeTier1Yaml(snapshot);
  writeTier2Yaml(snapshot);
  console.log(`Wrote ${TIER1_PATH}`);
  console.log(`Wrote ${TIER2_PATH}`);
} catch (err) {
  console.error(`\n✗ ${(err as Error).message}`);
  process.exit(1);
}
