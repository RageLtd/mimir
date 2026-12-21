/**
 * The rules Mimir ships: its own coding opinions, as rule files that an
 * install or update writes under the Mimir home. Every host then loads
 * them from there, ahead of the project's own rules.
 */

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createLoggerFactory } from "../logger";
import { userConfigPath } from "../mimir-toml";
import { asRecord, parseToml } from "../toml";
import { errMessage } from "../util";
import { mimirRulesDir } from "./project-rules";
import authorStampComment from "./shipped/author-stamp-comment.enforce.toml" with {
  type: "text",
};
import bannerComment from "./shipped/banner-comment.enforce.toml" with {
  type: "text",
};
import callingCodeFirst from "./shipped/calling-code-first.md" with {
  type: "text",
};
import changeStoryComment from "./shipped/change-story-comment.enforce.toml" with {
  type: "text",
};
import commentedOutCode from "./shipped/commented-out-code.enforce.toml" with {
  type: "text",
};
import compatAlias from "./shipped/compat-alias.enforce.toml" with {
  type: "text",
};
import dataForTheLoop from "./shipped/data-for-the-loop.md" with {
  type: "text",
};
import docCommentExplains from "./shipped/doc-comment-explains.enforce.toml" with {
  type: "text",
};
import docCommentRestatesName from "./shipped/doc-comment-restates-name.enforce.toml" with {
  type: "text",
};
import docEntryRestatesName from "./shipped/doc-entry-restates-name.enforce.toml" with {
  type: "text",
};
import forwardingWrapper from "./shipped/forwarding-wrapper.enforce.toml" with {
  type: "text",
};
import handbackCodeComments from "./shipped/handback-code-comments.enforce.toml" with {
  type: "text",
};
import handbackLessCode from "./shipped/handback-less-code.enforce.toml" with {
  type: "text",
};
import handbackNewFile from "./shipped/handback-new-file.enforce.toml" with {
  type: "text",
};
import handbackNothingDeleted from "./shipped/handback-nothing-deleted.enforce.toml" with {
  type: "text",
};
import handbackTestsRemoved from "./shipped/handback-tests-removed.enforce.toml" with {
  type: "text",
};
import layersAndDependencies from "./shipped/layers-and-dependencies.md" with {
  type: "text",
};
import narrationComment from "./shipped/narration-comment.enforce.toml" with {
  type: "text",
};
import noNeedlessWork from "./shipped/no-needless-work.md" with {
  type: "text",
};
import operationOverType from "./shipped/operation-over-type.md" with {
  type: "text",
};
import reachableStatesOnly from "./shipped/reachable-states-only.md" with {
  type: "text",
};
import removalRemnant from "./shipped/removal-remnant.enforce.toml" with {
  type: "text",
};
import speculativeCode from "./shipped/speculative-code.enforce.toml" with {
  type: "text",
};
import swallowedFailure from "./shipped/swallowed-failure.enforce.toml" with {
  type: "text",
};
import todoWithoutPointer from "./shipped/todo-without-pointer.enforce.toml" with {
  type: "text",
};

const log = createLoggerFactory("mimir-plugin").createLogger("shipped-rules");

/** File name to the rule's whole text, in the order every host reads them. */
export const SHIPPED_RULES: Readonly<Record<string, string>> = {
  "calling-code-first.md": callingCodeFirst,
  "data-for-the-loop.md": dataForTheLoop,
  "layers-and-dependencies.md": layersAndDependencies,
  "no-needless-work.md": noNeedlessWork,
  "operation-over-type.md": operationOverType,
  "reachable-states-only.md": reachableStatesOnly,
};

const ENFORCE_SUFFIX = ".enforce.toml";

/**
 * The rules the engine checks: file name to the `.enforce.toml` text. A
 * rule's id is `mimir-` and its file name without the suffix.
 */
const SHIPPED_ENFORCEMENT: Readonly<Record<string, string>> = {
  "author-stamp-comment.enforce.toml": authorStampComment,
  "banner-comment.enforce.toml": bannerComment,
  "change-story-comment.enforce.toml": changeStoryComment,
  "commented-out-code.enforce.toml": commentedOutCode,
  "compat-alias.enforce.toml": compatAlias,
  "doc-comment-explains.enforce.toml": docCommentExplains,
  "doc-comment-restates-name.enforce.toml": docCommentRestatesName,
  "doc-entry-restates-name.enforce.toml": docEntryRestatesName,
  "forwarding-wrapper.enforce.toml": forwardingWrapper,
  "handback-code-comments.enforce.toml": handbackCodeComments,
  "handback-less-code.enforce.toml": handbackLessCode,
  "handback-new-file.enforce.toml": handbackNewFile,
  "handback-nothing-deleted.enforce.toml": handbackNothingDeleted,
  "handback-tests-removed.enforce.toml": handbackTestsRemoved,
  "narration-comment.enforce.toml": narrationComment,
  "removal-remnant.enforce.toml": removalRemnant,
  "speculative-code.enforce.toml": speculativeCode,
  "swallowed-failure.enforce.toml": swallowedFailure,
  "todo-without-pointer.enforce.toml": todoWithoutPointer,
};

const RULES_HEADER = /^\[rules\][ \t]*$/m;

/**
 * Adds a `<rule id> = true` line to the `[rules]` table of the user's
 * `mimir.toml` for each shipped rule it does not list yet. The rest of the
 * file is kept as written.
 */
const listRuleSwitches = async () => {
  const file = Bun.file(userConfigPath());
  const text = (await file.exists()) ? await file.text() : "";
  const [parseErr, config] = parseToml(text);
  if (parseErr) {
    log.warn("malformed mimir.toml: [rules] not filled in", {
      error: errMessage(parseErr),
    });
    return;
  }
  const listed = asRecord(config.rules) ?? {};
  const missing = Object.keys(SHIPPED_ENFORCEMENT)
    .map((name) => `mimir-${name.slice(0, -ENFORCE_SUFFIX.length)}`)
    .filter((id) => !(id in listed))
    .map((id) => `${id} = true`)
    .join("\n");
  if (missing === "") return;
  if (RULES_HEADER.test(text)) {
    await Bun.write(
      file,
      text.replace(RULES_HEADER, (header) => `${header}\n${missing}`),
    );
    return;
  }
  // Written as an inline table or dotted keys: a [rules] header would clash.
  if (config.rules !== undefined) {
    log.warn("mimir.toml has rules but no [rules] header: not filled in");
    return;
  }
  const gap = text === "" ? "" : text.endsWith("\n") ? "\n" : "\n\n";
  await Bun.write(
    file,
    `${text}${gap}# Set a rule to false to turn it off.\n[rules]\n${missing}\n`,
  );
};

/** Overwrites the installed copies, so an update replaces a rule the user edited. */
export const writeShippedRules = async () => {
  const dir = mimirRulesDir();
  await mkdir(dir, { recursive: true });
  for (const [name, text] of Object.entries({
    ...SHIPPED_RULES,
    ...SHIPPED_ENFORCEMENT,
  })) {
    await Bun.write(join(dir, name), text);
  }
  await listRuleSwitches();
};
