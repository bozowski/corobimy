/**
 * promptfoo entry point for the format assertion. Kept as a thin default export
 * because that is the shape promptfoo loads from a `file://` assertion; the
 * logic lives in `assertions.ts` so it stays unit-testable and shared.
 */
import { assertFormat } from './assertions.js';

export default function (output: string): ReturnType<typeof assertFormat> {
  return assertFormat(output);
}
