/**
 * The rule that an edit needs its skill loaded: a test file needs
 * `unit-testing`, a source file in a refactor task needs `refactor`, and
 * anything else needs nothing.
 */

import { isTestFile } from "../rules/test-conventions";
import type { GuardDecision } from "./decision";

const UNIT_TESTING = "unit-testing";
const REFACTOR = "refactor";

export const SOURCE_EXTENSION =
  /\.(?:[cm]?[jt]sx?|go|rs|py|rb|java|kt|swift|c|cc|cpp|h|hpp|cs|php|scala|ex|exs|zig|lua|sh)$/;

/** A loaded skill counts whether it is named bare or plugin-qualified. */
const isLoaded = (skill: string, loaded: readonly string[]) =>
  loaded.some((name) => name === skill || name.endsWith(`:${skill}`));

const TEST_REASON = `Editing a test file needs the ${UNIT_TESTING} skill. Load ${UNIT_TESTING} with the Skill tool, and also integration-testing, end-to-end-testing or ui-testing when the test is that kind, then retry the edit.`;
const REFACTOR_REASON = `Editing a source file in a refactor task needs the ${REFACTOR} skill. Load it with the Skill tool, then retry the edit.`;

const ALLOW: GuardDecision = { allow: true };

export const editSkillDecision = (
  path: string,
  loaded: readonly string[],
  { refactor = false }: { readonly refactor?: boolean } = {},
) => {
  if (!SOURCE_EXTENSION.test(path)) return ALLOW;
  const test = isTestFile(path);
  if (!test && !refactor) return ALLOW;
  const decision: GuardDecision = isLoaded(
    test ? UNIT_TESTING : REFACTOR,
    loaded,
  )
    ? ALLOW
    : { allow: false, reason: test ? TEST_REASON : REFACTOR_REASON };
  return decision;
};
