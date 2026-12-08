import { expect, test } from "bun:test";
import { handbackReport, type TreeChanges } from "./handback";
import { stopOutput } from "./hook-output";
import type { RuleEntry } from "./types";

const SHIPPED = "/mimir/rules";
const PROJECT = "/repo";

/** A rule that answers with its own id when `pattern` matches `field`. */
const rule = (
  id: string,
  event: RuleEntry["event"],
  field: string,
  pattern: string,
  extra: Partial<RuleEntry> = {},
) =>
  ({
    id,
    enabled: true,
    event,
    message: id,
    conditions: [
      { field, operator: "regex_match", pattern, regex: new RegExp(pattern) },
    ],
    sourcePath: `${SHIPPED}/${id}.enforce.toml`,
    ...extra,
  }) satisfies RuleEntry;

const NONE: TreeChanges = {
  status: "",
  diff: "",
  numstat: "",
  untracked: new Map(),
};

const DIFF = `diff --git a/src/pack.rs b/src/pack.rs
index 1111111..2222222 100644
--- a/src/pack.rs
+++ b/src/pack.rs
@@ -1,4 +1,3 @@
-fn first() {}
 fn kept() {}
+fn added() {}
@@ -20,2 +19,1 @@
 fn also_kept() {}
-fn last() {}
`;

const report = (rules: RuleEntry[], changes: Partial<TreeChanges>) =>
  handbackReport(
    rules,
    { ...NONE, ...changes },
    { projectPath: PROJECT, shippedDir: SHIPPED },
  );

test("changes that no rule matches have no report", async () => {
  const rules = [rule("docs-only", "stop", "changed_files", "\\.md$")];

  expect(await report(rules, { status: " M src/pack.rs\n" })).toBeNull();
});

test("a stop rule's message is put under the header", async () => {
  const rules = [rule("source-changed", "stop", "changed_files", "\\.rs$")];

  const text = await report(rules, { status: " M src/pack.rs\n" });

  expect(text).toStartWith("The working tree has changes.");
  expect(text).toEndWith("\n\nsource-changed");
});

test("changed_files holds every path, and new_files the untracked and added ones", async () => {
  const status = " M src/pack.rs\n?? src/new.rs\nA  src/staged.rs\n";
  const all = rule(
    "all",
    "stop",
    "changed_files",
    "^src/pack\\.rs\nsrc/new\\.rs\nsrc/staged\\.rs$",
  );
  const fresh = rule(
    "fresh",
    "stop",
    "new_files",
    "^src/new\\.rs\nsrc/staged\\.rs$",
  );

  const text = await report([all, fresh], { status });

  expect(text).toContain("all");
  expect(text).toContain("fresh");
});

test("removed lines that were not adjacent are parted by a line holding @@", async () => {
  const joined = rule(
    "joined",
    "stop",
    "removed_lines",
    "fn first\\(\\) \\{\\}\nfn last",
  );
  const parted = rule(
    "parted",
    "stop",
    "removed_lines",
    "^fn first\\(\\) \\{\\}\n@@\nfn last\\(\\) \\{\\}$",
  );

  const text = await report([joined, parted], {
    status: " M src/pack.rs\n",
    diff: DIFF,
  });

  expect(text).toContain("parted");
  expect(text).not.toContain("joined");
});

test("a stop rule is given git's numstat as it stands", async () => {
  const rules = [rule("stat", "stop", "numstat", "^1\t2\tsrc/pack\\.rs\n$")];

  const text = await report(rules, {
    status: " M src/pack.rs\n",
    numstat: "1\t2\tsrc/pack.rs\n",
  });

  expect(text).toContain("stat");
});

test("an advisory rule Mimir ships is listed with the file whose added line matches it", async () => {
  const rules = [
    rule("names-added", "file", "new_text", "fn added", { severity: "nudge" }),
  ];

  const text = await report(rules, { status: " M src/pack.rs\n", diff: DIFF });

  expect(text).toEndWith(
    "In the lines the changes add:\n- src/pack.rs: names-added",
  );
});

test("a line the change left alone or removed is not checked", async () => {
  const rules = [
    rule("names-kept", "file", "new_text", "fn kept|fn first", {
      severity: "nudge",
    }),
  ];

  expect(
    await report(rules, { status: " M src/pack.rs\n", diff: DIFF }),
  ).toBeNull();
});

test("an untracked file's contents are checked", async () => {
  const rules = [
    rule("names-main", "file", "new_text", "fn main", { severity: "nudge" }),
  ];

  const text = await report(rules, {
    status: "?? src/new.rs\n",
    untracked: new Map([["src/new.rs", "fn main() {}\n"]]),
  });

  expect(text).toContain("- src/new.rs: names-main");
});

test("a project's own advisory rule is not run again over the added lines", async () => {
  const rules = [
    rule("project-nudge", "file", "new_text", "fn added", {
      severity: "nudge",
      sourcePath: `${PROJECT}/.claude/project-nudge.enforce.toml`,
    }),
  ];

  expect(
    await report(rules, { status: " M src/pack.rs\n", diff: DIFF }),
  ).toBeNull();
});

test("a rule that blocks an edit is not run again over the added lines", async () => {
  const rules = [rule("blocks", "file", "new_text", "fn added")];

  expect(
    await report(rules, { status: " M src/pack.rs\n", diff: DIFF }),
  ).toBeNull();
});

test("lines removed from a file that is not source are not in removed_lines", async () => {
  const rules = [rule("removed", "stop", "removed_lines", "\\S")];
  const diff = `diff --git a/README.md b/README.md
--- a/README.md
+++ b/README.md
@@ -1,2 +1,1 @@
-test("parses a pack", () => {
 Notes.
`;

  expect(await report(rules, { status: " M README.md\n", diff })).toBeNull();
});

test("a Stop payload with no session or directory is let through", async () => {
  expect(await stopOutput({ cwd: PROJECT })).toBeNull();
  expect(await stopOutput({ session_id: "session-1" })).toBeNull();
});
