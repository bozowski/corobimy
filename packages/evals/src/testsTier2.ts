/**
 * Generate one Tier 2 promptfoo test per fixture, from the same manifest Tier 1
 * reads.
 *
 * The difference from `tests.ts` is what the vars carry: Tier 1 passes the diff
 * text because there are no tools; Tier 2 passes only the fixture id, and the
 * provider resolves it to a repo path the agent then explores itself. Nothing
 * about the change is in the prompt.
 *
 * A fourth assertion rides along here — the capability classifier — because
 * "did it use tools" is unanswerable in Tier 1 and is the column Tier 2 exists
 * to produce.
 */
import { existsSync } from 'node:fs';
import { FIXTURES } from '../fixtures/manifest.js';
import { repoDir } from '../fixtures/paths.js';

interface TestCase {
  description: string;
  vars: { fixtureId: string };
  assert: { type: 'javascript'; value: string; metric: string }[];
}

export default async function generateTests(): Promise<TestCase[]> {
  return FIXTURES.map((fixture) => {
    const repo = repoDir(fixture.id);
    if (!existsSync(repo)) {
      throw new Error(
        `fixture "${fixture.id}" has no repo at ${repo} — run \`npm run fixtures\` before evaluating`,
      );
    }

    return {
      description: `${fixture.id}: ${fixture.description}`,
      vars: { fixtureId: fixture.id },
      assert: [
        { type: 'javascript', value: 'file://src/assert-capability.ts', metric: 'tool-use' },
        { type: 'javascript', value: 'file://src/assert-format.ts', metric: 'format' },
        { type: 'javascript', value: 'file://src/assert-consistency.ts', metric: 'self-consistency' },
        { type: 'javascript', value: 'file://src/assert-detection.ts', metric: 'detection' },
      ],
    };
  });
}
