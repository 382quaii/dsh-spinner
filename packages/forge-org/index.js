// forge-org（P3c）：org 层 —— 模式（flat / phased / pair）、运行时状态助手与校验再导出。
export { applyOrgPattern, buildOrgPattern, ORG_PATTERNS } from "./patterns.js";
export { createOrgState, orgRoleForNode } from "./state.js";
export { validateOrg } from "../core-contracts/validate-org.js";
export { computeCouncilWeights, tallyCouncilVotes, normalizeCouncilReason, COUNCIL_WEIGHT_FORMULA_VERSION, COUNCIL_WEIGHT_CONSTANTS } from "./council.js";
