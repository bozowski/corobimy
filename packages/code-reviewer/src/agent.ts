import { OpenRouter, stepCountIs } from '@openrouter/agent';
import type { ReviewerConfig } from './config.js';
import { SYSTEM_PROMPT } from './prompt.js';
import { buildTools } from './tools.js';

export interface ReviewResult {
  text: string;
  model: string;
  usage?: unknown;
}

/**
 * Run one code review. `task` is the human instruction describing WHAT to review
 * (e.g. "Review the changes on this branch vs main"). The agent decides HOW,
 * using its git/file tools to gather the diff and surrounding context.
 */
export async function runReview(
  cfg: ReviewerConfig,
  task: string,
  opts: { onProgress?: (line: string) => void } = {},
): Promise<ReviewResult> {
  const client = new OpenRouter({ apiKey: cfg.apiKey });
  const tools = buildTools(cfg);
  const log = opts.onProgress ?? (() => {});

  const result = client.callModel({
    model: cfg.model,
    instructions: SYSTEM_PROMPT,
    input: task,
    tools,
    stopWhen: stepCountIs(cfg.maxSteps),
    // Surface tool activity so the run is observable, not a black box.
    onTurnStart: (ctx) => {
      log(`  · turn ${ctx.numberOfTurns} started`);
    },
    onTurnEnd: (_ctx, response) => {
      for (const item of response.output ?? []) {
        // OpenResponses tool calls show up as function_call items.
        const anyItem = item as { type?: string; name?: string };
        if (anyItem.type === 'function_call' && anyItem.name) {
          log(`  → tool: ${anyItem.name}`);
        }
      }
    },
  });

  const text = await result.getText();

  let usage: unknown;
  try {
    usage = (await result.getResponse()).usage;
  } catch {
    /* usage is best-effort */
  }

  return { text, model: cfg.model, usage };
}
