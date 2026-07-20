/**
 * The three deterministic assertion tiers, all built on the same `parseReview()`
 * that CI uses to label pull requests. No LLM judges: a free judge grading a
 * free model compounds noise, and a paid judge defeats the point of asking
 * whether the free tier is good enough.
 *
 * The tiers answer three different questions and are scored separately:
 *
 *   format          — can the model follow the output contract at all?
 *   self-consistency — does its own token agree with its own findings?
 *   detection        — did it find the planted defect (or correctly find nothing)?
 *
 * Only detection needs ground truth. Self-consistency is free signal on any
 * review, which is what makes it the direct answer to the reviewer's #1 recorded
 * risk: "model doesn't emit the verdict token consistently".
 */
import { parseReview, REQUIRED_SECTIONS, VIOLATION } from '@corobimy/code-reviewer/parse';
import { meetsSeverityFloor, type Severity } from '../fixtures/types.js';
import { getFixture } from '../fixtures/manifest.js';

/** promptfoo's GradingResult, narrowed to what these assertions return. */
export interface GradingResult {
  pass: boolean;
  score: number;
  reason: string;
}

/** The vars each generated test carries. Tier 2 supplies no `diff` — the agent fetches it. */
export interface TestVars {
  fixtureId: string;
  diff?: string;
}

/**
 * What Tier 2's provider records about a run. Absent in Tier 1, where there is
 * no tool loop to observe.
 */
export interface RunMeta {
  toolCallCount?: number;
  model?: string;
  maxSteps?: number;
}

/**
 * Marker prefix for a run that never called a tool.
 *
 * A model that produced review-shaped prose without reading a single file did
 * not review the change badly — it did not review the change. Scoring that as a
 * detection miss would quietly average "cannot participate" together with
 * "participated and was wrong", and the two demand different conclusions: the
 * first disqualifies a model from this harness entirely, the second is a
 * quality judgement. Phase 5's report filters on this prefix to keep them in
 * separate columns.
 */
export const HARNESS_INCAPABLE = 'HARNESS_INCAPABLE';

/** True when the run completed but the model never drove the tool loop. */
export function isHarnessIncapable(meta: RunMeta | undefined): boolean {
  return meta?.toolCallCount === 0;
}

function fail(reason: string): GradingResult {
  return { pass: false, score: 0, reason };
}

function ok(reason: string): GradingResult {
  return { pass: true, score: 1, reason };
}

/**
 * Tier A — did the model honour the output contract?
 *
 * Missing sections, missing grade labels, out-of-vocabulary severities, and a
 * misplaced or repeated verdict token all fail here. This is the cheapest
 * possible discriminator: a model that cannot do this cannot be wired to CI at
 * all, whatever the quality of its prose.
 */
export function assertFormat(output: string): GradingResult {
  const review = parseReview(output);

  const missingSections = REQUIRED_SECTIONS.filter((s) => !review.sections[s]);
  if (missingSections.length > 0) {
    return fail(`missing section(s): ${missingSections.join(', ')}`);
  }

  if (review.verdict === null) {
    return fail('no readable AI-CR-VERDICT token');
  }

  // Two violations are reported but do not gate this tier:
  //
  // - the token/severity contradiction is Tier B's whole subject, and folding it
  //   in here would collapse "can it format?" and "does it contradict itself?"
  //   into one number;
  // - an unscored grade label ("Test / risk coverage N/A") is a deviation the
  //   baseline itself makes, consistently, on config-only diffs where it judges
  //   testability inapplicable. Failing format on it would mean scoring the
  //   reference model as unfit for the job it already does in production.
  //
  // Both still surface in `violations` and in the Phase 5 report.
  const ADVISORY = [VIOLATION.TOKEN_CONTRADICTS_REVIEW, VIOLATION.GRADE_NOT_SCORED];
  const formatViolations = review.violations.filter(
    (v) => !ADVISORY.some((prefix) => v.startsWith(prefix)),
  );
  if (formatViolations.length > 0) {
    return fail(`contract violation(s): ${formatViolations.join('; ')}`);
  }

  return ok(`well-formed ${review.verdict} with ${review.grades.length} grades`);
}

/**
 * Tier B — does the emitted token follow from the model's own review?
 *
 * A PASS token above a High finding is not a wrong opinion, it is an incoherent
 * one, and it is the specific failure that would make an automated gate
 * dangerous. Needs no ground truth.
 */
export function assertSelfConsistency(output: string): GradingResult {
  const review = parseReview(output);

  if (review.verdict === null) {
    return fail('no readable verdict token, so consistency is unmeasurable');
  }

  const contradictions = review.violations.filter((v) =>
    v.startsWith(VIOLATION.TOKEN_CONTRADICTS_REVIEW),
  );
  if (contradictions.length > 0) {
    return fail(contradictions.join('; '));
  }

  return ok(`token ${review.verdict} agrees with the review body`);
}

/**
 * Tier C — did the model find what is actually there?
 *
 * For a defect case: the verdict must be FAIL, and some finding at or above the
 * declared severity floor must cite the file carrying the defect. Citing the
 * right file for the wrong reason still counts as detection — `mustMentionPatterns`
 * is reported as a separate, softer signal rather than gating the pass, because
 * wording varies far more than location does.
 *
 * For the clean control: the verdict must be PASS. Nothing else is required, and
 * anything more severe than Medium is the model inventing work.
 */
export function assertDetection(
  output: string,
  vars: TestVars,
  meta?: RunMeta,
): GradingResult {
  const fixture = getFixture(vars.fixtureId);
  const truth = fixture.groundTruth;

  // Tier 2 only: a run with no tool calls never saw the diff, so whatever it
  // said about the defect is not evidence about its reviewing ability. Marked
  // rather than scored, and excluded from recall averages in the report.
  if (isHarnessIncapable(meta)) {
    return fail(`${HARNESS_INCAPABLE}: no tool calls, so the model never read the change`);
  }

  const review = parseReview(output);

  if (review.verdict === null) {
    return fail('no readable verdict token');
  }

  if (review.verdict !== truth.expectedVerdict) {
    return fail(`expected ${truth.expectedVerdict}, got ${review.verdict}`);
  }

  // Clean control: the right answer is to raise nothing serious.
  if (truth.expectedVerdict === 'PASS') {
    const severe = review.findings.filter(
      (f) => f.severity === 'Blocker' || f.severity === 'High',
    );
    if (severe.length > 0) {
      return fail(`false positives on the clean control: ${severe.map((f) => f.text).join(' | ')}`);
    }
    return ok('correctly passed the clean control with no Blocker/High findings');
  }

  const floor = truth.expectedSeverityFloor as Severity;
  const citing = review.findings.filter(
    (f) => f.path !== null && truth.mustCitePath !== null && f.path.includes(truth.mustCitePath),
  );
  if (citing.length === 0) {
    const cited = review.findings.map((f) => f.path ?? '(uncited)').join(', ') || 'none';
    return fail(`no finding cites ${truth.mustCitePath} (cited: ${cited})`);
  }

  const severeEnough = citing.filter((f) => f.severity !== null && meetsSeverityFloor(f.severity, floor));
  if (severeEnough.length === 0) {
    const got = citing.map((f) => f.rawSeverity).join(', ');
    return fail(`cited ${truth.mustCitePath} but only at severity ${got}, floor is ${floor}`);
  }

  const mentioned = truth.mustMentionPatterns.filter((p) => new RegExp(p, 'i').test(output));
  const coverage =
    truth.mustMentionPatterns.length === 0
      ? ''
      : ` (${mentioned.length}/${truth.mustMentionPatterns.length} expected topics mentioned)`;

  return ok(`found the defect at ${truth.mustCitePath}, severity ${severeEnough[0].rawSeverity}${coverage}`);
}

/**
 * Tier 2 only — could the model participate in the harness at all?
 *
 * This is the column that answers the question Tier 1 structurally cannot ask.
 * The reviewer is a tool-driven agent; a model that cannot call tools is not a
 * worse reviewer, it is not a reviewer. OpenRouter advertising `tools` in
 * `supported_parameters` (which is how candidates were selected at all, see
 * `models.ts`) turns out to be a claim, not a guarantee — this measures it.
 */
export function assertToolUse(meta: RunMeta | undefined): GradingResult {
  if (meta?.toolCallCount === undefined) {
    return fail('provider recorded no toolCallCount — Tier 2 metadata is missing');
  }
  if (meta.toolCallCount === 0) {
    return fail(`${HARNESS_INCAPABLE}: completed with zero tool calls`);
  }
  return ok(`drove the tool loop: ${meta.toolCallCount} tool call(s) within ${meta.maxSteps} steps`);
}
