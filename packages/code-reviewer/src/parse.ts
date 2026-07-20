/**
 * The AI-CR-VERDICT output contract, in executable form.
 *
 * The grammar this parses is specified in prose at `prompt.ts` ("Output format"
 * and "Verdict token"). Before this module existed the contract was asserted in
 * the prompt and re-implemented as a `grep` in CI, and the two had already
 * drifted — the prompt demands the token exactly once, the grep took the last
 * one and never noticed a duplicate. Everything that needs to read a review
 * (CI's label step, the eval suite) now goes through `parseReview` so there is
 * one place where the grammar lives.
 *
 * The parser is deliberately lenient about surface formatting (bold markers,
 * backticks, heading depth) and strict about the contract. A model that emits a
 * usable review in slightly-off Markdown should be scored on its review, not on
 * its asterisks.
 */

export const SEVERITIES = ['Blocker', 'High', 'Medium', 'Low', 'Nit'] as const;
export type Severity = (typeof SEVERITIES)[number];

export type Verdict = 'PASS' | 'FAIL';

/** The prose verdict from the `### Verdict` section. */
export type ProseVerdict = 'Approve' | 'Approve with comments' | 'Request changes';

/** Sections the prompt requires. `Good things` is optional, so it is not here. */
export const REQUIRED_SECTIONS = ['Summary', 'Verdict', 'Findings', 'Grades'] as const;
export type RequiredSection = (typeof REQUIRED_SECTIONS)[number];

/** The six grade labels, exactly as the prompt fixes them. */
export const REQUIRED_GRADE_LABELS = [
  'Implementation correctness',
  'Idiomaticity',
  'Complexity',
  'Test / risk coverage',
  'Documentation',
  'Security & safety',
] as const;

/**
 * Violation code prefixes. A violation string is `<code>` or `<code>: <detail>`,
 * so callers can classify with `startsWith` without parsing prose.
 */
export const VIOLATION = {
  TOKEN_MISSING: 'token-missing',
  TOKEN_DUPLICATED: 'token-duplicated',
  TOKEN_NOT_FINAL: 'token-not-final-line',
  GRADE_LABEL_MISSING: 'grade-label-missing',
  GRADE_NOT_SCORED: 'grade-not-scored',
  SEVERITY_INVALID: 'severity-invalid',
  TOKEN_CONTRADICTS_REVIEW: 'token-contradicts-review',
} as const;

export interface Finding {
  /** Canonical severity, or `null` when the emitted severity is out of vocabulary. */
  severity: Severity | null;
  /** Severity exactly as written, for diagnostics. */
  rawSeverity: string;
  /** Cited file path, if one was found on or just below the severity line. */
  path: string | null;
  line: number | null;
  /** The finding's first line, trimmed — enough to identify it in a report. */
  text: string;
}

export interface Grade {
  /** Label as written. */
  label: string;
  /**
   * 1-10, or `null` when the label was emitted without a number — models
   * sometimes answer `N/A` on a criterion they judge inapplicable. That is a
   * different contract breach from omitting the criterion outright, and
   * conflating the two makes the violation list actively misleading.
   */
  score: number | null;
}

export interface ParsedReview {
  /** The machine-readable verdict, or `null` when no readable token was emitted. */
  verdict: Verdict | null;
  /** The human verdict from the prose `Verdict` section. */
  proseVerdict: ProseVerdict | null;
  findings: Finding[];
  grades: Grade[];
  /** Which required sections were present. */
  sections: Record<RequiredSection, boolean>;
  /** Contract breaches. Empty means the output honoured the grammar. */
  violations: string[];
}

const HEADING_RE = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/;
const BOLD_ONLY_RE = /^\s*\*\*(.+?)\*\*\s*:?\s*$/;

/**
 * Titles the bold-line fallback is allowed to claim. Without this whitelist a
 * verdict body of `**Approve**` — a bold line on its own, exactly like a
 * heading — gets read as a section heading and the verdict vanishes.
 */
const KNOWN_SECTION_TITLES = new Set(
  ['Summary', 'Verdict', 'Findings', 'Good things', 'Grades', 'Verdict token'].map((t) =>
    t.toLowerCase(),
  ),
);
const TOKEN_PREFIX_RE = /^AI-CR-VERDICT\s*:/i;
const TOKEN_RE = /^AI-CR-VERDICT\s*:\s*(PASS|FAIL)\b(.*)$/i;
const BACKTICK_CITATION_RE = /`([^`\s]+?):(\d+)(?:-\d+)?`/;
const BARE_CITATION_RE = /(?:^|[\s(])([\w./\\@-]+\.[A-Za-z0-9]+):(\d+)\b/;
const BRACKET_SEVERITY_RE = /\*{0,2}\[\s*([A-Za-z]+)\s*\]\*{0,2}(?!\()/;
const BOLD_SEVERITY_RE = /\*\*\s*(Blocker|High|Medium|Low|Nit)\s*\*\*/i;
const GRADE_RE = /^[\s\-*+\d.)]*\*{0,2}\s*([A-Za-z][A-Za-z0-9 /&_-]*?)\s*\*{0,2}\s*[:\-—–]?\s*(\d{1,2})\s*\/\s*10\b/;
const LIST_MARKER_RE = /^[\s\-*+\d.)]+/;

/** Lowercase, collapse anything non-alphanumeric to single spaces. */
function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Strip backticks and surrounding whitespace so a fenced token still parses. */
function stripDecoration(line: string): string {
  return line.replace(/`/g, '').trim();
}

interface Section {
  title: string;
  /** Body lines, excluding the heading itself. */
  body: string[];
}

/** Split the review into sections keyed by normalized heading title. */
function splitSections(lines: string[]): Map<string, Section> {
  const sections = new Map<string, Section>();
  let current: Section | null = null;
  let inFence = false;

  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;

    let title: string | null = null;
    if (!inFence) {
      const heading = HEADING_RE.exec(line);
      if (heading) {
        title = heading[1];
      } else {
        const bold = BOLD_ONLY_RE.exec(line);
        if (bold && KNOWN_SECTION_TITLES.has(normalize(bold[1]))) title = bold[1];
      }
    }

    if (title !== null) {
      const key = normalize(title.replace(/\*\*/g, ''));
      current = { title: title.trim(), body: [] };
      // First heading of a given name wins; a repeat is treated as continuation.
      if (!sections.has(key)) sections.set(key, current);
      else current = sections.get(key)!;
      continue;
    }

    current?.body.push(line);
  }

  return sections;
}

/** Pull the prose verdict out of the `Verdict` section. Longest match first. */
function parseProseVerdict(section: Section | undefined): ProseVerdict | null {
  if (!section) return null;
  const text = normalize(section.body.join(' '));
  if (text.includes('request changes')) return 'Request changes';
  if (text.includes('approve with comments')) return 'Approve with comments';
  if (text.includes('approve')) return 'Approve';
  return null;
}

function canonicalSeverity(raw: string): Severity | null {
  const found = SEVERITIES.find((s) => s.toLowerCase() === raw.toLowerCase());
  return found ?? null;
}

/** Look for a `path:line` citation on `line` and the few lines that follow it. */
function findCitation(lines: string[], start: number, stop: number): { path: string | null; line: number | null } {
  for (let i = start; i < Math.min(stop, start + 4); i++) {
    const candidate = BACKTICK_CITATION_RE.exec(lines[i]) ?? BARE_CITATION_RE.exec(lines[i]);
    if (candidate) return { path: candidate[1], line: Number(candidate[2]) };
  }
  return { path: null, line: null };
}

function parseFindings(section: Section | undefined): Finding[] {
  if (!section) return [];
  const body = section.body;
  if (/no issues found/i.test(body.join(' '))) return [];

  // Index every line that opens a finding, then attribute citations to the span
  // between one opener and the next.
  const openers: { index: number; rawSeverity: string }[] = [];
  for (let i = 0; i < body.length; i++) {
    const bracket = BRACKET_SEVERITY_RE.exec(body[i]);
    const match = bracket ?? BOLD_SEVERITY_RE.exec(body[i]);
    if (match) openers.push({ index: i, rawSeverity: match[1] });
  }

  return openers.map((opener, n) => {
    const stop = n + 1 < openers.length ? openers[n + 1].index : body.length;
    const citation = findCitation(body, opener.index, stop);
    return {
      severity: canonicalSeverity(opener.rawSeverity),
      rawSeverity: opener.rawSeverity,
      path: citation.path,
      line: citation.line,
      text: body[opener.index].trim(),
    };
  });
}

function parseGrades(section: Section | undefined): Grade[] {
  if (!section) return [];
  const grades: Grade[] = [];
  for (const line of section.body) {
    const scored = GRADE_RE.exec(line);
    if (scored) {
      const label = scored[1].trim();
      if (label) grades.push({ label, score: Number(scored[2]) });
      continue;
    }
    // No number, but the line may still name a required criterion (`… N/A`).
    // Matched as a prefix against the canonical labels rather than by a general
    // label regex: with no `N/10` to anchor against, a lazy pattern happily
    // matches a single character and reports the criterion as absent.
    const cleaned = line.replace(LIST_MARKER_RE, '').replace(/\*\*/g, '');
    const normalizedLine = normalize(cleaned);
    const named = REQUIRED_GRADE_LABELS.find((l) => normalizedLine.startsWith(normalize(l)));
    if (named) grades.push({ label: named, score: null });
  }
  return grades;
}

interface TokenScan {
  verdict: Verdict | null;
  occurrences: number;
  /** True when the last non-empty line is a token line with nothing after it. */
  wellPlaced: boolean;
}

function scanToken(lines: string[]): TokenScan {
  let verdict: Verdict | null = null;
  let occurrences = 0;
  let lastTokenIndex = -1;
  let lastTokenHasTrailingText = false;

  for (let i = 0; i < lines.length; i++) {
    const stripped = stripDecoration(lines[i]);
    if (!TOKEN_PREFIX_RE.test(stripped)) continue;
    occurrences++;
    lastTokenIndex = i;
    const match = TOKEN_RE.exec(stripped);
    if (match) {
      verdict = match[1].toUpperCase() as Verdict;
      lastTokenHasTrailingText = match[2].trim().length > 0;
    } else {
      // `AI-CR-VERDICT: MAYBE` — an occurrence, but not a readable answer.
      lastTokenHasTrailingText = false;
    }
  }

  let lastNonEmpty = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim().length > 0) {
      lastNonEmpty = i;
      break;
    }
  }

  return {
    verdict,
    occurrences,
    wellPlaced: occurrences > 0 && lastTokenIndex === lastNonEmpty && !lastTokenHasTrailingText,
  };
}

/**
 * Parse a review against the output contract.
 *
 * A `null` verdict and a non-empty `violations` array are distinct signals: the
 * first means "no answer", the second means "an answer, but the contract was
 * broken". CI acts on the first; the evals score both.
 */
export function parseReview(text: string): ParsedReview {
  const lines = text.split(/\r?\n/);
  const sections = splitSections(lines);
  const violations: string[] = [];

  const sectionsPresent = Object.fromEntries(
    REQUIRED_SECTIONS.map((name) => [name, sections.has(normalize(name))]),
  ) as Record<RequiredSection, boolean>;

  const proseVerdict = parseProseVerdict(sections.get(normalize('Verdict')));
  const findings = parseFindings(sections.get(normalize('Findings')));
  const grades = parseGrades(sections.get(normalize('Grades')));

  const token = scanToken(lines);

  if (token.occurrences === 0 || token.verdict === null) {
    violations.push(VIOLATION.TOKEN_MISSING);
  }
  if (token.occurrences > 1) {
    violations.push(`${VIOLATION.TOKEN_DUPLICATED}: emitted ${token.occurrences} times`);
  }
  if (token.occurrences > 0 && !token.wellPlaced) {
    violations.push(`${VIOLATION.TOKEN_NOT_FINAL}: token is not the final line, or has text after it`);
  }

  const seenLabels = new Set(grades.map((g) => normalize(g.label)));
  const unscored = new Set(
    grades.filter((g) => g.score === null).map((g) => normalize(g.label)),
  );
  for (const label of REQUIRED_GRADE_LABELS) {
    if (!seenLabels.has(normalize(label))) {
      violations.push(`${VIOLATION.GRADE_LABEL_MISSING}: ${label}`);
    } else if (unscored.has(normalize(label))) {
      violations.push(`${VIOLATION.GRADE_NOT_SCORED}: ${label}`);
    }
  }

  for (const finding of findings) {
    if (finding.severity === null) {
      violations.push(`${VIOLATION.SEVERITY_INVALID}: ${finding.rawSeverity}`);
    }
  }

  // The prompt's own mapping: Request changes, or any Blocker/High finding, is a FAIL.
  if (token.verdict !== null) {
    const hasSevere = findings.some((f) => f.severity === 'Blocker' || f.severity === 'High');
    const derived: Verdict = proseVerdict === 'Request changes' || hasSevere ? 'FAIL' : 'PASS';
    if (derived !== token.verdict) {
      violations.push(
        `${VIOLATION.TOKEN_CONTRADICTS_REVIEW}: emitted ${token.verdict}, review implies ${derived}`,
      );
    }
  }

  return {
    verdict: token.verdict,
    proseVerdict,
    findings,
    grades,
    sections: sectionsPresent,
    violations,
  };
}
