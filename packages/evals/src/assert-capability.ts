/** promptfoo entry point for the Tier 2 capability classifier. See `assertions.ts`. */
import { assertToolUse, type RunMeta } from './assertions.js';

export default function (
  _output: string,
  context: { providerResponse?: { metadata?: RunMeta } },
): ReturnType<typeof assertToolUse> {
  return assertToolUse(context.providerResponse?.metadata);
}
