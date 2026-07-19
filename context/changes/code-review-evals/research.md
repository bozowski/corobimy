---
date: 2026-07-19T20:00:04+02:00
researcher: Przemek
git_commit: 7310d444f115fa4ce03cac1610879cdb0d08b05a
branch: main
repository: bozowski/corobimy
topic: "Eval-readiness of packages/code-reviewer, and whether promptfoo is the right harness"
tags: [research, codebase, code-reviewer, evals, promptfoo, ci]
status: complete
last_updated: 2026-07-19
last_updated_by: Przemek
---

# Research: Eval-readiness of `packages/code-reviewer` + promptfoo fit

**Date**: 2026-07-19T20:00:04+02:00
**Researcher**: Przemek
**Git Commit**: `7310d444f115fa4ce03cac1610879cdb0d08b05a`
**Branch**: `main`
**Repository**: bozowski/corobimy

## Research Question

Analyze the current state of `packages/code-reviewer` in the context of introducing
evals — reusability of prompts, importability of agents, etc. First pick for the eval
toolkit is promptfoo; if the tech stack doesn't align, evaluate other OSS options.

## Summary

**The package is unusually eval-ready, and promptfoo is the right fit.** Three seams
already exist by accident of good design: `SYSTEM_PROMPT` is an exported const, `runReview()`
takes an explicit config object rather than reading globals, and `REVIEW_REPO_ROOT` lets you
repoint the agent at an arbitrary git repo. Together those make an in-process custom provider
straightforward.

Four things stand in the way, in descending order of importance:

1. **The output contract has no parser in code.** The `AI-CR-VERDICT` grammar is asserted in
   the prompt and parsed by a `grep` in a bash step. An eval suite would be the *third*
   independent statement of the same contract. Extract a `parseReview()` into the package
   first — then prompt, CI, and evals share one definition.
2. **The agent's input is a git repo, not a prompt variable.** There is no "here is a diff,
   review it" entry point. Eval fixtures therefore have to be git repos (or real commits),
   which is the single biggest design decision in this change.
3. **`SYSTEM_PROMPT` is a monolith** — project brief, hard rules, workflow, and output format
   fused into one template-free string. You can eval it as-is, but you can't A/B one section
   without editing all of it.
4. **Cost.** A Tier-2 eval run is N fixtures × a full 40-step agent run. This has to be
   `paths:`-gated, not run on every push.

The recommended shape is **two tiers**: cheap prompt-level evals against static diffs that run
on every change to `prompt.ts`, and expensive agent-level evals against fixture repos that run
on demand. That ordering follows the project's own stated principle in
`context/foundation/test-plan.md:1` — "the cheapest test that gives a real signal for the risk
wins."

The highest-value finding: the CI change shipped with **"model doesn't emit the token
exactly/consistently" as its #1 risk, mitigated by manual verification only**
(`context/changes/ci-cd-code-review/plan-brief.md:67,78-79`). That is a named, written-down,
currently-unautomated regression risk. It is the justification for this change, in the
project's own words.

## Detailed Findings

### Prompt reusability — good seam, wrong granularity

[`src/prompt.ts`](https://github.com/bozowski/corobimy/blob/7310d444f115fa4ce03cac1610879cdb0d08b05a/packages/code-reviewer/src/prompt.ts) exports a single `SYSTEM_PROMPT` const (97 lines, `.trim()`-ed).

What works:
- It's a plain exported string with **no runtime dependencies** — importable from anywhere,
  including a promptfoo prompt function.
- It's **self-contained**: no interpolation, no partials, no file reads. Deterministic input.

What doesn't:
- **No variables.** promptfoo's `{{var}}` templating has nothing to bind to. To eval "does the
  agent behave differently when the diff is X" you must pass the diff as the *task* (user
  input), not through the system prompt — which is correct anyway, but it means the prompt
  itself is a fixed constant across the whole suite unless you introduce variants.
- **Monolithic.** Five distinct concerns in one string: the project description (`prompt.ts:11-18`),
  hard rules (`:20-27`), the working procedure (`:29-50`), the output format (`:52-82`), and the
  verdict-token spec (`:84-96`). Prompt-iteration evals want to vary one at a time. Splitting
  into exported named blocks composed by a builder function is a small, low-risk refactor that
  pays off immediately — and it's a prerequisite for any A/B eval worth running.
- **The output format is prose-specified, not schema-specified.** Six grade labels are
  required "exactly" (`:75-82`), severities are drawn from a fixed set (`:63`), and the token
  must be last and appear once (`:96`). All assertable — but only if something in code knows
  that grammar. See below.

### Agent importability — better than expected

[`src/agent.ts:17`](https://github.com/bozowski/corobimy/blob/7310d444f115fa4ce03cac1610879cdb0d08b05a/packages/code-reviewer/src/agent.ts#L17) exports
`runReview(cfg: ReviewerConfig, task: string, opts)`. This is the seam an eval harness needs,
and it has the right shape:

- **Config is injected, not read.** `runReview` never calls `loadConfig()` — it takes a
  `ReviewerConfig`. An eval can construct one literally (the interface is exported at
  `config.ts:11`) and skip `.env` entirely.
- **This matters**, because `loadConfig()` has module-scope side effects: `dotenv` runs at
  import time (`config.ts:9`) and the function throws on a missing/`REPLACE_ME` key
  (`config.ts:34-40`). An eval provider must import `agent.js` and *not* `config.js`'s loader
  path, or supply the env itself.
- **Tools are read-only and sandboxed** — `safeResolve` refuses paths outside the repo root
  (`tools.ts:24-31`) and git is allowlisted to 11 read-only subcommands (`tools.ts:53-65`).
  Safe to run in CI against fixture repos with no isolation work.
- **`buildTools(cfg)` is separately exported** (`tools.ts:67`), so a tool-mocking variant is
  possible later if you want to make agent-tier evals deterministic.

The one hard coupling: **`cfg.repoRoot` is the agent's input surface**. `runReview` receives a
natural-language `task` telling it *which* diff to look at, then the agent goes and gets that
diff itself via its own git tool. There is no path that accepts a diff as data. `REVIEW_REPO_ROOT`
(`config.ts:23-31`) makes this tractable — point it at a fixture repo — but it means fixtures
are git repositories, not text files.

### The missing parser — the most actionable finding

The `AI-CR-VERDICT` contract is currently stated in **two** places and implemented in **neither**:

- Asserted in prose in the prompt (`prompt.ts:84-96`).
- Parsed by shell in `.github/actions/ai-code-review/action.yml:98-113`:
  `grep -E '^AI-CR-VERDICT:' "$REVIEW_MD" | tail -n1`, with missing-token → `ai-cr:failed`
  (fail-closed, per `context/changes/ci-cd-code-review/plan.md:182-185`).

Note the drift already present: the prompt says the token "MUST be the final line and MUST
appear exactly once," but the CI parser takes `tail -n1` of *all matches* — so a model emitting
the token twice passes CI silently while violating the stated contract. An eval that asserts
the real contract would catch exactly that class of bug.

**Recommendation:** add `parseReview(text): { verdict, sections, findings[], grades[] }` to the
package and have the composite action call it (`node -e` or a tiny `verdict` bin) instead of
grepping. Then the eval asserts against the same parser CI uses, and the contract has one home.
This is a prerequisite worth doing *inside* this change, not after it.

### Fixture strategy — the real design decision

Three options, not mutually exclusive:

| Option | Ground truth | Cost | Tests |
|---|---|---|---|
| **A. Static diffs as text** — feed a diff in the task, no tools | Known (planted) | Cheapest | The prompt only |
| **B. Real commits** from repo history via `--commit <sha>` | None (unlabeled) | Medium | Prompt + tools + agent |
| **C. Synthetic fixture repos** with planted defects | Known (planted) | Highest | Everything, end-to-end |

Option C is where the value is, and the prompt hands you the fixture list for free. Each hard
rule at `prompt.ts:20-27` is a 1:1 test case with unambiguous ground truth:

- a hardcoded `SECRET_KEY` (must be flagged, must be Blocker/High → token FAIL)
- feature code added under `corobimy/` (must be flagged)
- a fifth category tag beyond `family|couples|sport|culture` (must be flagged)
- a modification under `context/archive/` (must be flagged)
- a model change with no accompanying migration (must be flagged)
- **a genuinely clean diff** (must *not* invent findings; token PASS) — the false-positive case,
  and the one most eval suites forget

Fixture repos can be built by a setup script that `git init`s a tiny tree and commits a
base + defect commit; they need not resemble corobimy beyond the files the rule touches.

### Assertion ladder

Most of the suite needs no LLM judge at all, which is the point:

1. **Deterministic (free).** Token present exactly once; token is the final line; the six grade
   labels present verbatim; severities within `{Blocker,High,Medium,Low,Nit}`; at least one
   `path:line` citation. promptfoo: `contains`, `regex`, `not-contains`.
2. **JavaScript assertion (free), self-consistency.** Parse the emitted severities and Verdict,
   recompute the PASS/FAIL the prompt's own mapping demands (`prompt.ts:91-94`), compare to the
   emitted token. **This needs no human labels and catches the #1 recorded risk directly.**
3. **Detection recall (fixture ground truth).** Does the review cite the planted defect's
   `path:line`, and at the required severity floor.
4. **`llm-rubric` (costs a judge call).** Reserve for the one thing assertions can't check: is
   the *explanation* substantiated, or hand-wavy. Use sparingly — and set the grader provider
   explicitly (see the neutrality note below) rather than taking promptfoo's default.

### promptfoo fit against this stack

**Verdict: aligned.** Specifics:

- **TS-native.** promptfoo supports custom providers as JS/TS modules
  (`promptfoo.dev/docs/providers/custom-api`), so a provider can `import { runReview }` and call
  the agent **in-process**. Every non-TS alternative has to cross a process boundary to reach
  this agent.
- **Packaging precedent already exists.** `packages/code-reviewer` established self-contained
  npm packages with their own `package-lock.json`, installed via `npm ci` *inside the package
  dir* (`.github/actions/ai-code-review/action.yml:47-50`). A sibling `packages/evals` follows
  that shape exactly. Note there are **no npm workspaces** in this repo — root `package.json`
  is Playwright-only and the two `node_modules` trees are disjoint. Adding workspaces would be
  a new pattern; don't, unless there's a separate reason.
- **CI shape matches.** `promptfoo/promptfoo-action@v1` supports `fail-on-threshold` and
  response caching keyed on content hash. But given the existing `ai-code-review.yml` is a
  hand-rolled workflow, a plain `npx promptfoo eval` step in a `paths:`-filtered workflow may
  be simpler than adopting the action — decide at plan time.
- **Escape hatch if the in-process import fights the build:** the package has **no build step**
  (`tsx`-only; `tsconfig.json` has no `outDir`, and `tsc` runs solely as `--noEmit`), so
  importing `.ts` from promptfoo's process needs the TS loader to cooperate. promptfoo does
  handle `.ts` providers, but **verify this with a 30-minute spike before committing to the
  design.** Fallback: `exec:` provider shelling out to the existing CLI, which already prints
  the review to stdout and diagnostics to stderr (`cli.ts:120-127`) — a clean, already-proven
  integration seam.

**Frictions to name honestly:**

- **Dependency weight vs. this project's minimalism.** `context/foundation/test-plan.md:100`
  records a deliberate choice — "No pytest dependency; tests run via `uv run python manage.py
  test`." promptfoo is a large dependency by that standard. The counter-argument is that it's
  dev/CI-only, isolated in its own package, and the alternative is hand-rolling a runner. Worth
  stating explicitly in the plan rather than letting it go unremarked.
- **promptfoo was acquired by OpenAI (announced 2026-03-09).** OpenAI stated it "will remain
  open source under the current license" (MIT), and eval configs are portable YAML, so lock-in
  risk is low. Two caveats: enterprise features may drift toward OpenAI Frontier over time, and
  since this project's reviewer runs Anthropic models via OpenRouter, a model-vendor-owned
  default judge is a mild neutrality question for `llm-rubric` grading. Mitigation is cheap —
  pin the grader provider to an OpenRouter model explicitly.
- **This would be the repo's first JS/TS test runner.** There is no vitest/jest/node:test, no
  eslint/prettier/biome anywhere, and `lefthook.yml` is Python-only. No conventions to conform
  to — but also no baseline to lean on.

### Alternatives considered

- **DeepEval** (Python, pytest-native, Apache 2.0). Tempting because Python is the project's
  primary language and `pyproject.toml:31-32` already configures pytest. Stronger agent-*trajectory*
  metrics than promptfoo. But the agent under test is TypeScript, so DeepEval would have to
  shell out to the CLI for every case — you'd get the language mismatch *and* the subprocess
  boundary. And CI runs `manage.py test`, not pytest, so it wouldn't even land in the existing
  Python test path without further work. **Rejected** for this agent; reasonable if a
  Python-side AI feature ever appears.
- **OpenAI Evals** — registry/benchmark-shaped, built for scoring models against fixed
  benchmarks rather than testing one app's prompt. Wrong shape. **Rejected.**
- **Braintrust / LangSmith** — SaaS, account + data egress for a hobby-scale project.
  **Rejected.**

## Code References

- `packages/code-reviewer/src/prompt.ts:5` — `SYSTEM_PROMPT` export; `:20-27` hard rules (the fixture list); `:52-82` output format; `:84-96` verdict-token spec
- `packages/code-reviewer/src/agent.ts:17` — `runReview(cfg, task, opts)`, the eval entry point
- `packages/code-reviewer/src/config.ts:9` — module-scope `dotenv` side effect; `:11-20` `ReviewerConfig`; `:23-31` `REVIEW_REPO_ROOT`; `:34-40` throwing key validation
- `packages/code-reviewer/src/tools.ts:24-31` — path sandbox; `:53-65` git allowlist; `:67` `buildTools`
- `packages/code-reviewer/src/cli.ts:80-97` — flags → natural-language task; `:120-131` stdout/stderr split
- `.github/actions/ai-code-review/action.yml:47-50` — `npm ci` inside the package dir; `:91` review invocation; `:98-113` the `grep`-based verdict parse
- `.github/workflows/ci.yml:39-55` — Node 20 + root `npm ci` + Playwright; the `test` check that `scripts/ship.sh:39` gates auto-merge on
- `packages/code-reviewer/tsconfig.json` — NodeNext, strict, no `outDir`, never emits

## Architecture Insights

- **Self-contained packages under `packages/`, no workspaces.** Each brings its own lockfile
  and is installed in place. Follow it; don't introduce workspaces as a side effect.
- **"Machine-readable sentinel line on stdout, grep it downstream"** is the established pattern
  for reading agent output (`action.yml:98-113`). It works, but it currently lives in bash —
  moving it into the package is the natural next step and this change is the occasion.
- **Advisory-not-gating** is a deliberate, recorded stance for the reviewer
  (`plan-brief.md:27-38`). An eval job should almost certainly inherit it initially: report,
  don't block. `scripts/ship.sh:39` waits on the check named `test`, so adding eval *steps* to
  that job would gate auto-merge on a paid, non-deterministic check. Use a separate job.
- **Gap worth noting in passing:** `packages/code-reviewer`'s only quality gate is
  `tsc --noEmit`, and **it is not wired into CI at all**. Cheap to fix alongside this change.

## Historical Context (from prior changes)

- `context/changes/ci-cd-code-review/plan-brief.md:27-38` — the decision table: advisory-only
  gating, verdict token over exit code, sticky comments, per-PR concurrency to bound spend,
  `claude-sonnet-4.5` + `maxSteps: 40` as the cost ceiling.
- `context/changes/ci-cd-code-review/research.md:88-91` — *why* the token exists: "A completed
  review — even 'Request changes' — exits `0`. So the label cannot be derived from the process
  exit code; it must be parsed from the review text."
- `context/changes/ci-cd-code-review/plan-brief.md:67,78-79` — **the #1 recorded risk**: "Model
  doesn't emit the token exactly/consistently… Phase 1 manual verification and the missing-token
  fallback mitigate this." Manual verification is the entire current mitigation.
- `context/changes/ci-cd-code-review/research.md:225-226` — **open question 6, never resolved**:
  "Keep the `claude-sonnet-4.5` default or pin a cheaper model for CI…?" This is precisely the
  question an eval suite answers empirically — a good early payoff to aim the harness at.
- `context/changes/ci-cd-code-review/requirements.md:40-42` — two criteria were deliberately
  parked as needing broader context: business alignment and architectural fit. **Evals should
  not grade these.**
- `context/foundation/test-plan.md:1` — "The cheapest test that gives a real signal for the risk
  wins." Directly supports the deterministic-assertions-first ladder above.
- `context/foundation/lessons.md` — one unrelated HTMX entry; no agent/prompt priors yet. An
  eval-derived lesson about verdict-token reliability would belong here.
- `context/archive/` is empty; no prior art beyond the above.

## Related Research

- `context/changes/ci-cd-code-review/research.md` — the CI integration research this builds on.

## Open Questions

1. **Does promptfoo import this package's `.ts` sources directly**, given there's no build step
   and the package is ESM/NodeNext? Spike this first; it decides in-process provider vs. `exec:`
   fallback.
2. **Tier-2 fixture repos: generated or committed?** A setup script keeps the repo clean;
   committed fixtures are more reproducible. Leaning generated-by-script.
3. **What is the pass bar?** `fail-on-threshold: 80` is the action's default idiom, but with
   ~8 fixtures one flaky case is 12.5%. Possibly: 100% on deterministic assertions, threshold
   only on the detection-recall tier.
4. **Which models to compare?** The obvious first experiment is `claude-sonnet-4.5` vs. a
   cheaper model, answering open question 6 above — but that multiplies Tier-2 cost by the
   number of models.
5. **Should `parseReview()` extraction be part of this change or a prerequisite change?**
   Recommendation: part of this one, as its first phase.
6. **Minor gotcha:** `.gitignore:28-33` ignores `.claude/`, `CLAUDE.md`, `AGENTS.md` — agent
   config assets placed in a new package may silently not be committed.

Sources for the tooling landscape: [OpenAI to acquire Promptfoo](https://openai.com/index/openai-to-acquire-promptfoo/) · [Promptfoo is joining OpenAI](https://www.promptfoo.dev/blog/promptfoo-joining-openai/) · [Promptfoo vs DeepEval 2026](https://qaskills.sh/blog/promptfoo-vs-deepeval-2026) · [Best Promptfoo alternatives 2026](https://www.braintrust.dev/articles/best-promptfoo-alternatives-2026) · [Top AI agent eval frameworks 2026](https://blog.agentailor.com/posts/top-ai-agent-eval-frameworks-2026)
