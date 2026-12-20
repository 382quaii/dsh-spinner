// P7 · B（org ↔ runtime 接线）辅助：选项归一、org 运行时状态扩展、闸门判定。
// orgWiring 默认关闭以保持 P3c/P3d 的纯诊断语义；传 orgWiring:true（或对象）启用自动阶段推进 / approvalPoints 自动 human_gate / 返工自动回滚 / council 平票自动 human_gate。

export function normalizeOrgWiring(options) {
  if (options === undefined || options === null || options === false) {
    return { enabled: false, autoPhase: false, autoApprovals: false, autoRollback: false, councilTally: false };
  }
  if (options === true) {
    return { enabled: true, autoPhase: true, autoApprovals: true, autoRollback: true, councilTally: true };
  }
  if (typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("orgWiring 必须是 boolean 或对象");
  }
  const enabled = options.enabled !== false;
  return {
    enabled,
    autoPhase: enabled && options.autoPhase !== false,
    autoApprovals: enabled && options.autoApprovals !== false,
    autoRollback: enabled && options.autoRollback !== false,
    councilTally: enabled && options.councilTally !== false
  };
}

/** 给 state.org 补接线段运行时字段（只在启用 orgWiring 时调用；不改 rework / definition 等既有字段）。 */
export function initOrgWiringState(org) {
  if (!org || typeof org !== "object") return org;
  if (!Array.isArray(org.phaseHistory)) org.phaseHistory = [];
  if (!Array.isArray(org.approvals)) org.approvals = [];
  if (!org.approval) org.approval = null;
  if (typeof org.approvalSeq !== "number") org.approvalSeq = 0;
  if (!Array.isArray(org.tallies)) org.tallies = [];
  if (!org.tally) org.tally = null;
  if (typeof org.tallySeq !== "number") org.tallySeq = 0;
  if (!Array.isArray(org.rollbacks)) org.rollbacks = [];
  if (typeof org.rollbackSeq !== "number") org.rollbackSeq = 0;
  return org;
}

/** 当前是否有任何 org 级等待中的闸门（escalation / approval / tally）：有则不得判完成/无进展。 */
export function hasPendingOrgGate(state) {
  const org = state?.org;
  if (!org) return false;
  return org.escalation?.status === "waiting" || org.approval?.status === "waiting" || org.tally?.status === "waiting";
}

const REJECT_WORDS = new Set(["reject", "rejected", "deny", "denied", "decline", "declined", "changes-requested", "否", "拒绝", "驳回", "不通过"]);

/** 人工对审批/平票裁决的 data 归一：显式 approved:false 或 decision 命中拒绝词 → rejected。 */
export function classifyHumanDecision(data) {
  const d = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  if (d.approved === false) return "rejected";
  if (typeof d.decision === "string" && REJECT_WORDS.has(d.decision.trim().toLowerCase())) return "rejected";
  if (typeof d.action === "string" && d.action.trim().toLowerCase() === "rework") return "rejected";
  return "approved";
}
