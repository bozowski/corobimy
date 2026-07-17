## Overall concept

- GitHub Actions workflow run for every new pull request to master
- composite action for the review itself so taht main workflow is easy to reason about

## Input parameters

- pull request title
- pull request description (?? cost tradeoff)
- git diff

## Code Review Criteria

Each criterion is scored **1–10** (1 = worst end of the spectrum, 10 = best).

1) **implementation correctness** — does the code actually do what it intends, handling edge cases and error paths without regressions.
   - 1: logic is broken, wrong results, ignores errors and edge cases.
   - 10: provably correct for the stated intent, edge cases and failures handled deliberately.

2) **idiomaticity** — does the code follow the language, framework, and project conventions a native reviewer would expect.
   - 1: fights the language/framework, ignores established project patterns.
   - 10: reads like it was written by the codebase's most fluent contributor.

3) **complexity** — is the solution as simple as the problem allows, without needless abstraction or tangled control flow.
   - 1: over-engineered or convoluted, hard to follow and maintain.
   - 10: minimal, clear, and no simpler solution would still be correct.

4) **test / risk coverage** — are the risky and important paths covered by tests proportional to how much they could break.
   - 1: no meaningful tests where the risk is highest.
   - 10: high-risk paths are well tested, coverage is targeted rather than cosmetic.

5) **documentation** — are non-obvious decisions, contracts, and public surfaces explained enough for the next reader.
   - 1: undocumented, intent and contracts must be reverse-engineered.
   - 10: the "why" is clear where it matters, without noise or redundant comments.

6) **security and safety** — does the change avoid introducing vulnerabilities, unsafe data handling, or dangerous side effects.
   - 1: introduces clear security or safety risks (injection, secret leaks, unsafe defaults).
   - 10: inputs are validated, secrets and side effects handled safely, no new attack surface.

## Parked for later
- business alingment (requires broader context)
- architecutral fit (requires broader context)


## Expected side-effects

-PR comment with summary
-labels: `ai-cr:failed` (red) OR `ai-cr:passed` (green)

## Exptected behavior
- on-demand retry when label `ai-cr:review` is added

