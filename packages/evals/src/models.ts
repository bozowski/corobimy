/**
 * Candidate discovery against the live OpenRouter roster.
 *
 * The free roster churns — models appear, get rate-limited into uselessness, and
 * vanish — so hardcoding ids would rot. But discovering candidates at run time
 * would make every eval run a different experiment. The compromise: discovery is
 * an explicit command (`npm run models:refresh`) that writes a committed
 * snapshot, and eval runs read only the snapshot. Refreshing is then a reviewable
 * diff showing exactly which models entered or left the comparison.
 *
 * The `tools` filter matters more than it looks: the agent in Tier 2 is entirely
 * dependent on tool calling, and a model without it produces a review-shaped
 * hallucination with zero tool calls rather than an honest failure.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openRouterKey, PACKAGE_ROOT } from './env.js';

/** The paid model the free candidates are measured against. */
export const BASELINE_MODEL = 'anthropic/claude-sonnet-4.5';

export const SNAPSHOT_PATH = resolve(PACKAGE_ROOT, 'src', 'candidates.json');

export interface Candidate {
  id: string;
  name: string;
  contextLength: number | null;
}

export interface Snapshot {
  refreshedAt: string;
  /** How many free tool-capable models existed at refresh time. */
  rosterSize: number;
  candidates: Candidate[];
}

interface OpenRouterModel {
  id: string;
  name?: string;
  context_length?: number | null;
  pricing?: { prompt?: string; completion?: string };
  supported_parameters?: string[];
}

function isFree(model: OpenRouterModel): boolean {
  const prompt = Number(model.pricing?.prompt ?? 'NaN');
  const completion = Number(model.pricing?.completion ?? 'NaN');
  return prompt === 0 && completion === 0;
}

function supportsTools(model: OpenRouterModel): boolean {
  return (model.supported_parameters ?? []).includes('tools');
}

/** Every zero-cost, tool-capable `:free` model currently on offer. */
export async function fetchFreeToolModels(): Promise<Candidate[]> {
  const response = await fetch('https://openrouter.ai/api/v1/models', {
    headers: { Authorization: `Bearer ${openRouterKey()}` },
  });
  if (!response.ok) {
    throw new Error(`OpenRouter models endpoint returned ${response.status} ${response.statusText}`);
  }

  const body = (await response.json()) as { data?: OpenRouterModel[] };
  const models = body.data ?? [];

  return models
    .filter((m) => m.id.endsWith(':free') && isFree(m) && supportsTools(m))
    .map((m) => ({
      id: m.id,
      name: m.name ?? m.id,
      contextLength: m.context_length ?? null,
    }))
    .sort((a, b) => (b.contextLength ?? 0) - (a.contextLength ?? 0) || a.id.localeCompare(b.id));
}

export function readSnapshot(): Snapshot {
  try {
    return JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf8')) as Snapshot;
  } catch {
    throw new Error(
      `no candidate snapshot at ${SNAPSHOT_PATH} — run \`npm run models:refresh\` first`,
    );
  }
}

export function writeSnapshot(snapshot: Snapshot): void {
  writeFileSync(SNAPSHOT_PATH, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
}

/** Provider ids for a promptfoo run: the snapshot's candidates, then the baseline. */
export function providerIds(snapshot: Snapshot): string[] {
  return [...snapshot.candidates.map((c) => `openrouter:${c.id}`), `openrouter:${BASELINE_MODEL}`];
}
