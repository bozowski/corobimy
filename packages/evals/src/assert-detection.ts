/**
 * promptfoo entry point for the detection assertion. See `assertions.ts`.
 *
 * Shared by both tiers. `providerResponse.metadata` is only populated in Tier 2,
 * where it carries the tool-call count; in Tier 1 it is absent and detection
 * scores exactly as it did before Phase 4.
 */
import { assertDetection, type RunMeta, type TestVars } from './assertions.js';

export default function (
  output: string,
  context: { vars: TestVars; providerResponse?: { metadata?: RunMeta } },
): ReturnType<typeof assertDetection> {
  return assertDetection(output, context.vars, context.providerResponse?.metadata);
}
