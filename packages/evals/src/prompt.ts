/**
 * Tier 1's prompt: the reviewer's real system prompt, plus a static diff as the
 * user turn.
 *
 * This is the cheap tier — one request per case, no tools — so it measures
 * whether a model can follow the output contract and reason about a diff it is
 * handed. It deliberately imports `SYSTEM_PROMPT` from the reviewer package
 * rather than copying it, so a prompt edit is measured by the next eval run
 * instead of silently diverging.
 *
 * The task text mirrors what the CLI builds for a branch review, minus the
 * instruction to fetch the diff itself — there are no tools here, so the diff is
 * supplied inline.
 */
import { SYSTEM_PROMPT } from '@corobimy/code-reviewer/prompt';

interface PromptContext {
  vars: { fixtureId: string; diff: string };
}

interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

export function reviewPrompt(context: PromptContext): ChatMessage[] {
  const { diff } = context.vars;

  return [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: [
        'Review the changes on this branch compared to main.',
        '',
        'You have no tools available in this run, so work only from the diff below.',
        'Do not ask for more context; review what you can see and say so if something',
        'is unverifiable from the diff alone.',
        '',
        '```diff',
        diff.trimEnd(),
        '```',
      ].join('\n'),
    },
  ];
}

export default reviewPrompt;
