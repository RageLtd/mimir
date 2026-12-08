import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { handbackReport } from "./handback";
import { loadRules } from "./loader";
import { mimirRulesDir, readProjectRules } from "./project-rules";
import { runRules } from "./runner";
import { writeShippedRules } from "./shipped";

const TMP = join(import.meta.dir, ".tmp-shipped-rules-test");
const HOME = join(TMP, "mimir-home");
const savedHome = process.env.MIMIR_HOME;

beforeEach(() => {
  process.env.MIMIR_HOME = HOME;
});

afterEach(() => {
  rmSync(TMP, { recursive: true, force: true });
  if (savedHome === undefined) delete process.env.MIMIR_HOME;
  else process.env.MIMIR_HOME = savedHome;
});

test("an install lands Mimir's rules where every project then reads them", async () => {
  await writeShippedRules();

  const entries = await readProjectRules(join(TMP, "a-project-with-no-rules"));

  expect(entries.map((e) => e.path)).toEqual([
    "mimir/rules/calling-code-first.md",
    "mimir/rules/data-for-the-loop.md",
    "mimir/rules/layers-and-dependencies.md",
    "mimir/rules/no-needless-work.md",
    "mimir/rules/operation-over-type.md",
    "mimir/rules/reachable-states-only.md",
  ]);
  expect(entries[3]?.content).toStartWith("# Do no work the problem does not");
});

const PROJECT = join(TMP, "a-project-with-no-rules");
const USER_CONFIG = join(HOME, "mimir.toml");

test("an install lists every rule it ships in the [rules] table, switched on", async () => {
  await writeShippedRules();
  mkdirSync(PROJECT, { recursive: true });

  const { rules } = await loadRules(PROJECT);
  const config = Bun.TOML.parse(await Bun.file(USER_CONFIG).text());

  expect(config).toEqual({
    rules: Object.fromEntries(rules.map((r) => [r.id, true])),
  });
});

test("an update adds the rules a mimir.toml does not list and keeps the rest as written", async () => {
  mkdirSync(HOME, { recursive: true });
  await Bun.write(
    USER_CONFIG,
    '# mine\n[rules]\nmimir-banner-comment = false # noisy\n\n[verify]\ntest = "t"\n',
  );

  await writeShippedRules();
  const once = await Bun.file(USER_CONFIG).text();
  await writeShippedRules();

  expect(await Bun.file(USER_CONFIG).text()).toBe(once);
  expect(once).toStartWith("# mine\n[rules]\n");
  expect(once).toContain("mimir-banner-comment = false # noisy\n");
  expect(once).toContain("mimir-todo-without-pointer = true\n");
  expect(once).toEndWith('\n[verify]\ntest = "t"\n');
});

test("a rule switched off in the user's mimir.toml no longer flags an edit", async () => {
  mkdirSync(HOME, { recursive: true });
  await Bun.write(USER_CONFIG, "[rules]\nmimir-banner-comment = false\n");

  const flagged = await flaggedBy(
    "src/pack.rs",
    "// ---------- helpers ----------\n// TODO: later\n",
  );

  expect(flagged).toEqual(["mimir-todo-without-pointer"]);
});

const flaggedBy = async (file_path: string, content: string) => {
  await writeShippedRules();
  mkdirSync(PROJECT, { recursive: true });
  const { rules, errors } = await loadRules(PROJECT);
  expect(errors).toEqual([]);
  const findings = await runRules(rules, {
    toolName: "Write",
    toolInput: { file_path, content },
    projectPath: PROJECT,
  });
  return findings.map((f) => f.rule.id);
};

test.each([
  [
    "mimir-doc-comment-restates-name",
    "/// Parses the pack manifest.\npub fn parse_pack(path: &Path) {}",
    "/// Returns None when the manifest is absent.\npub fn parse_pack() {}",
  ],
  [
    "mimir-doc-comment-restates-name",
    "/**\n * Loads the rules.\n */\nexport const loadRules = () => [];",
    "/** Rejects when a rule file is unreadable. */\nexport const loadRules = () => [];",
  ],
  [
    "mimir-doc-entry-restates-name",
    "/** @param path The path. */\nexport const load = (path) => read(path).entries;",
    "/** @param path Relative to the project root. */\nexport const load = (path) => read(path).entries;",
  ],
  [
    "mimir-doc-entry-restates-name",
    'def load(name):\n    """\n    :param name: the name\n    """\n',
    'def load(name):\n    """\n    :param name: the pack to load, without its extension\n    """\n',
  ],
  [
    "mimir-doc-comment-explains",
    "/// Resolves a grammar.\n/// Works by walking the registry, because packs load lazily.\nfn resolve() {}",
    "/// Resolves a grammar.\n/// Returns None when no pack ships one.\nfn resolve() {}",
  ],
  [
    "mimir-doc-comment-explains",
    "/**\n * Loads the rules.\n * Implemented with a glob so that symlinks are followed.\n */\nexport const load = () => scan().rules;",
    "/**\n * Loads the rules.\n * Rejects when a rule file is unreadable.\n */\nexport const load = () => scan().rules;",
  ],
  [
    "mimir-commented-out-code",
    "fn run() {\n    // let cache = Cache::new();\n    step();\n}",
    "fn run() {\n    // The cache must outlive the parser.\n    step();\n}",
  ],
  [
    "mimir-change-story-comment",
    "// Fixed the race between load and unload.\nfn load() {}",
    "// Unload may run while a load is in flight.\nfn load() {}",
  ],
  [
    "mimir-author-stamp-comment",
    "// Added by Mimir on 2026-12-05\nfn load() {}",
    "// Dates are compared as 2026-12-05 strings.\nfn load() {}",
  ],
  [
    "mimir-banner-comment",
    "// ---------- helpers ----------\nfn load() {}",
    "// Helpers hold no state.\nfn load() {}",
  ],
  ["mimir-banner-comment", "fn load() {\n} // end load", "fn load() {\n}"],
  [
    "mimir-todo-without-pointer",
    "// TODO: handle symlinks\nfn load() {}",
    "// TODO(RAG-235): handle symlinks once the loader follows them.\nfn load() {}",
  ],
  [
    "mimir-narration-comment",
    "fn load() {\n    // Step 1: read the file\n    read();\n}",
    "fn load() {\n    // Read before locking: the lock is not reentrant.\n    read();\n}",
  ],
  [
    "mimir-removal-remnant",
    "fn load(_unused_cache: Cache) {}",
    "fn load(cache: Cache) {}",
  ],
  [
    "mimir-swallowed-failure",
    "try {\n  load();\n} catch (err) {\n  return null;\n}",
    'try {\n  load();\n} catch (err) {\n  throw new Error("load failed", { cause: err });\n}',
  ],
  [
    "mimir-swallowed-failure",
    "const pack = await read(path).catch(() => null);",
    "const pack = await read(path);",
  ],
  [
    "mimir-swallowed-failure",
    "try:\n    load()\nexcept Exception:\n    pass\n",
    "try:\n    load()\nexcept OSError as err:\n    raise LoadError(path) from err\n",
  ],
  [
    "mimir-forwarding-wrapper",
    "const readPack = (path, options) => parsePack(options, path);",
    "const readPack = (path) => parsePack(path).entries;",
  ],
  [
    "mimir-forwarding-wrapper",
    "function readPack(path) {\n  return parsePack(path);\n}",
    "function readPack(path) {\n  const pack = parsePack(path);\n  return pack.entries;\n}",
  ],
  [
    "mimir-forwarding-wrapper",
    "pub fn read_pack(path: &Path) -> Pack {\n    parse_pack(path)\n}",
    "pub fn read_pack(path: &Path) -> Pack {\n    parse_pack(&fs::read(path)?)\n}",
  ],
  [
    "mimir-forwarding-wrapper",
    "def read_pack(path):\n    return parse_pack(path)\n",
    "def read_pack(path):\n    pack = parse_pack(path)\n    return pack.entries\n",
  ],
  [
    "mimir-compat-alias",
    "export const loadPack = readPack;",
    "export const PACK_LIMIT = 500;",
  ],
  [
    "mimir-compat-alias",
    "export { readPack as loadPack };",
    "export { readPack as default };",
  ],
  [
    "mimir-speculative-code",
    "// Kept generic in case we need other formats later.\nfn load() {}",
    "// The lock is not reentrant.\nfn load() {}",
  ],
])("%s flags the fault and passes the sound version", async (id, fault, sound) => {
  expect(await flaggedBy("src/pack.rs", fault)).toContain(id);
  expect(await flaggedBy("src/pack.rs", sound)).not.toContain(id);
});

/** The report on one tracked source file's diff, with the shipped rules. */
const reportOn = async (hunk: string, numstat: string) => {
  await writeShippedRules();
  mkdirSync(PROJECT, { recursive: true });
  const { rules } = await loadRules(PROJECT);
  return handbackReport(
    rules,
    {
      status: " M src/pack.test.ts\n",
      diff: `diff --git a/src/pack.test.ts b/src/pack.test.ts\n--- a/src/pack.test.ts\n+++ b/src/pack.test.ts\n${hunk}`,
      numstat: `${numstat}\tsrc/pack.test.ts\n`,
      untracked: new Map(),
    },
    { projectPath: PROJECT, shippedDir: mimirRulesDir() },
  );
};

const WHOLE_TEST_REMOVED = `@@ -1,5 +1,2 @@
-test("parses a pack", () => {
-  expect(parse("a")).toBe(1);
-});
 const limit = 2;
`;

const TITLE_REWORDED = `@@ -1,3 +1,3 @@
-test("parses a pack", () => {
+test("parses one pack", () => {
   expect(parse("a")).toBe(1);
 });
@@ -9,3 +9,1 @@
 const limit = 2;
-function helper() {
-}
`;

const LINES_ADDED = `@@ -1 +1,2 @@
 const limit = 2;
+const floor = 1;
`;

test("a whole test removed is asked about", async () => {
  expect(await reportOn(WHOLE_TEST_REMOVED, "0\t3")).toContain(
    "which tests went",
  );
});

test("a reworded test title is not taken for a removed test, whatever else the change removes", async () => {
  expect(await reportOn(TITLE_REWORDED, "1\t3")).not.toContain(
    "which tests went",
  );
});

test("a change that adds source lines and deletes none is asked what it replaces", async () => {
  expect(await reportOn(LINES_ADDED, "1\t0")).toContain("deletes none");
});

test("a change that also deletes source lines is not asked what it replaces", async () => {
  expect(await reportOn(TITLE_REWORDED, "1\t3")).not.toContain("deletes none");
});

test("a changed source file is asked the standing questions of both skills", async () => {
  const report = await reportOn(LINES_ADDED, "1\t0");

  expect(report).toContain("still run behind a new condition");
  expect(report).toContain("What does each added comment tell a reader");
});

test("a Markdown file is not held to the comment rules", async () => {
  const flagged = await flaggedBy(
    "docs/guide.md",
    "// TODO: later\n// ----------\n",
  );

  expect(flagged).toEqual([]);
});
