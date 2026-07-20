/**
 * `npm run eval:tier2:verify` — check that a Tier 2 run measured what it claims to.
 *
 * The failure this exists to catch is specific and quiet. The capability
 * classifier reads a tool-call count the provider derives from `runReview`'s
 * progress lines (`agentProvider.ts`). If that log format ever changes, the
 * count silently becomes zero, every model is classified `HARNESS_INCAPABLE`,
 * and the report confidently concludes that no free model can drive the tool
 * loop — including the baseline, which demonstrably can, because it does so in
 * production on every PR.
 *
 * So: the baseline recording zero tool calls is treated as a bug in the harness,
 * never as a finding about the model. A free candidate recording zero is a
 * finding, and is reported rather than failed.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PACKAGE_ROOT } from './env.js';
import { BASELINE_MODEL } from './models.js';

const RESULTS_PATH = resolve(PACKAGE_ROOT, 'results', 'tier2.json');

interface ResultRow {
  provider?: { id?: string; label?: string };
  vars?: { fixtureId?: string };
  response?: { metadata?: { toolCallCount?: number; maxSteps?: number } };
  metadata?: { toolCallCount?: number; maxSteps?: number };
  /** promptfoo's ResultFailureReason: 0 none, 1 assertion failed, 2 provider errored. */
  failureReason?: number;
  error?: string;
}

/**
 * Only a provider error means the call never happened. `row.error` is also
 * populated by a *failing assertion*, which is an ordinary measurement result —
 * counting those as errors would report a working run as a broken one.
 */
const FAILURE_REASON_ERROR = 2;

function loadRows(): ResultRow[] {
  let raw: string;
  try {
    raw = readFileSync(RESULTS_PATH, 'utf8');
  } catch {
    throw new Error(`no results at ${RESULTS_PATH} — run \`npm run eval:tier2\` first`);
  }

  const parsed = JSON.parse(raw) as { results?: ResultRow[] | { results?: ResultRow[] } };
  // promptfoo has shipped both a flat and a nested results shape; accept either
  // rather than pinning the verifier to one minor version.
  const results = Array.isArray(parsed.results) ? parsed.results : parsed.results?.results;
  if (!Array.isArray(results) || results.length === 0) {
    throw new Error(`${RESULTS_PATH} contains no results`);
  }
  return results;
}

function toolCalls(row: ResultRow): number | undefined {
  return row.response?.metadata?.toolCallCount ?? row.metadata?.toolCallCount;
}

function modelOf(row: ResultRow): string {
  return row.provider?.label || row.provider?.id || '(unknown)';
}

function main(): void {
  const rows = loadRows();
  const byModel = new Map<string, ResultRow[]>();
  for (const row of rows) {
    const model = modelOf(row);
    byModel.set(model, [...(byModel.get(model) ?? []), row]);
  }

  const problems: string[] = [];
  console.log(`Tier 2 results: ${rows.length} row(s) across ${byModel.size} model(s)\n`);

  for (const [model, modelRows] of byModel) {
    const counts = modelRows.map(toolCalls);
    const unrecorded = counts.filter((c) => c === undefined).length;
    const zero = counts.filter((c) => c === 0).length;
    const total = counts.reduce<number>((sum, c) => sum + (c ?? 0), 0);
    const errors = modelRows.filter((r) => r.failureReason === FAILURE_REASON_ERROR).length;

    // A case that spent every step it was given probably did not finish — the
    // agent emits its review as the last thing it does, so hitting the ceiling
    // truncates exactly the part being graded. Surfaced because the symptom
    // (no verdict token) is indistinguishable from a model that cannot format.
    const exhausted = modelRows.filter((r) => {
      const meta = r.response?.metadata ?? r.metadata;
      return meta?.maxSteps !== undefined && meta.toolCallCount === meta.maxSteps;
    }).length;

    const isBaseline = model.includes(BASELINE_MODEL);
    const tag = isBaseline ? ' (baseline)' : '';
    console.log(
      `  ${model}${tag}\n` +
        `    ${modelRows.length} case(s), ${total} tool call(s), ` +
        `${zero} with none, ${unrecorded} unrecorded, ${errors} errored\n` +
        `    ${exhausted} case(s) spent the full step budget`,
    );

    if (exhausted > 0) {
      console.log(
        `    ⚠ ${exhausted} case(s) hit the ceiling — raise REVIEWER_MAX_STEPS before\n` +
          '      reading any format or detection score for this model as a model property',
      );
    }

    if (unrecorded > 0) {
      // Missing metadata is a harness fault for any model: the provider always
      // attaches it, even on the error path.
      problems.push(
        `${model} has ${unrecorded} row(s) with no toolCallCount — the provider did not record metadata`,
      );
    }

    if (!isBaseline) continue;

    // The paid baseline, when present, is the harness's own control: it is known
    // to drive the tool loop in production, so zero from it is a bug here.
    // A candidate scoring zero is the measurement working.
    if (total === 0) {
      // Zero tool calls has two very different causes and they must not be
      // reported as one. A run that errored never reached the tool loop, so it
      // says nothing about the counter; a run that completed cleanly and still
      // counted nothing is the drift this check exists to catch.
      problems.push(
        errors === modelRows.length
          ? `baseline recorded zero tool calls, but all ${errors} case(s) errored — ` +
            'fix the errors above and re-run; this is not a counter problem'
          : 'baseline completed but recorded zero tool calls across every case — the ' +
            "tool-call counter in agentProvider.ts has almost certainly drifted from " +
            "runReview's progress format",
      );
    }
  }

  // Without the paid baseline in the run there is no known-capable control, so
  // "every model recorded zero tool calls" becomes ambiguous: either no free
  // model can drive the loop, or the counter is broken and the suite is about to
  // report a harness fault as a finding about the entire free tier. Requiring
  // *some* model to have driven the loop is the weaker check that still
  // distinguishes those two, and it is the strongest one available free-only.
  const hasBaseline = [...byModel.keys()].some((m) => m.includes(BASELINE_MODEL));
  const anyToolCalls = rows.some((r) => (toolCalls(r) ?? 0) > 0);

  if (!hasBaseline) {
    console.log(
      `\nNote: no ${BASELINE_MODEL} rows — running without the harness control.\n` +
        '  Tool-call counts are trusted here only because some model drove the loop.',
    );
    if (!anyToolCalls) {
      problems.push(
        'no model recorded a single tool call, and the run had no baseline to rule out ' +
          'a harness fault — re-run including the baseline before concluding anything ' +
          'about the free tier',
      );
    }
  }

  if (problems.length > 0) {
    console.error(`\n✗ ${problems.length} problem(s):\n`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }

  console.log(
    hasBaseline
      ? '\n✓ tool-call counts recorded, baseline drove the tool loop'
      : '\n✓ tool-call counts recorded, and at least one model drove the tool loop',
  );
}

try {
  main();
} catch (err) {
  console.error(`\n✗ ${(err as Error).message}`);
  process.exit(1);
}
