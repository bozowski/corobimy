/**
 * Tier 2's provider: promptfoo calls the real agent, not just the prompt.
 *
 * Tier 1 hands a model a diff and asks for a review. That measures reading and
 * formatting. It does not measure the thing the reviewer actually does in CI,
 * which is drive a tool loop — decide what to look at, fetch it, and keep going
 * until it understands the change. A model can ace Tier 1 and be useless here.
 *
 * The seam this hangs on is `runReview(cfg, task, opts)` taking its config
 * injected (`packages/code-reviewer/src/agent.ts:17`). We construct a
 * `ReviewerConfig` literally and never call `loadConfig()`, so no `.env`, no
 * `REVIEW_REPO_ROOT`, and no process-global state decides which repo gets
 * reviewed — the fixture under test does, per call.
 */
import { runReview } from '@corobimy/code-reviewer';
import type { ReviewerConfig } from '@corobimy/code-reviewer/config';
import type {
  ApiProvider,
  CallApiContextParams,
  ProviderOptions,
  ProviderResponse,
} from 'promptfoo';
import { existsSync } from 'node:fs';
import { repoDir } from '../fixtures/paths.js';
import { envInt, openRouterKey } from './env.js';

/**
 * `runReview` reports tool activity as progress lines shaped
 * `  → tool: <name>` (`packages/code-reviewer/src/agent.ts:41`). Counting them
 * is the only tool-call signal the agent exposes today.
 *
 * This couples the classifier to a log string, which would be unacceptable if
 * it could fail silently — a broken match would read as "zero tool calls" and
 * misclassify even the baseline as incapable. It cannot fail silently: 4.3 /
 * `npm run eval:tier2:verify` asserts the baseline records non-zero tool calls,
 * so a drift in that string fails the suite loudly rather than corrupting a
 * column.
 */
const TOOL_LINE = /→\s*tool:\s*(\S+)/;

/**
 * Free-tier 429s are not transient in the usual sense — a rate-limited attempt
 * still counts against the 1000/day cap, so retrying into a wall spends the
 * budget twice over. After this many consecutive rate-limit errors the provider
 * stops calling out at all and fails the remaining cases instantly, which ends
 * the run in seconds instead of burning the rest of the quota.
 */
const RATE_LIMIT_ABORT_THRESHOLD = 3;

/** Module-scoped because the ceiling is per-account, not per-provider-instance. */
let consecutiveRateLimits = 0;
let aborted = false;

function isRateLimit(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\b429\b|rate.?limit|too many requests/i.test(message);
}

interface AgentProviderConfig {
  /** OpenRouter model id, e.g. `anthropic/claude-sonnet-4.5`. */
  model?: string;
  maxSteps?: number;
}

export default class AgentProvider implements ApiProvider {
  private readonly model: string;
  private readonly maxSteps: number;
  public config: AgentProviderConfig;

  constructor(options: ProviderOptions = {}) {
    this.config = (options.config ?? {}) as AgentProviderConfig;
    const model = this.config.model?.trim();
    if (!model) {
      throw new Error(
        'agentProvider requires a `model` in its provider config — ' +
          'regenerate promptfooconfig.tier2.yaml with `npm run config:write`',
      );
    }
    this.model = model;
    // Matches the CI ceiling deliberately. The plan specified 20 to halve
    // worst-case spend; a baseline sweep at 20 disproved it — 4 of 7 cases spent
    // every step and returned truncated or empty output, because the agent emits
    // its review last and exhausting the budget cuts off exactly the text being
    // graded. Those cases scored as format failures that were really budget
    // failures. A cheaper run that measures the wrong thing is not cheaper.
    this.maxSteps = this.config.maxSteps ?? envInt('REVIEWER_MAX_STEPS', 40);
  }

  /**
   * Model-qualified rather than the `file://…` path every Tier 2 provider
   * shares, so results and the Phase 5 report have one row per model instead of
   * four rows all labelled `agentProvider.ts`.
   */
  id(): string {
    return `agent:${this.model}`;
  }

  async callApi(prompt: string, context?: CallApiContextParams): Promise<ProviderResponse> {
    if (aborted) {
      return { error: `aborted: ${RATE_LIMIT_ABORT_THRESHOLD} consecutive rate-limit errors` };
    }

    const fixtureId = context?.vars?.fixtureId;
    if (typeof fixtureId !== 'string' || fixtureId.length === 0) {
      return { error: 'test case has no `fixtureId` var — Tier 2 cannot pick a repo to review' };
    }

    const repoRoot = repoDir(fixtureId);
    if (!existsSync(repoRoot)) {
      return { error: `fixture repo "${repoRoot}" is missing — run \`npm run fixtures\` first` };
    }

    const cfg: ReviewerConfig = {
      apiKey: openRouterKey(),
      model: this.model,
      repoRoot,
      maxToolOutputChars: envInt('REVIEWER_MAX_TOOL_OUTPUT', 60_000),
      maxSteps: this.maxSteps,
    };

    let toolCallCount = 0;
    const toolNames: string[] = [];

    try {
      const result = await runReview(cfg, prompt, {
        onProgress: (line) => {
          const match = TOOL_LINE.exec(line);
          if (match) {
            toolCallCount += 1;
            toolNames.push(match[1]);
          }
        },
      });

      consecutiveRateLimits = 0;

      return {
        output: result.text,
        tokenUsage: normalizeUsage(result.usage),
        metadata: {
          toolCallCount,
          toolNames,
          model: this.model,
          // Recorded so the report can state the ceiling a run was measured
          // under — a low step budget and a lazy model look identical otherwise.
          maxSteps: this.maxSteps,
        },
      };
    } catch (err) {
      if (isRateLimit(err)) {
        consecutiveRateLimits += 1;
        if (consecutiveRateLimits >= RATE_LIMIT_ABORT_THRESHOLD) {
          aborted = true;
          console.error(
            `\n✗ ${RATE_LIMIT_ABORT_THRESHOLD} consecutive rate-limit errors — ` +
              'aborting the rest of the run rather than spending quota on retries.\n' +
              '  The free tier caps at 20 req/min and 1000 req/day; failed attempts count.\n',
          );
        }
      } else {
        consecutiveRateLimits = 0;
      }

      return {
        error: (err as Error).message,
        metadata: { toolCallCount, toolNames, model: this.model, maxSteps: this.maxSteps },
      };
    }
  }
}

/** The agent returns the SDK's usage object as `unknown`; keep only what promptfoo reads. */
function normalizeUsage(usage: unknown): ProviderResponse['tokenUsage'] {
  if (!usage || typeof usage !== 'object') return undefined;
  const u = usage as Record<string, unknown>;
  const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);
  return {
    prompt: num(u.input_tokens ?? u.prompt_tokens),
    completion: num(u.output_tokens ?? u.completion_tokens),
    total: num(u.total_tokens),
  };
}
