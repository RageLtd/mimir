/**
 * The Stop hook as Codex runs it: `mimir-codex handback` with the Stop
 * payload on stdin, in a real git repository, answering on stdout. Run from
 * source, not from the built binary.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeShippedRules } from "@mimir/plugin-core/rules";
import { $ } from "bun";

const CLI = join(import.meta.dir, "cli.ts");

let tmp: string;
let project: string;
let home: string;
const savedHome = process.env.MIMIR_HOME;

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "mimir-codex-handback-"));
  project = join(tmp, "project");
  home = join(tmp, "mimir-home");
  process.env.MIMIR_HOME = home;
  await writeShippedRules();
  await mkdir(join(project, "src"), { recursive: true });
  await writeFile(join(project, "src/pack.rs"), "fn parse() {}\n");
  await $`git init -q && git add . && git -c user.name=t -c user.email=t@t commit -qm init`.cwd(
    project,
  );
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
  if (savedHome === undefined) delete process.env.MIMIR_HOME;
  else process.env.MIMIR_HOME = savedHome;
});

/** One run of the hook: its exit code and what it printed. */
const stop = async (stdin: string) => {
  const child = Bun.spawn(["bun", CLI, "handback"], {
    stdin: new Blob([stdin]),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, MIMIR_HOME: home, MIMIR_ACTIVE: "1" },
  });
  const [stdout, code] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);
  return { stdout, code };
};

const payload = (stop_hook_active: boolean) =>
  JSON.stringify({
    session_id: "sess-handback",
    hook_event_name: "Stop",
    cwd: project,
    stop_hook_active,
  });

const changeSource = () =>
  writeFile(
    join(project, "src/pack.rs"),
    "fn parse() {}\n// TODO: handle symlinks\n",
  );

test("a stop with source changes in the tree is blocked, with the report as the reason", async () => {
  await changeSource();

  const { stdout, code } = await stop(payload(false));

  expect(code).toBe(0);
  const answer = JSON.parse(stdout);
  expect(answer.decision).toBe("block");
  expect(answer.reason).toContain(
    "- src/pack.rs: This TODO points at nothing.",
  );
});

test("the stop that follows the answers is let through", async () => {
  await changeSource();

  expect(await stop(payload(true))).toEqual({ stdout: "", code: 0 });
});

test("a payload that cannot be read lets the turn end", async () => {
  await changeSource();

  expect(await stop("not json")).toEqual({ stdout: "", code: 0 });
});
