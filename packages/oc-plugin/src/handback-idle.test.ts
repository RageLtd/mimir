import { expect, test } from "bun:test";
import { askAtHandback } from "./session-events";
import { createSessionRoles, type SessionInfo } from "./worker-hooks";

const REPORT = "The working tree has changes.";

const sessions: Record<string, SessionInfo> = {
  main: {},
  worker: { parentID: "main", agent: "mimir-impl" },
};

/** An OpenCode client that records what it is asked to admit. */
const host = async ({
  report = async () => REPORT as string | null,
  synthetic = async () => {},
  hook,
}: {
  report?: () => Promise<string | null>;
  synthetic?: () => Promise<void>;
  hook?: () => Promise<unknown>;
} = {}) => {
  const admitted: { sessionID: string; text: string }[] = [];
  const answered: (boolean | undefined)[] = [];
  const errors: string[] = [];
  let idle = async (_event: { sessionID: string }) => {};
  await askAtHandback(
    {
      session: {
        hook:
          hook ??
          (async (_name, handler) => {
            idle = handler;
          }),
        synthetic: async (input) => {
          admitted.push(input);
          await synthetic();
        },
      },
    },
    {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: (message) => {
        errors.push(message);
      },
    },
    "/repo",
    createSessionRoles(async (id) => sessions[id] ?? null),
    async (input) => {
      answered.push(input.answered);
      return input.answered ? null : report();
    },
  );
  return {
    admitted,
    answered,
    errors,
    idle: (sessionID: string) => idle({ sessionID }),
  };
};

test("a session going idle is given the report as input", async () => {
  const { admitted, idle } = await host();

  await idle("main");

  expect(admitted).toEqual([{ sessionID: "main", text: REPORT }]);
});

test("the idle that follows the answers is let through, and the next turn is asked again", async () => {
  const { admitted, idle } = await host();

  await idle("main");
  await idle("main");
  expect(admitted).toHaveLength(1);

  await idle("main");
  expect(admitted).toHaveLength(2);
});

test("the idle that follows the answers has the tree recorded as answered for", async () => {
  const { answered, idle } = await host();

  await idle("main");
  await idle("main");

  expect(answered).toEqual([false, true]);
});

test("after input the host refused, the next idle is asked", async () => {
  let refuse = true;
  const { admitted, idle } = await host({
    synthetic: async () => {
      if (refuse) throw new Error("session closed");
    },
  });

  await idle("main");
  refuse = false;
  await idle("main");

  expect(admitted).toHaveLength(2);
});

test("a session with nothing to report is given no input", async () => {
  const { admitted, idle } = await host({ report: async () => null });

  await idle("main");

  expect(admitted).toEqual([]);
});

test("a worker's session is not asked", async () => {
  const { admitted, idle } = await host();

  await idle("worker");

  expect(admitted).toEqual([]);
});

test("a report that fails is logged and the session goes idle", async () => {
  const { errors, idle } = await host({
    report: async () => {
      throw new Error("git status failed");
    },
  });

  await idle("main");

  expect(errors).toEqual(["hand-back questions failed"]);
});

test("input the host refuses is logged and the session goes idle", async () => {
  const { errors, idle } = await host({
    synthetic: async () => {
      throw new Error("session closed");
    },
  });

  await idle("main");

  expect(errors).toEqual(["hand-back questions failed"]);
});

test("a host with no idle hook is logged and the plugin still starts", async () => {
  const { errors } = await host({
    hook: async () => {
      throw new Error("unknown hook: experimental.idle");
    },
  });

  expect(errors).toEqual(["hand-back questions failed"]);
});
