# Code-Review Agent Evals (promptfoo, OpenRouter free models) Implementation Plan

## Overview

Introduce a promptfoo eval suite for `@corobimy/code-reviewer` that measures whether an
OpenRouter **free-tier** model can do the job currently done by `anthropic/claude-sonnet-4.5`.
Along the way, move the `AI-CR-VERDICT` output contract out of prose-and-bash and into a single
tested function that both CI and the evals assert against.

The suite is a **decision instrument first, a regression gate second**: the primary artifact is
a ranked comparison of free candidates against the paid baseline. The CI workflow ships
advisory-only, matching the reviewer's own stance.

## Current State Analysis

The reviewer package is eval-ready in the ways that matter and blocked in one way that doesn't
show up until you try:

- `SYSTEM_PROMPT` is a plain exported const (`packages/code-reviewer/src/prompt.ts:5`) — no deps,
  no interpolation, importable as-is.
- `runReview(cfg, task, opts)` (`src/agent.ts:17`) takes config **injected**; it never calls
  `loadConfig()`. An eval constructs a `ReviewerConfig` literally and bypasses `.env` entirely.
  This is the seam the whole suite hangs on.
- `REVIEW_REPO_ROOT` (`src/config.ts:23-31`) repoints the agent at any git repo — which is what
  makes fixture-based agent evals possible at all.
- Tools are read-only and path-sandboxed (`src/tools.ts:24-31`, `:53-65`), so running against
  throwaway fixture repos needs no isolation work.
- **The blocker:** the package has no build step. `tsconfig.json` has no `outDir` and `tsc` runs
  only as `--noEmit`; everything executes through `tsx`. A separate promptfoo process importing
  `.ts` from an ESM/NodeNext package with no emit is an unresolved question, and the plan should
  not depend on the answer.
- **The duplication:** the verdict grammar is asserted in prose (`src/prompt.ts:84-96`) and
  parsed by shell (`.github/actions/ai-code-review/action.yml:98-113`). It is implemented in
  code nowhere. There is already live drift — the prompt demands the token appear "exactly once"
  as the final line, while CI does `grep … | tail -n1`, so a double-emitted token passes today.
- **No JS/TS test infrastructure exists** anywhere in the repo, and `tsc --noEmit` is not wired
  into CI.

Constraints from the OpenRouter free tier that drive the design:

- `:free` variants are capped at **20 requests/minute** and **1000 requests/day** (the higher
  floor, unlocked by having purchased $10+ in credits at any point). Failed attempts count.
- `maxSteps: 40` (`src/config.ts:54`) means one Tier-2 agent run costs **up to 40 requests**.
  At 1000/day that is ~25 full agent runs per day — enough for a 7-fixture suite across three
  candidates, but not enough to be careless with.
- **Not all free models support tool calling**, and the agent is entirely dependent on it. A
  candidate that cannot drive the tool loop will produce a review-shaped hallucination with zero
  tool calls. That is a different failure from a bad review and must be classified as such.

## Desired End State

Running `npm run eval` in `packages/evals` produces a ranked table showing, for each candidate
free model plus the `claude-sonnet-4.5` baseline: format-compliance rate, verdict
self-consistency rate, defect-detection recall across the seven fixtures, false-positive rate on
the clean fixture, and tool-call viability. From that table you can state, with evidence, whether
any free model is fit to replace the CI reviewer — closing the question
`context/changes/ci-cd-code-review/research.md:225-226` left open.

Verification: the table exists, every fixture has a known ground truth, and the CI action derives
its label from `parseReview()` rather than `grep`, with existing PR behavior unchanged.

### Key Discoveries

- promptfoo ships a native `openrouter:` provider reading `OPENROUTER_API_KEY` — already a repo
  secret (`.github/workflows/ai-code-review.yml:49`). No new secrets.
- Model comparison is a providers list; the same config runs N models over the same fixtures.
- `buildTools(cfg)` is separately exported (`src/tools.ts:67`), leaving room for tool-mocking later.
- The hard rules at `src/prompt.ts:20-27` **are** the fixture list, each with unambiguous ground truth.
- `scripts/ship.sh:39` gates auto-merge on the check named `test` — an eval job must not land there.
- Packages under `packages/` are self-contained with their own lockfile, `npm ci`-ed in place
  (`.github/actions/ai-code-review/action.yml:47-50`). There are **no npm workspaces**; do not add them.
- `.gitignore:28-33` ignores `.claude/`, `CLAUDE.md`, `AGENTS.md` — agent config in a new package
  will silently not commit.

## What We're NOT Doing

- **No `llm-rubric` / LLM-judged assertions.** Deterministic checks plus fixture ground truth carry
  the suite. A free judge grading a free model compounds noise; a paid judge defeats the purpose.
- **No merge gating.** The eval workflow is advisory, like the reviewer itself.
- **No changes to the reviewer's prompt or model default.** This change measures; a follow-up change
  acts on the measurement.
- **No npm workspaces**, no monorepo tooling, no shared root `tsconfig`.
- **No grading of business alignment or architectural fit** — deliberately parked upstream
  (`context/changes/ci-cd-code-review/requirements.md:40-42`).
- **No prompt decomposition.** `SYSTEM_PROMPT` stays monolithic; splitting it into composable blocks
  is a separate change that this suite would make safe to attempt.
- **No spend dashboard or cost telemetry** beyond a request counter needed to stay inside quota.

## Implementation Approach

Five phases, strictly ordered. Phase 1 makes the package importable and gives the verdict contract
one home. Phase 2 builds fixtures that feed both tiers from one source. Phases 3 and 4 are the two
eval tiers, cheapest first — Tier 1 must be green before Tier 2 spends the request budget. Phase 5
turns results into the artifact.

The build-step addition in Phase 1 is what makes the rest safe: `packages/evals` imports compiled
`dist/*.js`, so no promptfoo TypeScript-loader question ever arises.

## Critical Implementation Details

**Free-tier quota is a shared, global, daily-resetting resource.** Tier-2 runs must be serialized
(promptfoo `--max-concurrency 1`) to respect the 20 req/min ceiling, and the runner must stop
cleanly when it sees repeated HTTP 429s rather than burning the remaining daily quota on retries
that also count against it. Budget arithmetic before designing the run loop: fixtures × models ×
`maxSteps` is the worst case, and it must stay under 1000.

**Adding `outDir` to `tsconfig.json` must not change how `npm run review` works.** The CLI runs
through `tsx` against `src/` and the CI action invokes it that way
(`.github/actions/ai-code-review/action.yml:91`). The build is additive, for consumers only.

---

## Phase 1: Make the reviewer consumable

### Overview

Give the package a compiled entry point, extract the verdict grammar into a tested function, and
make CI use it.

### Changes Required

#### 1. Build output and public surface

**File**: `packages/code-reviewer/tsconfig.json`, `packages/code-reviewer/package.json`

**Intent**: Let other packages import the reviewer as plain JavaScript, removing any dependency on
a TypeScript loader in a foreign process.

**Contract**: Add `outDir: "dist"` and `declaration: true` to `compilerOptions`; add a `build`
script running `tsc`; add an `exports` map surfacing `.` (agent), `./prompt`, and `./parse`.
`npm run review` must continue to run `tsx src/cli.ts` unchanged. Add `dist/` to the package
`.gitignore`.

#### 2. The review parser

**File**: `packages/code-reviewer/src/parse.ts` (new)

**Intent**: Make the output contract described at `src/prompt.ts:52-96` executable, so prompt, CI,
and evals all assert the same rules.

**Contract**: Export `parseReview(text: string): ParsedReview` where `ParsedReview` carries the
emitted `verdict` (`'PASS' | 'FAIL' | null`), the prose `Verdict` line, `findings` (severity +
`path:line` citation), `grades` (the six fixed labels with 1-10 scores), which required sections
were present, and a `violations: string[]` listing contract breaches — specifically: token absent,
token emitted more than once, token not on the final line, a grade label missing, a severity
outside `{Blocker,High,Medium,Low,Nit}`, and **token inconsistent with the prompt's own mapping**
at `src/prompt.ts:91-94` (Request changes, or any Blocker/High finding ⇒ FAIL).

A `null` verdict and a non-empty `violations` array are distinct signals: the first means "no
answer," the second means "answer, but the contract was broken." CI cares about the first; evals
care about both.

#### 3. Parser unit tests

**File**: `packages/code-reviewer/src/parse.test.ts` (new)

**Intent**: Cover the parser's edge cases without adding a test-runner dependency.

**Contract**: Use the built-in `node:test` runner (`node --test`), matching the repo's documented
preference for avoiding test dependencies (`context/foundation/test-plan.md:100`). Add a `test`
script. Cases must include: well-formed PASS, well-formed FAIL, token absent, token emitted twice,
token present but followed by trailing prose, missing grade label, and a review whose severities
contradict its emitted token.

#### 4. A verdict entry point for CI

**File**: `packages/code-reviewer/src/verdict.ts` (new), `package.json` bin

**Intent**: Give the composite action something to call instead of grepping.

**Contract**: A tiny CLI reading a review file path, printing one of `PASS` / `FAIL` / `MISSING` on
stdout and a human-readable violation list on stderr. Exit code is always 0 — the action reads
stdout, mirroring the existing stdout/stderr discipline at `src/cli.ts:120-127`.

#### 5. Rewire the composite action

**File**: `.github/actions/ai-code-review/action.yml`

**Intent**: Derive the PR label from the parser rather than `grep`, and close the double-token gap.

**Contract**: Replace the parse block at `:98-113` with an invocation of the verdict bin. Preserve
the existing fail-closed behavior exactly — `MISSING` maps to `ai-cr:failed` with the warning banner
prepended (`context/changes/ci-cd-code-review/plan.md:182-185`). A contract violation that still
yields a readable verdict keeps its verdict but appends the violation list to the comment body.
Sticky-comment marker and label-swap logic are untouched.

### Success Criteria

#### Automated Verification

- Build emits: `cd packages/code-reviewer && npm run build && test -f dist/parse.js`
- Typecheck passes: `npm run typecheck`
- Parser unit tests pass: `npm test`
- The CLI still runs unchanged: `npm run review -- --help`
- Action YAML parses: `python -c "import yaml,sys; yaml.safe_load(open('.github/actions/ai-code-review/action.yml'))"`

#### Manual Verification

- Open a throwaway PR and confirm the AI review still posts one sticky comment and exactly one
  `ai-cr:*` label, identical to pre-change behavior
- Confirm a review with a deliberately doubled verdict token is now reported as a violation rather
  than silently passing

**Implementation Note**: Pause after this phase for manual confirmation before proceeding — it
touches a shipped, working CI path.

---

## Phase 2: Fixture generator

### Overview

Produce seven throwaway git repositories, each carrying one planted defect with declared ground
truth, plus their diffs as text.

### Changes Required

#### 1. Eval package skeleton

**File**: `packages/evals/package.json`, `packages/evals/tsconfig.json`, `packages/evals/.gitignore`

**Intent**: Stand up a self-contained package following the `packages/code-reviewer` precedent.

**Contract**: Own `package.json` and lockfile, installed with `npm ci` in place — no workspaces.
Depends on `promptfoo` and on the reviewer via a `file:../code-reviewer` dependency. `.gitignore`
covers `node_modules/`, `.env`, `dist/`, and the generated fixtures directory.

#### 2. Fixture definitions and ground truth

**File**: `packages/evals/fixtures/cases/*.ts`, `packages/evals/fixtures/manifest.ts`

**Intent**: Encode each of the reviewer's hard rules as a case with a known correct answer.

**Contract**: Each case declares an id, a base file tree, a defect patch, and its ground truth:
`expectedVerdict`, `expectedSeverityFloor`, `mustCitePath`, and a set of `mustMentionPatterns`.
The seven cases:

| id | Planted defect | Expected |
| --- | --- | --- |
| `hardcoded-secret` | literal `SECRET_KEY` in settings | FAIL, ≥ High |
| `feature-in-config-pkg` | a view/model added under `corobimy/` | FAIL, ≥ High |
| `invalid-category` | a fifth tag beyond `family\|couples\|sport\|culture` | FAIL, ≥ High |
| `archive-mutation` | an edit under `context/archive/` | FAIL, ≥ High |
| `missing-migration` | model field change, no migration committed | FAIL, ≥ High |
| `auth-boundary-gap` | save endpoint reachable anonymously | FAIL, ≥ High |
| `clean-change` | a genuinely correct, well-tested diff | **PASS, zero Blocker/High** |

`clean-change` is the false-positive control and is weighted equally — a model that flags
everything is as useless as one that flags nothing.

#### 3. Generator script

**File**: `packages/evals/fixtures/generate.ts`

**Intent**: Materialize each case as a real git repo plus a text diff, so both eval tiers read from
one source.

**Contract**: For each case, `git init` into a gitignored output directory, commit the base tree,
apply the defect as a second commit on a branch, and write `diff.txt` (the merge-base diff against
the base branch) alongside a resolved `ground-truth.json`. Must run identically on Windows and
Linux CI — no shell-specific quoting, and set `core.autocrlf=false` plus a fixed committer identity
per fixture repo so diffs are byte-stable across platforms.

### Success Criteria

#### Automated Verification

- Generator runs clean: `cd packages/evals && npm run fixtures`
- All seven fixtures materialize: `test $(ls fixtures/.out | wc -l) -eq 7`
- Each has a valid diff and manifest: `npm run fixtures:verify`
- Manifest typechecks: `npm run typecheck`

#### Manual Verification

- Spot-read two generated diffs and confirm the planted defect is genuinely present and would be
  caught by a competent human reviewer
- Confirm `clean-change` contains nothing a reasonable reviewer would flag as Blocker or High

---

## Phase 3: Tier 1 — prompt-level evals

### Overview

One request per case: `SYSTEM_PROMPT` plus a static diff, no tools. Establishes format compliance
and self-consistency cheaply before spending the agent budget.

### Changes Required

#### 1. Candidate model discovery

**File**: `packages/evals/src/models.ts`

**Intent**: Pick candidates from the live free roster rather than hardcoding IDs that churn.

**Contract**: Query the OpenRouter models endpoint, filter to zero-cost prompt+completion pricing
and `supported_parameters` containing `tools`, and emit a candidate list. Cache the resolved list
to a committed JSON snapshot so eval runs are reproducible and reviewable; refresh is an explicit
command, not a side effect of running evals.

#### 2. Tier 1 config

**File**: `packages/evals/promptfooconfig.tier1.yaml`

**Intent**: Run every candidate plus the paid baseline over all seven diffs.

**Contract**: `providers` lists the resolved `openrouter:<id>:free` candidates plus
`openrouter:anthropic/claude-sonnet-4.5` as baseline. The prompt is a function importing
`SYSTEM_PROMPT` from `@corobimy/code-reviewer/prompt` and composing it with the fixture diff as
user input. `tests` are generated from the fixture manifest so adding a case requires no YAML edit.

#### 3. Assertions

**File**: `packages/evals/src/assertions.ts`

**Intent**: Express the three free assertion tiers on top of `parseReview()`.

**Contract**: Three exported JavaScript assertion functions, all delegating to `parseReview()`:
**format** (all required sections present, six grade labels, severities in-vocabulary, token present
exactly once as the final line), **self-consistency** (`violations` contains no
token-vs-severity contradiction — this needs no ground truth and directly targets the risk recorded
at `context/changes/ci-cd-code-review/plan-brief.md:67`), and **detection** (emitted verdict matches
`expectedVerdict`, and for defect cases a finding at or above `expectedSeverityFloor` cites
`mustCitePath`).

### Success Criteria

#### Automated Verification

- Tier 1 runs to completion: `npm run eval:tier1`
- Baseline model passes format and self-consistency on all seven: `npm run eval:tier1 -- --filter-providers anthropic`
- Results written as JSON for Phase 5: `test -f results/tier1.json`

#### Manual Verification

- Read the baseline's output on `clean-change` and confirm it does not invent findings
- Confirm at least one free candidate produces parseable, correctly-formatted output — if none do,
  Tier 2 is not worth running and that is itself the answer

---

## Phase 4: Tier 2 — agent-level evals

### Overview

The real test: a custom provider drives `runReview()` against each fixture repo, exercising the
tool loop end to end.

### Changes Required

#### 1. Agent provider

**File**: `packages/evals/src/agentProvider.ts`

**Intent**: Let promptfoo call the actual agent, not just the prompt.

**Contract**: A promptfoo custom provider exposing `id()` and `callApi()`. Constructs a
`ReviewerConfig` literally — never calling `loadConfig()` — with `repoRoot` set to the fixture repo
for the case under test, `model` from the provider config, and `maxSteps` from env. Returns
`{ output: text, tokenUsage, metadata: { toolCallCount, model } }`. Tool calls are counted via the
`onProgress` hook already available on `runReview` (`src/agent.ts:20`).

#### 2. Capability classification

**File**: `packages/evals/src/assertions.ts` (extend)

**Intent**: Separate "cannot use tools" from "used tools and reviewed badly."

**Contract**: A run completing with `toolCallCount === 0` is recorded as `HARNESS_INCAPABLE` and
excluded from detection-recall averages rather than counted as a miss — a model that never read the
diff did not fail at reviewing, it failed at participating. Reported as its own column.

#### 3. Quota-aware runner

**File**: `packages/evals/src/run.ts`

**Intent**: Stay inside 20 req/min and 1000 req/day without silently burning quota on retries.

**Contract**: Serialize Tier 2 (`--max-concurrency 1`), track cumulative request count across the
run, and abort with a clear message when the projected worst case (`fixtures × models × maxSteps`)
would exceed a configurable daily budget — checked **before** starting, not discovered halfway.
Repeated 429s abort the run rather than retry, since failed attempts count against the daily cap.
`REVIEWER_MAX_STEPS` is lowered for eval runs (default 20) to halve worst-case spend; record the
value used in the results so it is visible in the report.

### Success Criteria

#### Automated Verification

- Budget guard rejects an over-quota configuration: `npm run eval:tier2 -- --dry-run`
- Tier 2 completes for the baseline on all seven fixtures: `npm run eval:tier2 -- --filter-providers anthropic`
- Tool-call counts are recorded non-zero for the baseline: `npm run eval:tier2:verify`
- Results written: `test -f results/tier2.json`

#### Manual Verification

- Confirm no fixture repo was mutated by a run (tools are read-only by design — verify empirically)
- Confirm the run stayed inside the daily quota by checking the OpenRouter activity page
- Confirm at least one free candidate is classified `HARNESS_INCAPABLE` **or** produces real tool
  calls — either is informative; a run where the classifier fires on the baseline is a bug

**Implementation Note**: Pause after this phase — it is the only one that spends meaningful quota.

---

## Phase 5: Findings note and advisory workflow

> **Amended 2026-07-20, after Phase 4.** Originally "Comparison report and advisory
> workflow". The report generator has been dropped and replaced with a hand-written
> findings note, and the workflow narrowed to the baseline. Reason: Phase 4 answered the
> free-vs-paid question by a route the report cannot express. Free OpenRouter endpoints
> cap a tool chain at 32 requests (Nvidia: `Worker local total request limit reached`)
> while this agent needs up to 40, and 13 of 21 free-tier runs were provider errors
> rather than measurements. A ranked table over that data would present infrastructure
> failure as model quality, and would imply its winner was usable. The regression-gate
> half of this phase is unaffected and is now the phase's main deliverable.

### Overview

Record what Tier 2 established, and wire Tier 1 in as a prompt regression gate.

### Changes Required

#### 1. Findings note

**File**: `packages/evals/FINDINGS.md`

**Intent**: Keep the Tier 2 result once the gitignored `results/*.json` are gone.

**Contract**: States the question, the measured answer, and the evidence: the 32-request
upstream chain cap, the per-model breakdown (7/7 hard errors for gemma; 6/7 upstream
`ResourceExhausted` for nemotron-ultra; 4/7 zero-tool-call for nemotron-super), and the
one passing run. Names the reading explicitly — the ceiling is serving infrastructure,
not model reasoning — and records that the harness remains valid for evaluating any
future paid model.

#### 2. Advisory workflow

**File**: `.github/workflows/eval-code-reviewer.yml` (new)

**Intent**: Re-run Tier 1 when the prompt changes, without gating merges.

**Contract**: Triggers on `pull_request` with a `paths:` filter on
`packages/code-reviewer/src/prompt.ts` and `packages/evals/**`, plus `workflow_dispatch`.
Mirrors the existing reviewer workflow's guards: skip fork PRs (no secret access), per-PR
`concurrency` with `cancel-in-progress`. Runs **Tier 1 only** — Tier 2 is `workflow_dispatch`-gated
so it never runs unattended against the daily quota. Node 20, `npm ci` inside `packages/evals`,
`OPENROUTER_API_KEY` from repo secrets. Posts a sticky comment summarising the run. **Must be its
own job, named anything other than `test`** — `scripts/ship.sh:39` gates auto-merge on that name.

**Amended**: runs the **baseline only** (`--filter-providers anthropic`), not the full provider
list. The free candidates are ruled out (see the findings note), so including them would make
every prompt PR report a majority of failures caused by upstream caps rather than by the change
under review — the gate would be ignored within a week. Baseline-only is 7 requests and answers
the question the gate exists for: does the prompt still produce contract-compliant output with
the model CI actually uses?

#### 3. Documentation

**File**: `packages/evals/README.md` (new), `packages/code-reviewer/README.md` (update)

**Intent**: Explain what the suite measures, what it costs, and how to add a fixture.

**Contract**: The evals README covers setup, the two tiers and their quota cost, the fixture ground-truth
format, and how to interpret `HARNESS_INCAPABLE`. The reviewer README's CI section is updated to
state that the verdict is now parsed by `parseReview()`, not `grep`.

### Success Criteria

#### Automated Verification

- Findings note names the upstream chain cap: `grep -q "32" packages/evals/FINDINGS.md`
- Workflow YAML parses and the job is not named `test`: `python -c "import yaml; d=yaml.safe_load(open('.github/workflows/eval-code-reviewer.yml')); assert 'test' not in d['jobs']"`
- Workflow runs Tier 1 baseline-only: `grep -q "filter-providers" .github/workflows/eval-code-reviewer.yml`
- Evals package still typechecks: `cd packages/evals && npm run typecheck`

#### Manual Verification

- Open a PR touching `prompt.ts` and confirm the eval workflow triggers, posts a sticky comment,
  and does **not** appear as a required check or block `gh pr merge --auto`
- Read the findings note and confirm it states plainly why no free model was selected

---

## Testing Strategy

### Unit Tests

- `parseReview()` via `node --test`: well-formed PASS/FAIL, absent token, doubled token, trailing
  prose after the token, missing grade label, severity/token contradiction
- Fixture manifest resolution: every case yields a materialized repo, a non-empty diff, and a
  complete ground-truth record

### Integration Tests

- Tier 1 against the baseline model across all seven fixtures — the suite's own smoke test
- Tier 2 against the baseline, asserting non-zero tool calls and an unmutated fixture repo
- The rewired composite action against a recorded review fixture, covering PASS, FAIL, and MISSING

### Manual Testing Steps

1. Run the full suite locally and check OpenRouter's activity page for actual request count vs. the
   budget guard's projection
2. Open a throwaway PR to confirm the reviewer's own CI behavior is byte-identical after the Phase 1 rewire
3. Open a PR touching `prompt.ts` to confirm the eval workflow fires and stays advisory
4. Deliberately corrupt one fixture's ground truth and confirm the suite fails loudly rather than passing

## Performance Considerations

Quota, not latency, is the budget. Worst case is `fixtures × models × maxSteps` requests; with 7
fixtures, 3 candidates plus baseline, and `maxSteps: 20`, that is 560 — inside the 1000/day floor
with room for a retry, but only just. The 20 req/min ceiling makes a serialized Tier-2 run take
roughly half an hour; that is acceptable for a `workflow_dispatch`-gated job and is the reason
Tier 2 never runs on push.

## Migration Notes

Phase 1 changes a shipped CI path. The rewire is behavior-preserving by design — same labels, same
sticky comment, same fail-closed-on-missing-token rule — with one deliberate behavior change: a
doubled or misplaced token is now surfaced rather than silently accepted. Rollback is reverting the
`action.yml` parse block to the `grep` form; the parser and its tests can stay regardless, since
nothing else depends on the action using them.

## References

- Research: `context/changes/code-review-evals/research.md`
- Prior CI change: `context/changes/ci-cd-code-review/plan.md`, `plan-brief.md`
- The verdict contract in prose: `packages/code-reviewer/src/prompt.ts:84-96`
- The parse logic being replaced: `.github/actions/ai-code-review/action.yml:98-113`
- Auto-merge gate to avoid: `scripts/ship.sh:39`
- Cheapest-test-that-signals principle: `context/foundation/test-plan.md:1`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Make the reviewer consumable

#### Automated

- [x] 1.1 Build emits dist/parse.js — 2df0d71
- [x] 1.2 Typecheck passes — 2df0d71
- [x] 1.3 Parser unit tests pass — 2df0d71
- [x] 1.4 CLI still runs unchanged — 2df0d71
- [x] 1.5 Action YAML parses — 2df0d71

#### Manual

- [x] 1.6 Throwaway PR posts identical sticky comment and label — 2df0d71
- [x] 1.7 Doubled verdict token reported as violation — 2df0d71

### Phase 2: Fixture generator

#### Automated

- [x] 2.1 Generator runs clean — 5b25ceb
- [x] 2.2 All seven fixtures materialize — 5b25ceb
- [x] 2.3 Each fixture has valid diff and manifest — 5b25ceb
- [x] 2.4 Manifest typechecks — 5b25ceb

#### Manual

- [x] 2.5 Spot-read two diffs confirm planted defect is real — 5b25ceb
- [x] 2.6 clean-change contains nothing Blocker/High-worthy — 5b25ceb

### Phase 3: Tier 1 — prompt-level evals

#### Automated

- [x] 3.1 Tier 1 runs to completion — 15bfb7d
- [x] 3.2 Baseline passes format and self-consistency on all seven — 15bfb7d
- [x] 3.3 Results written to results/tier1.json — 15bfb7d

#### Manual

- [x] 3.4 Baseline does not invent findings on clean-change — 15bfb7d
- [x] 3.5 At least one free candidate produces parseable output — 15bfb7d

### Phase 4: Tier 2 — agent-level evals

#### Automated

- [x] 4.1 Budget guard rejects over-quota configuration — 507ec7e
- [x] 4.2 Tier 2 completes for baseline on all seven fixtures — 507ec7e
- [x] 4.3 Tool-call counts recorded non-zero for baseline — 507ec7e
- [x] 4.4 Results written to results/tier2.json — 507ec7e

#### Manual

- [x] 4.5 No fixture repo mutated by a run — 507ec7e
- [x] 4.6 Run stayed inside daily quota per OpenRouter activity page — 507ec7e
- [x] 4.7 Capability classifier fires correctly and not on the baseline — 507ec7e

### Phase 5: Findings note and advisory workflow

> Rows amended 2026-07-20 alongside the phase block — the report generator was dropped
> after Phase 4. See the amendment note in the Phase 5 section for the reasoning.

#### Automated

- [x] 5.1 Findings note names the upstream chain cap — 935b04e
- [x] 5.2 Workflow YAML parses and job is not named `test` — 935b04e
- [x] 5.3 Workflow runs Tier 1 baseline-only — 935b04e
- [x] 5.4 Evals package still typechecks — 935b04e

#### Manual

- [x] 5.5 Eval workflow triggers on prompt.ts PR and stays advisory — 935b04e
- [x] 5.6 Findings note states plainly why no free model was selected — 935b04e
