/**
 * The hand-back at its seam with git: the status, diff and numstat a real
 * repository gives, and the record on disk of what a session was asked.
 * What the report says for a given set of changes is in handback.test.ts.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { handbackQuestions } from "./handback";
import { writeShippedRules } from "./shipped";

let tmp: string;
let projectPath: string;
const savedHome = process.env.MIMIR_HOME;

const TEST_FILE = `test("parses a pack", () => {
  expect(parse("a")).toBe(1);
});

const limit = 2;
`;

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "rules-handback-"));
  projectPath = join(tmp, "project");
  process.env.MIMIR_HOME = join(tmp, "mimir-home");
  await writeShippedRules();
  await mkdir(join(projectPath, "src"), { recursive: true });
  await writeFile(join(projectPath, "src/pack.rs"), "fn parse() {}\n");
  await writeFile(join(projectPath, "src/pack.test.ts"), TEST_FILE);
  await $`git init -q && git add . && git -c user.name=t -c user.email=t@t commit -qm init`.cwd(
    projectPath,
  );
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
  if (savedHome === undefined) delete process.env.MIMIR_HOME;
  else process.env.MIMIR_HOME = savedHome;
});

const ask = () => handbackQuestions({ projectPath, sessionId: "session-1" });

test("a clean tree has no report", async () => {
  expect(await ask()).toBeNull();
});

test("a directory outside any git repository has no report", async () => {
  expect(
    await handbackQuestions({ projectPath: tmp, sessionId: "session-1" }),
  ).toBeNull();
});

test("lines added to a tracked source file are counted and checked", async () => {
  await writeFile(
    join(projectPath, "src/pack.rs"),
    "fn parse() {}\n// TODO: handle symlinks\n",
  );

  const report = await ask();

  expect(report).toContain("deletes none");
  expect(report).toContain("- src/pack.rs: This TODO points at nothing.");
});

test("a test deleted from a tracked file is seen as one run of removed lines", async () => {
  await writeFile(join(projectPath, "src/pack.test.ts"), "const limit = 2;\n");

  expect(await ask()).toContain("which tests went");
});

test("an untracked source file is read and checked", async () => {
  await writeFile(
    join(projectPath, "src/example.rs"),
    "// ---------- helpers ----------\nfn main() {}\n",
  );

  const report = await ask();

  expect(report).toContain("only scaffolding for the work");
  expect(report).toContain("- src/example.rs: ");
});

test("an untracked file that is not source is not read", async () => {
  await writeFile(join(projectPath, "rows.csv"), "// TODO: handle symlinks\n");

  expect(await ask()).not.toContain("rows.csv: ");
});

test("an untracked symlink is not followed", async () => {
  await writeFile(join(tmp, "outside.rs"), "// TODO: handle symlinks\n");
  await symlink(join(tmp, "outside.rs"), join(projectPath, "src/link.rs"));

  expect(await ask()).not.toContain("link.rs: ");
});

test("the same tree is reported once to a session", async () => {
  await writeFile(join(projectPath, "src/pack.rs"), "fn parse_pack() {}\n");
  await ask();

  expect(await ask()).toBeNull();
});

test("a tree the session's answers left is not reported in a later turn", async () => {
  await writeFile(join(projectPath, "src/pack.rs"), "fn parse_pack() {}\n");
  await ask();
  await writeFile(join(projectPath, "src/pack.rs"), "fn parse_all() {}\n");

  expect(
    await handbackQuestions({
      projectPath,
      sessionId: "session-1",
      answered: true,
    }),
  ).toBeNull();
  expect(await ask()).toBeNull();
});

test("a session started below the repository's root is given the repository's report", async () => {
  await writeFile(
    join(projectPath, "src/example.rs"),
    "// TODO: handle symlinks\n",
  );

  const report = await handbackQuestions({
    projectPath: join(projectPath, "src"),
    sessionId: "session-1",
  });

  expect(report).toContain("- src/example.rs: This TODO points at nothing.");
});

test("a repository with no commit yet is reported on", async () => {
  const fresh = join(tmp, "fresh");
  await mkdir(fresh);
  await writeFile(join(fresh, "staged.rs"), "// TODO: handle symlinks\n");
  await $`git init -q && git add staged.rs`.cwd(fresh);
  await writeFile(join(fresh, "loose.rs"), "// TODO: handle symlinks\n");

  const report = await handbackQuestions({
    projectPath: fresh,
    sessionId: "session-1",
  });

  expect(report).toContain("- staged.rs: This TODO points at nothing.");
  expect(report).toContain("- loose.rs: This TODO points at nothing.");
});

test("the user's diff settings do not hide the added lines", async () => {
  await $`git config diff.mnemonicPrefix true && git config color.diff always`.cwd(
    projectPath,
  );
  await writeFile(
    join(projectPath, "src/pack.rs"),
    "fn parse() {}\n// TODO: handle symlinks\n",
  );

  expect(await ask()).toContain("- src/pack.rs: This TODO points at nothing.");
});

test("another session is given its own report of the same tree", async () => {
  await writeFile(join(projectPath, "src/pack.rs"), "fn parse_pack() {}\n");
  await ask();

  expect(
    await handbackQuestions({ projectPath, sessionId: "session-2" }),
  ).not.toBeNull();
});

test("a tracked file changed since the last report is reported again", async () => {
  await writeFile(join(projectPath, "src/pack.rs"), "fn parse_pack() {}\n");
  await ask();
  await writeFile(join(projectPath, "src/pack.rs"), "fn parse_all() {}\n");

  expect(await ask()).not.toBeNull();
});

test("an untracked file rewritten since the last report is reported again", async () => {
  await writeFile(join(projectPath, "src/example.rs"), "fn main() {}\n");
  await ask();
  await writeFile(join(projectPath, "src/example.rs"), "fn run() {}\n");

  expect(await ask()).not.toBeNull();
});
