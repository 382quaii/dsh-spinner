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

function resolveSignOffIds(ir, options, judgeSet) {
  const nodes = isNodeList(ir.nodes) ? ir.nodes : [];
  if (Array.isArray(options.signOffNodeIds) && options.signOffNodeIds.length > 0) {
    const seen = new Set(nodes.map((n) => n?.id));
    const missing = options.signOffNodeIds.filter((id) => !seen.has(id));
    if (missing.length > 0) return { ok: false, errors: [bad("ORG_NODE_UNKNOWN", "options.signOffNodeIds", `signOffNodeIds 引用了不存在的节点：${missing.join("、")}`)] };
    return { ok: true, ids: [...new Set(options.signOffNodeIds)] };
  }
  // 默认：human_gate 节点（未被指定为裁判的）由签发人角色负责签署
  return { ok: true, ids: nodes.filter((n) => (n.kind === "human_gate" || n.impl === "human_gate") && !judgeSet.has(n.id)).map((n) => n.id) };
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
  // editor-review / pair / phased 都需要裁判节点（isJudge:true 或 options.judgeNodeIds）；council 的裁判（chair）可以没有节点
  const judge = resolveJudgeIds(ir, options);
  if (!judge.ok) return judge;
  if (judge.ids.length === 0 && pattern !== "council") {
    return { ok: false, errors: [bad("ORG_PATTERN_NEEDS_JUDGE", "judgeNodeIds", `模式 ${pattern} 需要一个裁判节点：请把某个节点标为 isJudge:true，或传 options.judgeNodeIds`)] };
  }
  if (pattern === "editor-review") {
    const judgeSet = new Set(judge.ids);
    const sign = resolveSignOffIds(ir, options, judgeSet);
    if (!sign.ok) return sign;
    const overlap = sign.ids.filter((id) => judgeSet.has(id));
    if (overlap.length > 0) {
      return { ok: false, errors: [bad("ORG_INVALID_OPTIONS", "options.signOffNodeIds", `signOffNodeIds 不能与裁判节点重叠：${overlap.join("、")}`)] };
    }
    const signSet = new Set(sign.ids);
    const org = {
      pattern: "editor-review",
      version,
      roles: [
        { id: "producer", name: options.producerName ?? "生产者", duty: "产出初稿并回应审阅意见", tools: [], contextScope: {}, reportsTo: null },
        { id: "editor", name: options.editorName ?? "编辑（独立审阅者）", duty: "独立审阅初稿并裁决 accept / reject / needs-rework（只读裁判）", tools: [], contextScope: {}, reportsTo: null },
        { id: "signer", name: options.signerName ?? "签发人", duty: "最终签署确认，批准发布或定稿", tools: [], contextScope: {}, reportsTo: null }
      ],
      phases: [
        { name: "draft", entry: "任务开始", exit: "初稿完成", ownerRoles: ["producer"] },
        { name: "edit", entry: "初稿提交", exit: "审阅完成", ownerRoles: ["editor"] },
        { name: "signoff", entry: "审阅通过", exit: "签署完成", ownerRoles: ["signer"] }
      ],
      judge: { roleId: "editor", onlyRead: true },
      approvalPoints: [{ phase: "signoff", approver: "signer" }],
      rework: { maxTimes, backTo: options.backTo ?? "draft" }
    };
    const assignments = {};
    for (const n of nodes) assignments[n.id] = judgeSet.has(n.id) ? "editor" : signSet.has(n.id) ? "signer" : "producer";
    return { ok: true, org, assignments };
  }
  if (pattern === "council") {
    const memberSpecs = [];
    if (Array.isArray(options.members)) {
      if (options.members.length < 2) return { ok: false, errors: [bad("ORG_INVALID_OPTIONS", "options.members", "members 至少需要 2 个成员")] };
      for (let i = 0; i < options.members.length; i += 1) {
        const m = options.members[i];
        if (typeof m === "string" && m.trim()) memberSpecs.push({ id: `member_${i + 1}`, name: m });
        else if (m && typeof m === "object" && typeof m.name === "string" && m.name.trim()) memberSpecs.push({ id: typeof m.id === "string" && m.id.trim() ? m.id : `member_${i + 1}`, name: m.name });
        else return { ok: false, errors: [bad("ORG_INVALID_OPTIONS", "options.members", `members[${i}] 必须是字符串或 {id?, name} 对象`)] };
      }
    } else {
      const count = options.memberCount === undefined ? 3 : options.memberCount;
      if (!Number.isInteger(count) || count < 2) return { ok: false, errors: [bad("ORG_INVALID_OPTIONS", "options.memberCount", "memberCount 必须是 ≥ 2 的整数")] };
      for (let i = 0; i < count; i += 1) memberSpecs.push({ id: `member_${i + 1}`, name: `成员 ${i + 1}` });
    }
    const memberIds = memberSpecs.map((m) => m.id);
    if (new Set(memberIds).size !== memberIds.length || memberIds.includes("chair")) {
      return { ok: false, errors: [bad("ORG_INVALID_OPTIONS", "options.members", "成员 id 必须唯一且不能为 chair")] };
    }
    const nodeRoles = options.nodeRoles;
    if (nodeRoles !== undefined && (!nodeRoles || typeof nodeRoles !== "object" || Array.isArray(nodeRoles))) {
      return { ok: false, errors: [bad("ORG_INVALID_OPTIONS", "options.nodeRoles", "nodeRoles 必须是 {nodeId: roleId} 对象")] };
    }
    const roles = [
      { id: "chair", name: options.chairName ?? "主持人", duty: "主持独立投票与计票，只读裁决（平票交 human_gate）", tools: [], contextScope: {}, reportsTo: null },
      ...memberSpecs.map((m) => ({ id: m.id, name: m.name, duty: "独立给出结论与理由，不与其他成员交流", tools: [], contextScope: {}, reportsTo: null }))
    ];
    const org = {
      pattern: "council",
      version,
      roles,
      phases: [{ name: "vote", entry: "问题分发", exit: "计票完成", ownerRoles: [...memberIds, "chair"] }],
      judge: { roleId: "chair", onlyRead: true },
      approvalPoints: [{ phase: "vote", approver: "chair" }],
      rework: { maxTimes, backTo: options.backTo ?? "vote" }
    };
    const judgeSet = new Set(judge.ids);
    const assignments = {};
    const nodeIds = new Set(nodes.map((n) => n.id));
    for (const id of Object.keys(nodeRoles ?? {})) {
      if (!nodeIds.has(id)) return { ok: false, errors: [bad("ORG_NODE_UNKNOWN", "options.nodeRoles", `nodeRoles 引用了不存在的节点：${id}`)] };
    }
    for (const n of nodes) {
      if (judgeSet.has(n.id)) {
        assignments[n.id] = "chair";
        continue;
      }
      if (nodeRoles && Object.hasOwn(nodeRoles, n.id)) {
        const rid = nodeRoles[n.id];
        if (!roles.some((r) => r.id === rid)) return { ok: false, errors: [bad("ORG_ROLE_UNKNOWN", "options.nodeRoles", `nodeRoles.${n.id} 引用了不存在的角色：${rid}`)] };
        if (rid === "chair") return { ok: false, errors: [bad("ORG_INVALID_OPTIONS", "options.nodeRoles", `nodeRoles.${n.id} 不能把生产节点分配给只读裁判角色 chair`)] };
        assignments[n.id] = rid;
        continue;
      }
      assignments[n.id] = memberIds[0];
    }
    return { ok: true, org, assignments };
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
