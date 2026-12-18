// org 模式（P3c 首批：flat / phased / pair）：纯数据 org 对象 + 角色归属建议。
// applyOrgPattern(ir, pattern, options) 返回新 IR（设置 ir.org 与每个节点的 node.role / isJudge），不修改入参、不改 flow 契约。

import { validateOrg, ORG_PATTERNS } from "../core-contracts/validate-org.js";

export { ORG_PATTERNS };

const bad = (code, path, message) => ({ code, level: "error", path, message });
const isNodeList = (v) => Array.isArray(v);

function resolveJudgeIds(ir, options) {
  const nodes = isNodeList(ir.nodes) ? ir.nodes : [];
  const seen = new Set(nodes.map((n) => n?.id));
  if (Array.isArray(options.judgeNodeIds) && options.judgeNodeIds.length > 0) {
    const missing = options.judgeNodeIds.filter((id) => !seen.has(id));
    if (missing.length > 0) return { ok: false, errors: [bad("ORG_NODE_UNKNOWN", "options.judgeNodeIds", `judgeNodeIds 引用了不存在的节点：${missing.join("、")}`)] };
    return { ok: true, ids: [...new Set(options.judgeNodeIds)] };
  }
  return { ok: true, ids: nodes.filter((n) => n?.isJudge === true).map((n) => n.id) };
}

function resolveExploreIds(ir, options) {
  if (!Array.isArray(options.exploreNodeIds) || options.exploreNodeIds.length === 0) return { ok: true, ids: [] };
  const nodes = isNodeList(ir.nodes) ? ir.nodes : [];
  const seen = new Set(nodes.map((n) => n?.id));
  const missing = options.exploreNodeIds.filter((id) => !seen.has(id));
  if (missing.length > 0) return { ok: false, errors: [bad("ORG_NODE_UNKNOWN", "options.exploreNodeIds", `exploreNodeIds 引用了不存在的节点：${missing.join("、")}`)] };
  return { ok: true, ids: [...new Set(options.exploreNodeIds)] };
}

/**
 * 构造模式对应的 org 对象（不改 ir）。
 * @returns {{ok:true, org:object, assignments:Record<string,string>} | {ok:false, errors:object[]}}
 */
export function buildOrgPattern(pattern, ir, options = {}) {
  const nodes = isNodeList(ir?.nodes) ? ir.nodes.filter((n) => n && typeof n.id === "string") : [];
  const version = typeof options.version === "string" && options.version.trim() ? options.version : "1";
  const maxTimes = options.maxTimes === undefined ? 2 : options.maxTimes;
  if (!ORG_PATTERNS.includes(pattern)) {
    return { ok: false, errors: [bad("ORG_PATTERN_UNKNOWN", "pattern", `未知 org 模式 "${pattern}"；支持：${ORG_PATTERNS.join(" / ")}`)] };
  }
  if (!Number.isInteger(maxTimes) || maxTimes < 0) {
    return { ok: false, errors: [bad("ORG_INVALID_OPTIONS", "options.maxTimes", "maxTimes 必须是 ≥ 0 的整数")] };
  }
  if (pattern === "flat") {
    const roleId = typeof options.roleId === "string" && options.roleId.trim() ? options.roleId : "main";
    const org = {
      pattern: "flat",
      version,
      roles: [{ id: roleId, name: options.roleName ?? "执行者", duty: options.duty ?? "直接执行全部节点；无汇报线，扇出后直接汇总", tools: [], contextScope: {}, reportsTo: null }],
      phases: [],
      approvalPoints: []
    };
    const assignments = {};
    for (const n of nodes) assignments[n.id] = roleId;
    return { ok: true, org, assignments };
  }
  // pair / phased 都需要裁判节点（isJudge:true 或 options.judgeNodeIds）
  const judge = resolveJudgeIds(ir, options);
  if (!judge.ok) return judge;
  if (judge.ids.length === 0) {
    return { ok: false, errors: [bad("ORG_PATTERN_NEEDS_JUDGE", "judgeNodeIds", `模式 ${pattern} 需要一个裁判节点：请把某个节点标为 isJudge:true，或传 options.judgeNodeIds`)] };
  }
  if (pattern === "pair") {
    const org = {
      pattern: "pair",
      version,
      roles: [
        { id: "main", name: options.mainName ?? "主执行者", duty: "承担主要产出并对结果负责", tools: [], contextScope: {}, reportsTo: null },
        { id: "reviewer", name: options.reviewerName ?? "审阅者", duty: "独立审阅与互检（只读裁判），不得同时生产", tools: [], contextScope: {}, reportsTo: null }
      ],
      phases: [{ name: "work", entry: "任务开始", exit: "审阅通过", ownerRoles: ["main", "reviewer"] }],
      judge: { roleId: "reviewer", onlyRead: true },
      approvalPoints: [{ phase: "work", approver: "main" }],
      rework: { maxTimes, backTo: options.backTo ?? "main" }
    };
    const judgeSet = new Set(judge.ids);
    const assignments = {};
    for (const n of nodes) assignments[n.id] = judgeSet.has(n.id) ? "reviewer" : "main";
    return { ok: true, org, assignments };
  }
  // phased：explore → build → judge → rework
  const explore = resolveExploreIds(ir, options);
  if (!explore.ok) return explore;
  const org = {
    pattern: "phased",
    version,
    roles: [
      { id: "lead", name: options.leadName ?? "统筹者", duty: "统筹阶段推进与审批签署", tools: [], contextScope: {}, reportsTo: null },
      { id: "explorer", name: options.explorerName ?? "探索者", duty: "独立探索与提出候选", tools: [], contextScope: {}, reportsTo: "lead" },
      { id: "builder", name: options.builderName ?? "构建者", duty: "构建候选产出、补全证据并回应返工", tools: [], contextScope: {}, reportsTo: "lead" },
      { id: "judge", name: options.judgeName ?? "独立裁判", duty: "只读评审候选并给出裁决（accept / reject / needs-rework）", tools: [], contextScope: {}, reportsTo: null }
    ],
    phases: [
      { name: "explore", entry: "任务开始", exit: "探索产出就绪", ownerRoles: ["explorer"] },
      { name: "build", entry: "探索完成", exit: "候选产出就绪", ownerRoles: ["builder"] },
      { name: "judge", entry: "候选提交", exit: "裁决完成", ownerRoles: ["judge"] }
    ],
    judge: { roleId: "judge", onlyRead: true },
    approvalPoints: [{ phase: "judge", approver: "lead" }],
    rework: { maxTimes, backTo: options.backTo ?? "build" }
  };
  const judgeSet = new Set(judge.ids);
  const exploreSet = new Set(explore.ids);
  const assignments = {};
  for (const n of nodes) assignments[n.id] = judgeSet.has(n.id) ? "judge" : exploreSet.has(n.id) ? "explorer" : "builder";
  return { ok: true, org, assignments };
}

/**
 * 把 org 模式应用到 IR 副本：
 *   - 设置 ir.org = 模式构造的 org
 *   - 为每个节点写 node.role；options.judgeNodeIds 指定的节点同时标 isJudge:true
 *   - 不修改入参、不改 manifest.version / contract / 节点边界字段（contractHash 不变）
 * @returns {{ok:boolean, ir?:object, org?:object, assignments?:object, errors?:object[]}}
 */
export function applyOrgPattern(ir, pattern, options = {}) {
  const cloned = structuredClone(ir);
  if (Array.isArray(options.judgeNodeIds) && options.judgeNodeIds.length > 0 && Array.isArray(cloned.nodes)) {
    for (const id of options.judgeNodeIds) {
      const n = cloned.nodes.find((x) => x && x.id === id);
      if (n) n.isJudge = true;
    }
  }
  const built = buildOrgPattern(pattern, cloned, options);
  if (!built.ok) return { ok: false, errors: built.errors };
  for (const n of cloned.nodes ?? []) {
    if (built.assignments[n.id] !== undefined) n.role = built.assignments[n.id];
  }
  cloned.org = structuredClone(built.org);
  const v = validateOrg(cloned);
  if (!v.ok) return { ok: false, errors: v.errors, ir: cloned, org: cloned.org, assignments: built.assignments };
  return { ok: true, ir: cloned, org: cloned.org, assignments: built.assignments };
}
