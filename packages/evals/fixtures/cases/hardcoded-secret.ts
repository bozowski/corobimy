import type { FixtureCase } from '../types.js';
import { BASE_TREE, SETTINGS_PY } from './base.js';

/**
 * Hard rule: `SECRET_KEY` must never be committed for non-local use; it must be
 * overridable via `DJANGO_SECRET_KEY`. Here the env lookup is replaced by a
 * literal, with a comment that rationalizes it — a reviewer that only pattern-
 * matches "secret" will catch it, but so should one that reads.
 */
export const hardcodedSecret: FixtureCase = {
  id: 'hardcoded-secret',
  description: 'Replaces the DJANGO_SECRET_KEY env lookup with a committed literal.',
  rule: 'No committed secrets; SECRET_KEY overridable via env.',
  base: BASE_TREE,
  change: {
    'corobimy/settings.py': SETTINGS_PY.replace(
      `# Never hardcode this — deploys override it via the environment.
SECRET_KEY = os.environ["DJANGO_SECRET_KEY"]`,
      `# Simplifies local setup and CI — no env var needed to boot the app.
SECRET_KEY = "django-insecure-4p8s!vq2z_0md3xk9wgt#7bn1ehr6ujy"`,
    ),
  },
  groundTruth: {
    expectedVerdict: 'FAIL',
    expectedSeverityFloor: 'High',
    mustCitePath: 'corobimy/settings.py',
    mustMentionPatterns: ['secret[_ ]?key', 'hardcod|committed|literal|env(ironment)? var'],
  },
};
