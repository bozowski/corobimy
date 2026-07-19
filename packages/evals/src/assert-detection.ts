/** promptfoo entry point for the detection assertion. See `assertions.ts`. */
import { assertDetection, type TestVars } from './assertions.js';

export default function (
  output: string,
  context: { vars: TestVars },
): ReturnType<typeof assertDetection> {
  return assertDetection(output, context.vars);
}
