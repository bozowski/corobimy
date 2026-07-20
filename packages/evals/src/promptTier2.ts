/**
 * Tier 2's prompt is just the task. No diff, deliberately.
 *
 * Tier 1 hands the model the change; Tier 2 makes it go and find it. That gap
 * is the whole point of the tier — the text below is what the CLI sends for a
 * branch review (`packages/code-reviewer/src/cli.ts`), so a model is measured on
 * the instruction the production reviewer actually gives, not an eval-shaped
 * paraphrase of it.
 *
 * The system prompt is not composed here: `runReview()` applies `SYSTEM_PROMPT`
 * itself (`agent.ts:28`). Adding it here would send it twice.
 */
interface PromptContext {
  vars: { fixtureId: string };
}

export function reviewTask(_context: PromptContext): string {
  return [
    'Review the changes on this branch compared to main.',
    '',
    'Use your tools to gather the diff and any surrounding context you need.',
  ].join('\n');
}

export default reviewTask;
