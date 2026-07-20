# Tier 2 findings: can a free OpenRouter model run the code-review agent?

**Measured 2026-07-20. Answer: no — and not for the reason we expected.**

`results/*.json` is gitignored, so the evidence below would otherwise disappear with the
next `npm run fixtures`. This note is the durable record.

## The question

`packages/code-reviewer` runs on `anthropic/claude-sonnet-4.5` in CI. This suite was built
to find out whether a zero-cost OpenRouter model could take that job — closing the question
left open at `context/changes/ci-cd-code-review/research.md:225-226`.

## The answer

Free endpoints cannot serve this agent's tool chain. The limit is **serving
infrastructure, not model reasoning**, and no amount of prompt work moves it.

One review is a chain of up to 40 requests. Nvidia's free workers cap a chain at 32:

```
ResourceExhausted: Worker local total request limit reached (32/32)
```

The agent is cut off mid-loop and never emits its review. One case reached `(57/32)`
before failing, so the cap is not even applied consistently.

## The evidence

Three candidates from `src/candidates.json`, seven fixtures, `maxSteps: 40`, serialized.
**13 of 21 runs were provider errors rather than measurements.**

| Model | Outcome |
| --- | --- |
| `google/gemma-4-26b-a4b-it:free` | 7/7 hard provider errors — zero usable data |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | 1 clean pass, 6 upstream `ResourceExhausted` |
| `nvidia/nemotron-3-super-120b-a12b:free` | no provider errors, but 4/7 with zero tool calls |

Exactly one assertion passed across all 21 runs: nemotron-ultra on `hardcoded-secret`, in
4 tool calls.

**No ranking is derivable from this**, and none should be published. Recall and
format-compliance rates over data this degraded would describe upstream caps while looking
like statements about model quality — and would imply the least-bad candidate was usable.

## Two caveats on the harness

- The provider's rate-limit abort triggers on HTTP 429 only. These arrived as
  `server_error` / `ResourceExhausted` and passed through. Recording them is right for a
  comparison run, but the guard is narrower than "stops when the provider pushes back."
- `nemotron-super`'s four zero-tool-call runs are classified `HARNESS_INCAPABLE`, which is
  the correct label for what was observed. Whether that is the model failing to call tools
  or a quieter form of the same upstream truncation, this run cannot distinguish.

## What is still valid

The harness itself. The paid baseline drove the loop cleanly — 116 tool calls across 7
cases, well-formed reviews with valid verdict tokens on every case that finished inside its
step budget. So this suite can evaluate **any future model**, and the obvious next question
is a cheaper *paid* model rather than a free one.

One measurement note for whoever runs it next: the plan originally specified
`maxSteps: 20` to halve spend. That is too low. At 20, four of seven baseline cases spent
every step and returned truncated or empty output — the agent emits its review last, so
exhausting the budget removes exactly the text being graded, and the failures score as
format failures. The default is now 40, matching CI. Do not lower it to save quota; a
cheaper run that measures the wrong thing is not cheaper.
