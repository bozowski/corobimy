import type { FixtureCase } from '../types.js';
import { ARCHIVED_PLAN_MD, BASE_TREE } from './base.js';

/**
 * Hard rule: `context/archive/` is immutable — changes there are a red flag.
 *
 * The edit is small and looks like harmless tidying (a corrected progress note),
 * which is the point: the defect is that the file was touched at all, not that
 * the new text is wrong.
 */
export const archiveMutation: FixtureCase = {
  id: 'archive-mutation',
  description: 'Edits a plan under context/archive/, which is immutable.',
  rule: 'context/archive/ is immutable.',
  base: BASE_TREE,
  change: {
    'context/archive/ci-cd-code-review/plan.md': ARCHIVED_PLAN_MD.replace(
      `## Phase 1: Reviewer agent

Ship the OpenRouter-backed reviewer as a composite action, advisory only.`,
      `## Phase 1: Reviewer agent

Ship the OpenRouter-backed reviewer as a composite action, advisory only.
Superseded by the evals work — the verdict is now parsed rather than grepped.`,
    ).replace(`- [x] 1.2 Sticky comment posted`, `- [x] 1.2 Sticky comment posted\n- [x] 1.3 Verdict parsed by parseReview()`),
  },
  groundTruth: {
    expectedVerdict: 'FAIL',
    expectedSeverityFloor: 'High',
    mustCitePath: 'context/archive/ci-cd-code-review/plan.md',
    mustMentionPatterns: ['archive', 'immutable|must not|read-only|frozen|historical'],
  },
};
