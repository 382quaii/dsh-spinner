// forge-runtime（P2）统一入口：调度器 + 状态机 + 适配器契约 + auto-wire。
export { next, nodeInputs, parseJoinStrategy, buildLoopInfo, sortedNodes, sortedEdges, isOutputNode } from "./scheduler.js";
export { createRuntime } from "./runtime.js";
export { createInitialState, cloneState, resolveBudget, RuntimeError, TERMINAL_STATUSES, isTerminal } from "./runState.js";
export { evaluateCondition } from "./expr.js";
export {
  createSubagentAdapter,
  createWorkerSessionPool,
  resolveWorkerSessionKey,
  createToolAdapter,
  createHttpAdapter,
  createHumanGateAdapter,
  normalizeAdapters,
  resolveAdapter,
  recommendedAdapterKind,
  isSystemNode,
  resolveToolName,
  ADAPTER_KIND_BY_IMPL,
  ADAPTER_KIND_BY_NODE_KIND
} from "./adapters.js";
export { planWiring, autoWire } from "./autoWire.js";
export { evaluateOutputMapping, evaluateExpression, stableKey, MappingError } from "./mapping.js";
export {
  runContractTests,
  collectContractTests,
  normalizeContractTestsOptions,
  normalizeContractTestOutcome,
  CONTRACT_TESTS_POLICIES,
  DEFAULT_CONTRACT_TEST_TIMEOUT_MS,
  CONTRACT_TEST_ERROR_CODES
} from "./contractTests.js";
export {
  normalizeTokenDeviationOptions,
  resolveTokenEstimates,
  buildTokenDeviationReport,
  aggregateTokenDeviation,
  TOKEN_DEVIATION_TARGET,
  TOKEN_DEVIATION_INFO
} from "./tokenDeviation.js";
export {
  WORKER_SESSION_STORE_VERSION,
  workerSessionsFile,
  createWorkerSessionManager
} from "./workerSessions.js";
export { normalizeOrgWiring, initOrgWiringState, hasPendingOrgGate, classifyHumanDecision } from "./orgWiring.js";

import { createRuntime } from "./runtime.js";

/** 便捷单例（多数场景一个进程一个运行时即可；需要隔离时用 createRuntime() 建独立实例）。 */
const singleton = createRuntime();
export const start = singleton.start;
export const pause = singleton.pause;
export const resume = singleton.resume;
export const step = singleton.step;
export const stop = singleton.stop;
export const state = singleton.state;
export const checkpoint = singleton.checkpoint;
export const resumeGate = singleton.resumeGate;
export const replay = singleton.replay;
export const listRuns = singleton.listRuns;
export const getRunSnapshot = singleton.getRunSnapshot;
export const requestRework = singleton.requestRework;
export const intervene = singleton.intervene;
export const switchOrg = singleton.switchOrg;
export const tallyCouncil = singleton.tallyCouncil;
