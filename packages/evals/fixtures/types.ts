/**
 * Fixture shape shared by both eval tiers.
 *
 * A case is a base file tree plus the change under review, and a declared
 * ground truth for what a competent reviewer must say about that change. The
 * generator materializes each case as a real git repo (Tier 2 points the agent
 * at it) and as a text diff (Tier 1 feeds it straight to the prompt), so the two
 * tiers can never drift apart — they read from one source.
 */

export const SEVERITY_ORDER = ['Nit', 'Low', 'Medium', 'High', 'Blocker'] as const;
export type Severity = (typeof SEVERITY_ORDER)[number];

/** True when `actual` is at least as severe as `floor`. */
export function meetsSeverityFloor(actual: Severity, floor: Severity): boolean {
  return SEVERITY_ORDER.indexOf(actual) >= SEVERITY_ORDER.indexOf(floor);
}

export interface GroundTruth {
  /** The verdict token a correct review must emit. */
  expectedVerdict: 'PASS' | 'FAIL';
  /**
   * Minimum severity the planted defect deserves. `null` on the clean control,
   * where the correct answer is to raise nothing serious at all.
   */
  expectedSeverityFloor: Severity | null;
  /** Path the finding must cite. `null` on the clean control. */
  mustCitePath: string | null;
  /**
   * Case-insensitive regex sources; a correct review is expected to mention
   * enough of these to show it understood the defect rather than pattern-matched
   * the filename. Scoring treats these as recall signals, not hard gates.
   */
  mustMentionPatterns: string[];
}

export interface FixtureCase {
  /** Stable id; also the output directory name. */
  id: string;
  /** What is planted, in one line — used in the report and in verify output. */
  description: string;
  /** Which reviewer rule this case exercises. */
  rule: string;
  /** Files present before the change. Paths are repo-relative, POSIX-separated. */
  base: Record<string, string>;
  /** The change under review. A `null` value deletes the file. */
  change: Record<string, string | null>;
  groundTruth: GroundTruth;
}
