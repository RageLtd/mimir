/**
 * Stop hook — the hand-back questions. Exit code is always 0: a failure
 * here must let the turn end.
 */

import { attempt } from "@mimir/plugin-core/result";
import { stopOutput } from "@mimir/plugin-core/rules";
import { readHookInput } from "./hook-input";
import { createLogger } from "./logger";

const log = createLogger("handback-hook");

export const runHandbackHook = async () => {
  if (process.env.MIMIR_ACTIVE !== "1") return 0;
  const [err, output] = await attempt(async () =>
    stopOutput(await readHookInput<Parameters<typeof stopOutput>[0]>()),
  );
  if (err) log.error("hand-back questions failed", { error: err.message });
  else if (output) process.stdout.write(JSON.stringify(output));
  return 0;
};
