/**
 * Public surface for the rule engine.
 *
 * Backend adapters and the agent layer import only from this entry —
 * internal modules (matcher, builtins, format, loader, runner) stay
 * private to the engine.
 */

export { formatBlock, formatFindings, formatLoadErrors } from "./format";
export { handbackQuestions } from "./handback";
export {
  mergeVerdicts,
  type PreToolUseOutput,
  preToolUseOutput,
  stopOutput,
} from "./hook-output";
export { loadRules } from "./loader";
export {
  formatRulesForPrompt,
  formatScopedRules,
  type ProjectRulesEntry,
  readProjectRules,
  scopedRulesFor,
} from "./project-rules";
export {
  eventMatchesTool,
  isBlocking,
  partitionFindings,
  type RuleVerdict,
  runAndFormat,
  runAndPartition,
  runRules,
} from "./runner";
export { writeShippedRules } from "./shipped";
export {
  conventionFor,
  isTestFile,
  TEST_CONVENTIONS,
  type TestConvention,
  type TestLanguage,
  type TestSignals,
  testSignals,
} from "./test-conventions";
export type {
  CompiledCondition,
  Condition,
  DetectorContext,
  Finding,
  LoadError,
  LoadResult,
  Operator,
  RuleEntry,
  RuleEvent,
  RuleSeverity,
  Violation,
} from "./types";
