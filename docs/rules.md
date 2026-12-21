# `.enforce.toml` reference

The format of a Mimir enforcement rule: a file that Mimir checks against the
agent's tool calls. This page lists every field. For a first rule, see
[Rules in the README](../README.md#rules). What a host does with a finding is
on that host's page.

## Where rules live

Mimir loads every file matching `.claude/**/*.enforce.toml` under the project
root, symlinked files included. Each file holds one rule. After the project's
rules it loads the `.enforce.toml` files in Mimir's own rules directory: see
[Rules Mimir ships](#rules-mimir-ships).

A file inside a nested checkout (a directory under the project root that has
its own `.git`) is skipped.

A file that fails validation is reported as a load error and its rule is not
loaded. When two files declare the same `id`, the first one loaded wins and
the second is reported as a load error.

## Example

```toml
id = "no-console-log"
event = "file"
message = "Don't ship console.log statements: ${match}"

[[conditions]]
field = "new_text"
operator = "regex_match"
pattern = "console\\.log\\("
```

## Fields

| Field | Type | Required | Default | Meaning |
|-------|------|----------|---------|---------|
| `id` | string | yes | — | Identifier, unique across all loaded rules |
| `event` | string | yes | — | Which tool calls the rule applies to. See [Events](#events) |
| `severity` | `"block"` or `"nudge"` | no | `"block"` | `block` denies the tool call with the findings as the reason. `nudge` lets the call run and gives the findings to the model as advice |
| `enabled` | boolean | no | `true` | `false` turns the rule off |
| `message` | string | no | — | The text the model sees. See [Message interpolation](#message-interpolation). Without it, the body file's content is used |
| `body` | string | no | — | Path to a Markdown file with the rule's rationale, relative to the `.enforce.toml` file's directory. Absolute paths and a leading `~/` are accepted. A path that cannot be read is a load error |
| `conditions` | array of tables | one of `conditions` or `detector` | — | The rule fires when every condition matches. See [Conditions](#conditions) |
| `negative_conditions` | array of tables | no | — | Same shape as `conditions`. If any of them matches, the rule does not fire |
| `exclude_globs` | array of strings | no | — | Globs matched against the file path. If any matches, the rule does not fire |
| `detector` | string | one of `conditions` or `detector` | — | A built-in detector, written `builtin:<name>`. See [Built-in detectors](#built-in-detectors) |
| `detector_args` | table | no | — | Arguments for the detector |

A rule must declare `conditions` or `detector`, and not both.

When the `body` file has `paths` frontmatter, those globs limit the rule to
matching files.

## Events

| Value | Applies to |
|-------|------------|
| `bash` | Terminal commands |
| `file` | File edits |
| `stop` | The agent ending its turn with changes in the working tree. See [Stop rules](#stop-rules) |
| `prompt` | A prompt the user submitted. No host runs these yet |
| `all` | Every event |

### Stop rules

When the agent is about to end its turn in a git repository whose working tree
has changes, Mimir runs the `stop` rules. The whole repository's changes are
read, also when the session runs in a directory below its root. The messages of the rules that fire
are given back to the agent as questions, and its turn goes on so that it can
answer them. `severity` has no effect on a `stop` rule.

A `stop` rule tests these fields:

| Field | Value |
|-------|-------|
| `changed_files` | The paths `git status` lists, untracked files included, one per line |
| `new_files` | The untracked and newly added paths among them, one per line |
| `numstat` | The output of `git diff HEAD --numstat`: for each tracked file, the lines added, the lines removed and the path, separated by tabs |
| `removed_lines` | Every line the changes remove from a source file. A line holding `@@` parts one run of adjacent removed lines from the next |

At the same moment Mimir runs the advisory `file` rules it ships over the
lines the changes add, file by file, and lists what still matches. This covers
advice that was not acted on and a file written from the terminal, which no
`file` rule sees. A project's own rules are not run again here. Of the
untracked files, only source files are read, and a symlink is not followed.

A session is asked once for each state of the tree, and at most once in a
turn. It is asked again in a later turn only if the changes themselves have
changed since it answered.

## Conditions

Each entry in `conditions` or `negative_conditions` has three keys, all
required:

| Key | Meaning |
|-----|---------|
| `field` | The part of the tool call to test |
| `operator` | `regex_match`, `contains` or `equals` |
| `pattern` | The regular expression, substring or exact value |

A regular expression that does not compile is a load error.

Fields:

| Field | Value |
|-------|-------|
| `file_path`, `path` | The target file of a file edit |
| `new_text`, `new_string`, `content` | The incoming content of a file edit |
| `old_text`, `old_string` | The text an edit replaces |
| `command` | The terminal command |
| any other name | That key of the tool's input, when its value is a string |

A condition on a field the tool call does not carry does not match.

## Message interpolation

| Placeholder | Replaced with |
|-------------|---------------|
| `${match}` | The whole matched text |
| `${1}` to `${9}` | The regular expression's capture groups |
| `${line}` | The 1-indexed line of the match, when it can be computed |

## Built-in detectors

| Detector | `detector_args` | Fires when |
|----------|-----------------|------------|
| `builtin:file-length` | `limit` (number, default `500`) | The file would have more than `limit` lines after the edit |
| `builtin:test-file` | `negate` (boolean, default `false`) | The edited file is a test file. With `negate = true`, when it is not |

```toml
id = "file-length"
event = "file"
detector = "builtin:file-length"
detector_args = { limit = 500 }
body = "file-length.md"
```

An unknown detector name is a load error.

## Turning a rule off

Set the rule's id to `false` in the `[rules]` table of `mimir.toml`:

```toml
[rules]
mimir-banner-comment = false
```

In `~/.mimir/mimir.toml` this applies to every project. In a project's own
`mimir.toml` it applies to that project, and a value there wins over yours:
`true` switches a rule back on. Any rule can be switched this way, a project's
own included.

Install and update add a line to `~/.mimir/mimir.toml` for each
`.enforce.toml` rule Mimir ships that the table does not list yet, set to
`true`. They change nothing else in the file.

## Rules Mimir ships

Mimir installs rules of its own, of two kinds.

Some are prose the agent reads. Nothing checks a tool call against them.

| File | Rule |
|------|------|
| `calling-code-first.md` | Write the calling code first |
| `data-for-the-loop.md` | Lay data out for the code that processes it |
| `layers-and-dependencies.md` | A layer or a dependency has to pay for itself |
| `no-needless-work.md` | Do no work the problem does not require |
| `operation-over-type.md` | Organise by operation, not by type |
| `reachable-states-only.md` | Handle only the states that can occur |

The rest are `.enforce.toml` rules. These are checked against each file edit
and advise (`severity = "nudge"`). They skip Markdown, JSON, TOML, YAML, text,
lock, HTML and CSS files.

| Rule id | Fires on |
|---------|----------|
| `mimir-doc-comment-restates-name` | A `///` or `/** */` comment whose first word repeats the name of the item below it |
| `mimir-doc-entry-restates-name` | A `@param` or `:param` entry that says only the parameter's name |
| `mimir-doc-comment-explains` | A `///` or `/** */` comment that says how the code works or why it was built so: "because", "internally", "works by", "implemented with", "the reason" and the like |
| `mimir-commented-out-code` | A comment line that reads as code |
| `mimir-change-story-comment` | A comment that opens with "fixed", "added for", "moved from", "previously" and the like |
| `mimir-author-stamp-comment` | A comment naming an author, or dating when something was added |
| `mimir-banner-comment` | A divider line of repeated characters, or a label after a closing brace |
| `mimir-todo-without-pointer` | A `TODO`, `FIXME` or `XXX` with no ticket id, issue number, link or name |
| `mimir-narration-comment` | A comment that opens with "Step 1", "First,", "Next,", "Now we" and the like |
| `mimir-removal-remnant` | A name beginning `_unused`, or a comment saying something is no longer used or kept for compatibility |
| `mimir-swallowed-failure` | An empty `catch`, or a `catch`, `.catch()` or `except` that only returns nothing or a default |
| `mimir-forwarding-wrapper` | A function whose whole body is one call to another function, whatever it passes |
| `mimir-compat-alias` | An exported name that is only another name, a renamed re-export, or a deprecation marker |
| `mimir-speculative-code` | A comment saying code is "for future use", "in case we need", "reserved for", "extensible" and the like |

These are [stop rules](#stop-rules):

| Rule id | Fires when | Asks |
|---------|------------|------|
| `mimir-handback-code-comments` | A source file has changed | What each new comment tells a reader, and whether the comments on changed code are still true |
| `mimir-handback-less-code` | A source file has changed | What a pattern cannot check: logic left running behind a new condition, an abstraction with one use, what needs each added function, and whether a removal took its callers and tests with it |
| `mimir-handback-nothing-deleted` | Source files gained lines and none lost any | What the new code replaces |
| `mimir-handback-new-file` | The changes add a file | Whether any new file is only scaffolding |
| `mimir-handback-tests-removed` | One run of removed lines opens with a test declaration and ends on a closing brace | Which tests went and what they covered |

Install and update write all of these to `~/.mimir/rules/`, or to `rules/`
under `MIMIR_HOME` when that is set, and overwrite what is there. A file you
edit or delete comes back on the next update. To turn a rule off, see
[Turning a rule off](#turning-a-rule-off).

Every host loads the Markdown files in that directory ahead of the project's
own `.claude/rules/`:

| Host | Where the agent sees them |
|------|---------------------------|
| Claude Code | A section of the system prompt, before the persona |
| OpenCode, Codex CLI | The same block as the project's rules |
| Delegated workers | The worker's own prompt |
