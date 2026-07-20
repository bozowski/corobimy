/** promptfoo entry point for the self-consistency assertion. See `assertions.ts`. */
import { assertSelfConsistency } from './assertions.js';

export default function (output: string): ReturnType<typeof assertSelfConsistency> {
  return assertSelfConsistency(output);
}
