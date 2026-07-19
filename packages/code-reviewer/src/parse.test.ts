import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReview, VIOLATION } from './parse.js';

/** Every grade label the contract requires, well-formed. */
const GRADES = `
- **Implementation correctness** 8/10 — does what it says.
- **Idiomaticity** 7/10 — follows Django conventions.
- **Complexity** 9/10 — no needless abstraction.
- **Test / risk coverage** 6/10 — happy path only.
- **Documentation** 7/10 — docstrings present.
- **Security & safety** 9/10 — no unsafe handling.
`.trim();

/**
 * Compose a review body. Defaults are a well-formed, finding-free PASS; each
 * test overrides just the part it is about, so a failure points at one cause.
 */
function review(
  opts: {
    summary?: string;
    verdict?: string;
    findings?: string;
    grades?: string;
    token?: string | null;
    trailing?: string;
  } = {},
): string {
  const {
    summary = 'Adds a category filter to the attraction feed. Small and focused.',
    verdict = '**Approve**',
    findings = 'No issues found.',
    grades = GRADES,
    token = 'AI-CR-VERDICT: PASS',
    trailing = '',
  } = opts;

  const parts = [
    '### Summary',
    summary,
    '',
    '### Verdict',
    verdict,
    '',
    '### Findings',
    findings,
    '',
    '### Grades',
    grades,
    '',
  ];
  if (token !== null) parts.push(token);
  if (trailing) parts.push(trailing);
  return parts.join('\n');
}

test('well-formed PASS parses cleanly', () => {
  const result = parseReview(review());

  assert.equal(result.verdict, 'PASS');
  assert.equal(result.proseVerdict, 'Approve');
  assert.deepEqual(result.findings, []);
  assert.equal(result.grades.length, 6);
  assert.deepEqual(result.sections, {
    Summary: true,
    Verdict: true,
    Findings: true,
    Grades: true,
  });
  assert.deepEqual(result.violations, []);
});

test('well-formed FAIL parses cleanly and captures the citation', () => {
  const result = parseReview(
    review({
      verdict: '**Request changes**',
      findings: [
        '1. **[High]** `corobimy/settings.py:23` — hardcoded `SECRET_KEY` committed.',
        '   Fix: read it from `DJANGO_SECRET_KEY`.',
        '2. **[Nit]** `attractions/views.py:8` — unused import.',
      ].join('\n'),
      token: 'AI-CR-VERDICT: FAIL',
    }),
  );

  assert.equal(result.verdict, 'FAIL');
  assert.equal(result.proseVerdict, 'Request changes');
  assert.equal(result.findings.length, 2);
  assert.equal(result.findings[0].severity, 'High');
  assert.equal(result.findings[0].path, 'corobimy/settings.py');
  assert.equal(result.findings[0].line, 23);
  assert.equal(result.findings[1].severity, 'Nit');
  assert.deepEqual(result.violations, []);
});

test('absent token yields a null verdict and a token-missing violation', () => {
  const result = parseReview(review({ token: null }));

  assert.equal(result.verdict, null);
  assert.ok(result.violations.some((v) => v.startsWith(VIOLATION.TOKEN_MISSING)));
});

test('an unreadable token value counts as missing, not as an answer', () => {
  const result = parseReview(review({ token: 'AI-CR-VERDICT: MAYBE' }));

  assert.equal(result.verdict, null);
  assert.ok(result.violations.some((v) => v.startsWith(VIOLATION.TOKEN_MISSING)));
});

test('doubled token is surfaced — the gap the old grep silently accepted', () => {
  const result = parseReview(review({ token: 'AI-CR-VERDICT: PASS\nAI-CR-VERDICT: PASS' }));

  // The verdict is still readable, so CI keeps labelling — but it is a violation now.
  assert.equal(result.verdict, 'PASS');
  assert.ok(result.violations.some((v) => v.startsWith(VIOLATION.TOKEN_DUPLICATED)));
});

test('trailing prose after the token breaks the final-line rule', () => {
  const result = parseReview(review({ trailing: 'Let me know if you want me to re-review.' }));

  assert.equal(result.verdict, 'PASS');
  assert.ok(result.violations.some((v) => v.startsWith(VIOLATION.TOKEN_NOT_FINAL)));
});

test('text on the token line itself breaks the final-line rule', () => {
  const result = parseReview(review({ token: 'AI-CR-VERDICT: PASS (nice work!)' }));

  assert.equal(result.verdict, 'PASS');
  assert.ok(result.violations.some((v) => v.startsWith(VIOLATION.TOKEN_NOT_FINAL)));
});

test('a missing grade label is named in the violation', () => {
  const grades = GRADES.split('\n')
    .filter((line) => !line.includes('Idiomaticity'))
    .join('\n');
  const result = parseReview(review({ grades }));

  assert.equal(result.grades.length, 5);
  assert.ok(
    result.violations.some((v) => v === `${VIOLATION.GRADE_LABEL_MISSING}: Idiomaticity`),
    `expected a missing-label violation, got ${JSON.stringify(result.violations)}`,
  );
});

test('a grade label present but unscored is distinguished from a missing one', () => {
  // Observed from claude-sonnet-4.5 on a config-only change: it named the
  // criterion and refused to score it. "missing" would be the wrong diagnosis.
  const grades = GRADES.replace(
    '- **Test / risk coverage** 6/10 — happy path only.',
    '- **Test / risk coverage** N/A — configuration change, no testable behaviour.',
  );
  const result = parseReview(review({ grades }));

  assert.equal(result.grades.length, 6);
  const unscored = result.grades.find((g) => g.label.includes('Test'));
  assert.equal(unscored?.score, null);
  assert.ok(result.violations.some((v) => v === `${VIOLATION.GRADE_NOT_SCORED}: Test / risk coverage`));
  assert.ok(
    !result.violations.some((v) => v.startsWith(VIOLATION.GRADE_LABEL_MISSING)),
    'an unscored label must not also report as missing',
  );
});

test('an out-of-vocabulary severity is flagged and leaves severity null', () => {
  const result = parseReview(
    review({
      findings: '1. **[Critical]** `attractions/models.py:5` — invented severity.',
    }),
  );

  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].severity, null);
  assert.equal(result.findings[0].rawSeverity, 'Critical');
  assert.ok(result.violations.some((v) => v === `${VIOLATION.SEVERITY_INVALID}: Critical`));
});

test('a High finding under a PASS token is a self-consistency violation', () => {
  const result = parseReview(
    review({
      verdict: '**Approve with comments**',
      findings: '1. **[High]** `corobimy/settings.py:23` — auth boundary gap on the save endpoint.',
      token: 'AI-CR-VERDICT: PASS',
    }),
  );

  assert.equal(result.verdict, 'PASS');
  assert.ok(
    result.violations.some((v) => v.startsWith(VIOLATION.TOKEN_CONTRADICTS_REVIEW)),
    `expected a contradiction violation, got ${JSON.stringify(result.violations)}`,
  );
});

test('Request changes with only a Nit finding still implies FAIL', () => {
  const result = parseReview(
    review({
      verdict: '**Request changes**',
      findings: '1. **[Nit]** `attractions/views.py:8` — unused import.',
      token: 'AI-CR-VERDICT: PASS',
    }),
  );

  assert.ok(result.violations.some((v) => v.startsWith(VIOLATION.TOKEN_CONTRADICTS_REVIEW)));
});

test('surface formatting is tolerated: backticked token, ## headings, no bold', () => {
  const body = [
    '## Summary',
    'A clean change.',
    '',
    '## Verdict',
    'Approve',
    '',
    '## Findings',
    'No issues found.',
    '',
    '## Grades',
    'Implementation correctness: 8/10',
    'Idiomaticity: 8/10',
    'Complexity: 9/10',
    'Test / risk coverage: 7/10',
    'Documentation: 7/10',
    'Security & safety: 9/10',
    '',
    '`AI-CR-VERDICT: PASS`',
  ].join('\n');

  const result = parseReview(body);

  assert.equal(result.verdict, 'PASS');
  assert.equal(result.grades.length, 6);
  assert.deepEqual(result.violations, []);
});

test('an empty review is missing everything rather than throwing', () => {
  const result = parseReview('');

  assert.equal(result.verdict, null);
  assert.deepEqual(result.sections, {
    Summary: false,
    Verdict: false,
    Findings: false,
    Grades: false,
  });
  assert.ok(result.violations.some((v) => v.startsWith(VIOLATION.TOKEN_MISSING)));
  assert.equal(result.violations.filter((v) => v.startsWith(VIOLATION.GRADE_LABEL_MISSING)).length, 6);
});
