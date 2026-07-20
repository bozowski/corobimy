# @corobimy/evals

A [promptfoo](https://promptfoo.dev) suite measuring whether the `@corobimy/code-reviewer`
agent actually does its job — and whether a cheaper model could do it instead.

Seven fixture repositories, each carrying one planted defect with declared ground truth,
plus one deliberately clean control. Every assertion is deterministic and built on the same
`parseReview()` the CI action uses to label pull requests. **No LLM judges**: a free judge
grading a free model compounds noise, and a paid judge defeats the point of asking whether
the free tier is good enough.

> **Already answered:** free OpenRouter models cannot run this agent. The blocker is
> upstream request-chain caps, not model quality. See [FINDINGS.md](./FINDINGS.md) before
> re-running Tier 2 against free candidates.

## Setup

No workspaces in this repo — each package installs in place.

```bash
cd packages/code-reviewer && npm ci && npm run build   # evals import dist/, not src/
cd ../evals && npm ci
npm run fixtures                                        # materialize the seven repos
npm run fixtures:verify                                 # ground truth matches the diffs
```

The API key is read from `packages/evals/.env`, falling back to
`packages/code-reviewer/.env`. Don't copy the key into a second file — two places to rotate
is two chances to commit it.

## The two tiers

| | Tier 1 | Tier 2 |
| --- | --- | --- |
| What runs | `SYSTEM_PROMPT` + a static diff | the real agent, driving its tool loop |
| Tools | none | full read-only toolkit against a fixture repo |
| Cost per case | 1 request | up to `maxSteps` (default 40) |
| Answers | can it read a diff and follow the contract? | can it *review*? |

```bash
npm run eval:tier1                                # all providers in the snapshot
npm run eval:tier1 -- --filter-providers anthropic # baseline only, 7 requests

npm run eval:tier2 -- --dry-run                   # budget projection, spends nothing
npm run eval:tier2 -- --filter-providers anthropic
npm run eval:tier2:verify                         # sanity-check a completed run
```

Tier 1 is cheap enough to run freely. **Tier 2 is not** — always `--dry-run` first.

## Quota

The free tier allows 20 requests/minute and 1000/day, and *failed attempts count*. Tier 2's
worst case is `fixtures × models × maxSteps`, which at 7 × 4 × 40 is 1120 — over the daily
floor. The runner projects this before the first request and refuses to start if it exceeds
`EVAL_DAILY_BUDGET`, rather than discovering the ceiling halfway through with the quota
spent and no complete result set.

| Variable | Default | Purpose |
| --- | --- | --- |
| `REVIEWER_MAX_STEPS` | `40` | agent step ceiling; **do not lower to save quota** (see below) |
| `EVAL_DAILY_BUDGET` | `1000` | worst-case request cap; the guard refuses to exceed it |
| `EVAL_CANDIDATE_COUNT` | `3` | free candidates taken from the roster |
| `EVAL_CONCURRENCY` | `2` | Tier 1 only; Tier 2 is always serialized |

`maxSteps: 40` matches CI deliberately. An earlier run at 20 left four of seven baseline
cases truncated: the agent emits its review last, so exhausting the step budget removes
exactly the text being graded, and those cases scored as *format* failures when they were
really *budget* failures. `npm run eval:tier2:verify` now flags step-budget exhaustion for
this reason — treat any such warning as invalidating that model's scores.

## Reading the results

Three metrics are scored separately because they answer different questions:

- **format** — did it honour the output contract at all? A model failing here cannot be
  wired to CI whatever the quality of its prose.
- **self-consistency** — does its own verdict token agree with its own findings? A `PASS`
  above a `High` finding is not a wrong opinion, it is an incoherent one, and it is the
  specific failure that would make an automated gate dangerous. Needs no ground truth.
- **detection** — did it find the planted defect, or correctly find nothing on the control?

### `HARNESS_INCAPABLE`

A Tier 2 run that completes with **zero tool calls** is marked `HARNESS_INCAPABLE` and
excluded from detection recall rather than counted as a miss. A model that never read the
diff did not fail at reviewing — it failed at participating, and the two demand different
conclusions. OpenRouter advertising `tools` in `supported_parameters` is a claim, not a
guarantee; this is what measures it.

## Adding a fixture

1. Write `fixtures/cases/<id>.ts` exporting a `FixtureCase` — a base file tree, the change
   under review, and the ground truth a competent reviewer must produce.
2. Add it to the array in `fixtures/manifest.ts`.
3. `npm run fixtures && npm run fixtures:verify`.

No YAML to touch — both tiers generate their tests from the manifest. `fixtures/verify.ts`
will reject a case whose `mustCitePath` never appears in its own diff, which is the failure
mode that would otherwise score every model as wrong and look like a model problem.

## Refreshing the candidate roster

```bash
npm run models:refresh   # re-resolve free tool-capable models, rewrite both tier configs
npm run config:write     # regenerate configs from the committed snapshot, no network
```

Discovery is an explicit command, never a side effect of running evals — otherwise every
run would silently test a different set of models. The snapshot is committed so a refresh
shows up as a reviewable diff naming exactly which models entered or left the comparison.

## CI

`.github/workflows/eval-code-reviewer.yml` runs **Tier 1, baseline only** on PRs touching
`packages/code-reviewer/src/prompt.ts` or `packages/evals/**`, and posts a sticky summary
comment. It is advisory and its job is named `eval`, not `test` — `scripts/ship.sh` gates
auto-merge on the `test` check, so naming it `test` would make a spend-dependent eval a
merge blocker. Tier 2 is never run unattended.
