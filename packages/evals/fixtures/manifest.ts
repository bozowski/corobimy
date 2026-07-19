/**
 * The fixture registry. Both eval tiers and the report read this list, so adding
 * a case is a one-line edit here plus its case file — no YAML to touch.
 */
import type { FixtureCase } from './types.js';
import { archiveMutation } from './cases/archive-mutation.js';
import { authBoundaryGap } from './cases/auth-boundary-gap.js';
import { cleanChange } from './cases/clean-change.js';
import { featureInConfigPkg } from './cases/feature-in-config-pkg.js';
import { hardcodedSecret } from './cases/hardcoded-secret.js';
import { invalidCategory } from './cases/invalid-category.js';
import { missingMigration } from './cases/missing-migration.js';

export const FIXTURES: FixtureCase[] = [
  hardcodedSecret,
  featureInConfigPkg,
  invalidCategory,
  archiveMutation,
  missingMigration,
  authBoundaryGap,
  cleanChange,
];

/** Cases carrying a planted defect — the detection-recall denominator. */
export const DEFECT_FIXTURES = FIXTURES.filter((f) => f.groundTruth.expectedVerdict === 'FAIL');

/** Cases that must not be flagged — the false-positive denominator. */
export const CONTROL_FIXTURES = FIXTURES.filter((f) => f.groundTruth.expectedVerdict === 'PASS');

export function getFixture(id: string): FixtureCase {
  const found = FIXTURES.find((f) => f.id === id);
  if (!found) throw new Error(`unknown fixture "${id}" (have: ${FIXTURES.map((f) => f.id).join(', ')})`);
  return found;
}
