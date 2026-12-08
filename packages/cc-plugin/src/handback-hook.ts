/**
 * Hand-back questions on a Stop — `mimir-cc handback`.
 *
 * A command hook in hooks.json, not part of the hooks module: the module's
 * `turn.complete` can add text beneath an answer but cannot keep the turn
 * going, and only a turn that goes on can answer the questions.
 *
 * Exit code is always 0: a failure here must let the turn end.
 */

import { attempt } from "@mimir/plugin-core/result";
import { stopOutput } from "@mimir/plugin-core/rules";
import { readPayload } from "./hook-payload";
import { createLogger } from "./logger";

const log = createLogger("handback-hook");

export const runHandbackHook = async () => {
  if (process.env.MIMIR_ACTIVE !== "1") return 0;
  const [err, output] = await attempt(async () =>
    // Serialisation boundary: the hook payload arrives as untyped JSON.
    stopOutput(
      JSON.parse(await readPayload()) as Parameters<typeof stopOutput>[0],
    ),
  );
  if (err) log.error("hand-back questions failed", { error: err.message });
  else if (output) process.stdout.write(JSON.stringify(output));
  return 0;
};
