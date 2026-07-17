# @corobimy/code-reviewer

An autonomous **senior-engineer code-review agent** for the corobimy project, built on the
[OpenRouter Agent SDK](https://openrouter.ai/docs/agent-sdk/overview) (`@openrouter/agent`).

It runs its own harness: given a change set (a branch diff, a commit, or staged/working
changes), the agent uses read-only git and file tools to gather the diff and its
surrounding context, then produces a structured Markdown review — summary, verdict,
severity-ranked findings with `path:line` citations, and suggested fixes.

## Setup

```bash
cd packages/code-reviewer
npm install
cp .env.example .env      # then paste your OpenRouter API key
```

`.env` keys:

| Key | Required | Default | Purpose |
| --- | --- | --- | --- |
| `OPENROUTER_API_KEY` | yes | — | OpenRouter key (https://openrouter.ai/keys) |
| `REVIEWER_MODEL` | no | `anthropic/claude-sonnet-4.5` | Any OpenRouter model id |
| `REVIEW_REPO_ROOT` | no | repo root (../../) | Repo the agent reviews |
| `REVIEWER_MAX_STEPS` | no | `40` | Hard ceiling on agent steps |
| `REVIEWER_MAX_TOOL_OUTPUT` | no | `60000` | Per-tool output cap (chars) |

## Usage

```bash
npm run review                              # branch changes vs main
npm run review -- --base origin/main        # vs a specific ref
npm run review -- --commit <sha>            # a single commit
npm run review -- --staged                  # staged changes
npm run review -- --working                 # uncommitted working-tree changes
npm run review -- --out review.md           # also write to a file
npm run review -- --working "focus on the auth changes in accounts/"
npm run review -- --help
```

The review is printed to **stdout**; progress and diagnostics go to **stderr**, so you can
redirect just the review: `npm run review -- --commit <sha> > review.md`.

The review ends with a `### Grades` block scoring the change 1–10 on six criteria
(implementation correctness, idiomaticity, complexity, test/risk coverage, documentation,
security & safety) and, as its final line, a machine-readable verdict token —
`AI-CR-VERDICT: PASS` or `AI-CR-VERDICT: FAIL`. CI keys the pass/fail label off that last
line, so it must appear exactly once as the final line of output.

## How it works

- `src/config.ts` — loads `.env`, resolves the repo under review, validates the API key.
- `src/tools.ts` — the agent's read-only toolkit: `git` (allowlisted subcommands),
  `read_file`, `list_dir`, `grep`, `find_files`. All paths are sandboxed to the repo root.
- `src/prompt.ts` — the standing senior-engineer brief: corobimy's stack, domain, and
  hard rules (project-config boundary, secret handling, the browse-vs-save auth boundary,
  the four fixed category tags), plus the required output format.
- `src/agent.ts` — wires it together with `OpenRouter.callModel`, stops at
  `stepCountIs(maxSteps)`, and streams tool activity via `onTurnEnd`.
- `src/cli.ts` — turns flags into a natural-language review task and prints the result.

Every tool is read-only by design: the agent inspects the code, it never modifies it.
