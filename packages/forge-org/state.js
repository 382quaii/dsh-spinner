// org 运行时状态（P3c）：只存调度参数与审计，不改 IR。
// 初始由 runtime.start 在 ir.org 存在时调用 createOrgState(ir.org) 写入 state.org。

export function createOrgState(org) {
  if (!org || typeof org !== "object") return null;
  const maxTimes = Number.isInteger(org.rework?.maxTimes) ? org.rework.maxTimes : 2;
  return {
    pattern: typeof org.pattern === "string" ? org.pattern : null,
    version: org.version ?? null,
    definition: structuredClone(org),
    currentPhase: Array.isArray(org.phases) && org.phases.length > 0 ? org.phases[0].name : null,
    roleOverrides: {},
    takeovers: {},
    interventions: [],
    interventionSeq: 0,
    rework: {
      count: 0,
      maxTimes,
      backTo: org.rework?.backTo ?? null,
      history: []
    },
    escalation: null,
    escalationSeq: 0
  };
}

/** 节点当前负责角色：运行时改派（roleOverrides）优先于 IR 的静态 node.role。 */
export function orgRoleForNode(state, node) {
  const id = typeof node === "string" ? node : node?.id;
  const override = state?.org?.roleOverrides?.[id];
  if (typeof override === "string") return override;
  const staticRole = typeof node === "object" ? node?.role : undefined;
  return typeof staticRole === "string" ? staticRole : null;
}
