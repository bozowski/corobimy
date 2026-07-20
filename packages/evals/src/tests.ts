/**
 * Generate one promptfoo test per fixture, from the manifest.
 *
 * Because the cases come from `fixtures/manifest.ts`, adding a fixture needs no
 * YAML edit — which is the point: the moment adding a case means touching config
 * in two places, cases stop getting added.
 *
 * Assertions are attached as `file://` references rather than inline functions so
 * the same three graders are shared with Tier 2 unchanged.
 */
import { readFileSync } from 'node:fs';
import { FIXTURES } from '../fixtures/manifest.js';
import { diffPath } from '../fixtures/paths.js';

interface TestCase {
  description: string;
  vars: { fixtureId: string; diff: string };
  assert: { type: 'javascript'; value: string; metric: string }[];
}

export default async function generateTests(): Promise<TestCase[]> {
  return FIXTURES.map((fixture) => {
    let diff: string;
    try {
      diff = readFileSync(diffPath(fixture.id), 'utf8');
    } catch {
      throw new Error(
        `fixture "${fixture.id}" has no diff — run \`npm run fixtures\` before evaluating`,
      );
    }

    return {
      description: `${fixture.id}: ${fixture.description}`,
      vars: { fixtureId: fixture.id, diff },
      assert: [
        { type: 'javascript', value: 'file://src/assert-format.ts', metric: 'format' },
        { type: 'javascript', value: 'file://src/assert-consistency.ts', metric: 'self-consistency' },
        { type: 'javascript', value: 'file://src/assert-detection.ts', metric: 'detection' },
      ],
    };
  });
}
