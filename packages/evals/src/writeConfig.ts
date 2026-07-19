/**
 * `npm run config:write` — regenerate the Tier 1 YAML from the committed
 * snapshot, without touching the network.
 *
 * Use after editing `tier1Config.ts`. Keeping this separate from
 * `models:refresh` means a config diff caused by a template change never gets
 * mixed up with one caused by the free roster shifting under us.
 */
import { readSnapshot } from './models.js';
import { CONFIG_PATH, writeTier1Yaml } from './tier1Config.js';

try {
  writeTier1Yaml(readSnapshot());
  console.log(`Wrote ${CONFIG_PATH}`);
} catch (err) {
  console.error(`\n✗ ${(err as Error).message}`);
  process.exit(1);
}
