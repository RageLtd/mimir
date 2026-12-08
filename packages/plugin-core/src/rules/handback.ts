/**
 * What an agent is shown before it reports work as done: the `stop` rules,
 * run against the working tree's changes, and the advisory file rules Mimir
 * ships, run over the lines those changes add.
 *
 * A `stop` rule can test `changed_files` and `new_files` (one path per
 * line), `numstat` (git's added, removed and path columns for each tracked
 * file) and `removed_lines`, where a line holding `@@` parts one run of
 * removed lines from the next.
 */

import { lstat } from "node:fs/promises";
import { join, sep } from "node:path";
import { SOURCE_EXTENSION } from "../guard/edit-skills";
import { mimirHome } from "../util";
import { runCommand } from "../verify/exec";
import { loadRules } from "./loader";
import { mimirRulesDir } from "./project-rules";
import { isBlocking, runRules, STOP_TOOL } from "./runner";
import type { RuleEntry } from "./types";

const HEADER =
  "The working tree has changes. Before you finish, fix what is listed here or answer it in your report; if this session made none of the changes, say so instead.";
const UNTRACKED = "?? ";

/** Stands between two runs of removed lines that were not adjacent. */
const RUN_BREAK = "@@";

/**
 * The lines a unified diff adds, by file, and the lines it removes from
 * source files.
 */
const diffLines = (diff: string) => {
  const added = new Map<string, string[]>();
  const removed: string[] = [];
  let file: string[] = [];
  let inHunk = false;
  let source = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      inHunk = false;
      source = SOURCE_EXTENSION.test(line);
    } else if (line.startsWith("@@")) {
      inHunk = true;
    } else if (!inHunk && line.startsWith("+++ b/")) {
      file = [];
      added.set(line.slice(6), file);
    } else if (inHunk && line.startsWith("+")) {
      file.push(line.slice(1));
    } else if (inHunk && source && line.startsWith("-")) {
      removed.push(line.slice(1));
      continue;
    }
    if (removed.length > 0 && removed.at(-1) !== RUN_BREAK) {
      removed.push(RUN_BREAK);
    }
  }
  if (removed.at(-1) === RUN_BREAK) removed.pop();
  return { added, removed };
};

/** A working tree's changes, as git reports them. */
export type TreeChanges = {
  /** `git status --porcelain --untracked-files=all`. */
  readonly status: string;
  /** `git diff HEAD`. */
  readonly diff: string;
  /** `git diff HEAD --numstat`. */
  readonly numstat: string;
  /** Path to contents, for the untracked files to check. */
  readonly untracked: ReadonlyMap<string, string>;
};

/**
 * What to put to the agent about `changes`, or null when no rule has
 * anything to say. `shippedDir` holds the rules whose advice is checked
 * again here: a project's own advisory rules have their say at the edit.
 */
export const handbackReport = async (
  rules: ReadonlyArray<RuleEntry>,
  changes: TreeChanges,
  {
    projectPath,
    shippedDir,
  }: { readonly projectPath: string; readonly shippedDir: string },
) => {
  const entries = changes.status.trimEnd().split("\n");
  const { added, removed } = diffLines(changes.diff);
  const questions = await runRules(rules, {
    toolName: STOP_TOOL,
    toolInput: {
      changed_files: entries.map((entry) => entry.slice(3)).join("\n"),
      new_files: entries
        .filter((entry) => entry.startsWith(UNTRACKED) || entry[0] === "A")
        .map((entry) => entry.slice(3))
        .join("\n"),
      numstat: changes.numstat,
      removed_lines: removed.join("\n"),
    },
    projectPath,
  });
  const parts = questions.flatMap((f) =>
    f.violations.map((v) => v.message.trim()),
  );

  // A nudge only advises at the edit, and never sees a file the shell wrote.
  const nudges = rules.filter(
    (rule) =>
      !isBlocking(rule) && rule.sourcePath.startsWith(`${shippedDir}${sep}`),
  );
  const texts = [
    ...[...added].map(([path, lines]) => [path, lines.join("\n")] as const),
    ...changes.untracked,
  ];
  const stillThere: string[] = [];
  for (const [file_path, content] of texts) {
    const findings = await runRules(nudges, {
      toolName: "Write",
      toolInput: { file_path, content },
      projectPath,
    });
    for (const finding of findings) {
      for (const violation of finding.violations) {
        stillThere.push(`- ${file_path}: ${violation.message.trim()}`);
      }
    }
  }
  if (stillThere.length > 0) {
    parts.push(`In the lines the changes add:\n${stillThere.join("\n")}`);
  }
  return parts.length === 0 ? null : [HEADER, ...parts].join("\n\n");
};

// The user's git settings must not change the output parsed here.
const GIT = ["git", "-c", "core.quotePath=false"];
const DIFF = [
  "diff",
  "--no-color",
  "--no-ext-diff",
  "--src-prefix=a/",
  "--dst-prefix=b/",
];
/** What a repository with no commit yet is compared against. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** "" outside a git repository; any other failure throws. */
const git = async (cwd: string, ...args: string[]) => {
  const result = await runCommand([...GIT, ...args], cwd);
  if (result.code === 0) return result.stdout;
  if (result.stderr.includes("not a git repository")) return "";
  throw new Error(`git ${args[0]} failed: ${result.stderr.trim()}`);
};

/**
 * The report for the tree of the repository `projectPath` is in, or null
 * when there is none to give: outside a git repository, a clean tree, no
 * rule matching, or a tree this session was already asked about. With
 * `answered`, the turn is ending on the session's answers: the tree as they
 * left it is recorded as asked about, and there is no report.
 */
export const handbackQuestions = async ({
  projectPath,
  sessionId,
  answered = false,
}: {
  readonly projectPath: string;
  readonly sessionId: string;
  readonly answered?: boolean;
}) => {
  // git lists paths from the repository's root, wherever it is run.
  const root = (await git(projectPath, "rev-parse", "--show-toplevel")).trim();
  if (root === "") return null;
  const status = await git(
    root,
    "status",
    "--porcelain",
    "--untracked-files=all",
  );
  if (status === "") return null;

  const head = await runCommand(
    [...GIT, "rev-parse", "--verify", "-q", "HEAD"],
    root,
  );
  const base = head.code === 0 ? "HEAD" : EMPTY_TREE;
  const diff = await git(root, ...DIFF, base);
  // Source files only: an untracked data file can be any size. No symlinks:
  // one can point outside the project.
  const untracked = new Map<string, string>();
  for (const entry of status.trimEnd().split("\n")) {
    const path = entry.slice(3);
    if (!entry.startsWith(UNTRACKED) || !SOURCE_EXTENSION.test(path)) continue;
    const file = join(root, path);
    if ((await lstat(file)).isSymbolicLink()) continue;
    untracked.set(path, await Bun.file(file).text());
  }

  const asked = Bun.file(
    join(mimirHome(), "agents", "handback", Bun.hash(sessionId).toString(16)),
  );
  const tree = Bun.hash(
    status + diff + [...untracked.values()].join("\n"),
  ).toString(16);
  if (answered) {
    await Bun.write(asked, tree);
    return null;
  }
  if ((await asked.exists()) && (await asked.text()) === tree) return null;

  const { rules } = await loadRules(projectPath);
  const report = await handbackReport(
    rules,
    {
      status,
      diff,
      numstat: await git(root, ...DIFF, "--numstat", base),
      untracked,
    },
    { projectPath: root, shippedDir: mimirRulesDir() },
  );
  if (report === null) return null;

  await Bun.write(asked, tree);
  return report;
};
