/**
 * OpenCode `event` handler — the plugin's reactions to file edits and
 * session lifecycle. Extracted from index.ts to keep the entry under
 * the length budget; every branch here is fire-and-forget by design so
 * the model never waits on a reindex, a sync, or a distillation.
 */

import { reconcileFromSharedConfig } from "@mimir/plugin-core/keys/cli";
import { handbackQuestions } from "@mimir/plugin-core/rules";
import { syncFromSharedConfig } from "@mimir/plugin-core/sync/cli";
import { errMessage } from "@mimir/plugin-core/util";
import type { MimirConfig } from "./config";
import { runFullReindex, runReindexWorker } from "./reindex";
import {
  _extractionWatermarks,
  _summaryWatermarks,
  persistSessionTranscript,
  type TranscriptClient,
  type TranscriptLogger,
} from "./transcript-persistence";
import type { SessionRoles } from "./worker-hooks";

type SessionEvent = {
  readonly type: string;
  readonly data: unknown;
  readonly location?: { readonly directory: string };
};

type IdleClient = {
  readonly session: {
    readonly hook: (
      name: "experimental.idle",
      handler: (event: { readonly sessionID: string }) => Promise<void>,
    ) => Promise<unknown>;
    readonly synthetic: (input: {
      readonly sessionID: string;
      readonly text: string;
    }) => Promise<unknown>;
  };
};

/**
 * Puts the hand-back questions to a session that is about to go idle. Input
 * admitted from the idle hook runs in the same execution, so the model
 * answers before the session rests. A failure is logged: thrown, it would
 * fail the execution, or the plugin's start-up.
 */
export const askAtHandback = (
  client: IdleClient,
  log: TranscriptLogger,
  projectPath: string,
  sessionRoles: SessionRoles,
  report = handbackQuestions,
) => {
  // The idle that follows the answers is let through: answering edits the
  // tree, which would be asked about again without end.
  const answering = new Set<string>();
  const ask = async (sessionID: string) => {
    const answered = answering.delete(sessionID);
    if (!answered && (await sessionRoles.isChild(sessionID))) return;
    const text = await report({
      projectPath,
      sessionId: sessionID,
      answered,
    });
    if (!text) return;
    answering.add(sessionID);
    await client.session.synthetic({ sessionID, text }).catch((err) => {
      answering.delete(sessionID);
      throw err;
    });
  };
  const failed = (err: unknown) =>
    log.error("hand-back questions failed", { error: errMessage(err) });
  return client.session
    .hook("experimental.idle", ({ sessionID }) => ask(sessionID).catch(failed))
    .catch(failed);
};

type EventClient = {
  readonly event: {
    readonly subscribe: (args: {
      readonly signal: AbortSignal;
    }) => AsyncIterable<SessionEvent>;
  };
};

/** Feeds every event to `handler` until the returned controller aborts. */
export const subscribeEvents = (
  client: EventClient,
  handler: (event: SessionEvent) => Promise<void>,
  log: TranscriptLogger,
) => {
  const controller = new AbortController();
  void (async () => {
    for await (const event of client.event.subscribe({
      signal: controller.signal,
    })) {
      await handler(event);
    }
  })().catch((err) => {
    if (!controller.signal.aborted)
      log.error("event subscription failed", { error: errMessage(err) });
  });
  return controller;
};

const operations = {
  runReindexWorker,
  runFullReindex,
  reconcileFromSharedConfig,
  syncFromSharedConfig,
  persistSessionTranscript,
};

export const createEventHandler = (
  deps: {
    readonly config: MimirConfig;
    readonly log: TranscriptLogger;
    readonly directory: string;
    readonly projectPath?: string;
    readonly client: TranscriptClient;
    readonly sessionRoles: SessionRoles;
  },
  ops: typeof operations = operations,
) => {
  const { config, log, directory, client, sessionRoles } = deps;
  const projectPath = deps.projectPath ?? directory;

  const handler = async (event: SessionEvent) => {
    if (event.location?.directory !== directory) return;
    const data = event.data;
    if (typeof data !== "object" || data === null) return;
    // ─── Cartographer reindex on file edit ───
    //
    // OpenCode emits `filesystem.changed` when a file changes in the
    // filesystem. Spawn a one-shot cartographer reindex for that file,
    // detached so the model isn't waiting on a Rust subprocess.
    if (
      event.type === "filesystem.changed" &&
      "file" in data &&
      typeof data.file === "string"
    ) {
      const filePath = data.file;
      void ops
        .runReindexWorker(log, config, projectPath, filePath)
        .catch((err) =>
          log.error("reindex worker crashed", { error: errMessage(err) }),
        );
      return;
    }

    if (!("sessionID" in data) || typeof data.sessionID !== "string") return;
    const sessionID = data.sessionID;
    if (
      event.type === "session.agent.selected" ||
      event.type === "session.deleted"
    ) {
      sessionRoles.invalidate(sessionID);
      if (event.type === "session.deleted") {
        _extractionWatermarks.delete(sessionID);
        _summaryWatermarks.delete(sessionID);
      }
      return;
    }

    if (event.type === "session.created") {
      sessionRoles.invalidate(sessionID);
      if (await sessionRoles.isChild(sessionID)) return;
      // Full project reindex: walk every git-tracked source file, parse
      // each, sync as a single replace-mode payload. runFullReindex
      // self-guards when no cartographer binary is configured.
      void ops
        .runFullReindex(log, config, projectPath)
        .catch((err) =>
          log.error("full reindex crashed", { error: errMessage(err) }),
        );
      // Silent key reconcile (MIM-87) then blind sync (MIM-88): fulfil
      // pending wraps, pull/push org memories. Never blocks the session,
      // never mints secrets; sync skips the embedder at boot.
      void ops
        .reconcileFromSharedConfig()
        .then((result) => log.info("key reconcile", { ...result }))
        .then(() => ops.syncFromSharedConfig())
        .then((result) => log.info("org sync", { ...result }))
        .catch((err) =>
          log.error("boot reconcile crashed", { error: errMessage(err) }),
        );
      return;
    }

    if (event.type === "session.idle") {
      // Workers persist nothing: a child session's turns are the
      // coordinator's to summarise, not memory in their own right.
      if (await sessionRoles.isChild(sessionID)) return;
      // Distill the session's new turns into the local replica (MIM-86),
      // then push them through the blind sync relay (MIM-88). The
      // per-session watermark makes repeat idles cheap; storeTyped
      // dedupes; sync skips the embedder.
      void ops
        .persistSessionTranscript(sessionID, projectPath, config, log, client)
        .then(() => ops.syncFromSharedConfig())
        .then((result) => log.info("post-distill sync", { ...result }))
        .catch((err) =>
          log.error("transcript persist crashed", { error: errMessage(err) }),
        );
    }
  };
  return handler;
};
