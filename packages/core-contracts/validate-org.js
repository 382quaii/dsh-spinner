// validateOrg(ir)（P3c）：org 层（角色 / 汇报线 / 阶段 / 裁判 / 审批点 / 返工）静态校验。
// 规则（主规范 §6.1 / §6.3 / §6.5）：
//   ① 有 org 时，每个节点必须归属一个 org.roles 中声明的角色（node.role）；
//   ② 裁判独立：judge.onlyRead=true；裁判角色不得拥有非裁判节点（裁判不得同时生产）；
//      isJudge 节点必须归属裁判角色；裁判不得是任何生产角色的 reportsTo 上级；
//   ③ reportsTo 不得成环；phases / approvalPoints / rework 引用必须有效；
//   ④ org.pattern 为 phased / pair 时的最小结构要求（phased: phases+judge+rework；pair: ≥2 角色 + judge）。
// 无 ir.org 的 IR 不受影响（present:false, ok:true）。

import { makeError } from "./errors.js";
import { isPlainObject } from "./schema-lite.js";

export const ORG_PATTERNS = Object.freeze(["flat", "phased", "pair", "editor-review", "council"]);
export const ORG_MIN_ROLES = Object.freeze({ flat: 1, phased: 2, pair: 2, "editor-review": 2, council: 2 });

const nonEmptyString = (v) => typeof v === "string" && v.trim().length > 0;

function err(code, path, message, extra) {
  return makeError(code, path, message, extra);
}

export function validateOrg(ir) {
  const errors = [];
  const warnings = [];
  if (!isPlainObject(ir) || ir.org === undefined) return { ok: true, errors, warnings, present: false };
  const org = ir.org;
  const nodes = Array.isArray(ir.nodes) ? ir.nodes.filter(isPlainObject) : [];
  if (!isPlainObject(org)) {
    errors.push(err("FORGE_E_ORG_INVALID", "org", "org 必须是对象"));
    return { ok: false, errors, warnings, present: true };
  }

  if (org.pattern !== undefined && !nonEmptyString(org.pattern)) errors.push(err("FORGE_E_ORG_INVALID", "org.pattern", "org.pattern 必须是非空字符串（如 flat / phased / pair / editor-review / council）"));
  if (org.version !== undefined && !nonEmptyString(org.version)) errors.push(err("FORGE_E_ORG_INVALID", "org.version", "org.version 必须是非空字符串"));

  // ---- roles ----
  const roles = Array.isArray(org.roles) ? org.roles : null;
  const roleMap = new Map();
  if (!roles || roles.length === 0) {
    errors.push(err("FORGE_E_ORG_INVALID", "org.roles", "org 存在时必须声明至少一个角色（org.roles 不能为空）"));
  } else {
    roles.forEach((r, i) => {
      const p = `org.roles[${i}]`;
      if (!isPlainObject(r)) {
        errors.push(err("FORGE_E_ORG_INVALID", p, "角色必须是对象"));
        return;
      }
      if (!nonEmptyString(r.id)) {
        errors.push(err("FORGE_E_ORG_INVALID", `${p}.id`, "角色 id 必须是非空字符串"));
      } else if (roleMap.has(r.id)) {
        errors.push(err("FORGE_E_ORG_INVALID", `${p}.id`, `角色 id 重复："${r.id}"`));
      } else {
        roleMap.set(r.id, { role: r, path: p });
      }
      if (!nonEmptyString(r.name)) errors.push(err("FORGE_E_ORG_INVALID", `${p}.name`, `角色 ${r.id ?? "#" + i} 缺少 name`));
      if (r.duty !== undefined && typeof r.duty !== "string") errors.push(err("FORGE_E_ORG_INVALID", `${p}.duty`, "角色 duty 必须是字符串"));
      if (r.tools !== undefined && (!Array.isArray(r.tools) || r.tools.some((t) => typeof t !== "string"))) errors.push(err("FORGE_E_ORG_INVALID", `${p}.tools`, "角色 tools 必须是字符串数组"));
      if (r.contextScope !== undefined && !isPlainObject(r.contextScope) && typeof r.contextScope !== "string") errors.push(err("FORGE_E_ORG_INVALID", `${p}.contextScope`, "角色 contextScope 必须是对象或字符串"));
      if (r.reportsTo !== undefined && r.reportsTo !== null && !nonEmptyString(r.reportsTo)) errors.push(err("FORGE_E_ORG_INVALID", `${p}.reportsTo`, "角色 reportsTo 必须是角色 id 或 null"));
    });
    // reportsTo 引用 + 环
    for (const [id, { role, path: p }] of roleMap) {
      const parent = role.reportsTo;
      if (parent === undefined || parent === null) continue;
      if (!roleMap.has(parent)) {
        errors.push(err("FORGE_E_ORG_INVALID", `${p}.reportsTo`, `角色 "${id}" 的 reportsTo 引用了不存在的角色 "${parent}"`));
        continue;
      }
      if (parent === id) {
        errors.push(err("FORGE_E_ORG_INVALID", `${p}.reportsTo`, `角色 "${id}" 不能向自己汇报`));
        continue;
      }
      const seen = new Set([id]);
      let cur = parent;
      let cycle = false;
      while (cur !== undefined && cur !== null) {
        if (seen.has(cur)) {
          cycle = true;
          break;
        }
        seen.add(cur);
        cur = roleMap.get(cur)?.role?.reportsTo;
      }
      if (cycle) errors.push(err("FORGE_E_ORG_INVALID", `${p}.reportsTo`, `reportsTo 存在环：角色 "${id}" 的汇报链回到自身`));
    }
  }

  // ---- phases ----
  const phaseNames = new Set();
  let phases = null;
  if (org.phases !== undefined) {
    if (!Array.isArray(org.phases)) {
      errors.push(err("FORGE_E_ORG_INVALID", "org.phases", "org.phases 必须是数组"));
    } else {
      phases = org.phases;
      org.phases.forEach((ph, i) => {
        const p = `org.phases[${i}]`;
        if (!isPlainObject(ph)) {
          errors.push(err("FORGE_E_ORG_INVALID", p, "阶段必须是对象"));
          return;
        }
        if (!nonEmptyString(ph.name)) errors.push(err("FORGE_E_ORG_INVALID", `${p}.name`, "阶段 name 必须是非空字符串"));
        else if (phaseNames.has(ph.name)) errors.push(err("FORGE_E_ORG_INVALID", `${p}.name`, `阶段名重复："${ph.name}"`));
        else phaseNames.add(ph.name);
        if (!nonEmptyString(ph.entry)) errors.push(err("FORGE_E_ORG_INVALID", `${p}.entry`, `阶段 ${ph.name ?? "#" + i} 缺少 entry（进入条件）`));
        if (!nonEmptyString(ph.exit)) errors.push(err("FORGE_E_ORG_INVALID", `${p}.exit`, `阶段 ${ph.name ?? "#" + i} 缺少 exit（退出条件）`));
        if (!Array.isArray(ph.ownerRoles) || ph.ownerRoles.length === 0) {
          errors.push(err("FORGE_E_ORG_INVALID", `${p}.ownerRoles`, `阶段 ${ph.name ?? "#" + i} 必须声明 ownerRoles（非空角色 id 数组）`));
        } else {
          ph.ownerRoles.forEach((rid, j) => {
            if (!nonEmptyString(rid) || !roleMap.has(rid)) errors.push(err("FORGE_E_ORG_INVALID", `${p}.ownerRoles[${j}]`, `阶段 ${ph.name ?? "#" + i} 的 ownerRoles 引用了未声明的角色 "${rid}"`));
          });
        }
      });
    }
  }

  // ---- judge ----
  let judgeRoleId = null;
  if (org.judge !== undefined) {
    if (!isPlainObject(org.judge)) {
      errors.push(err("FORGE_E_ORG_INVALID", "org.judge", "org.judge 必须是对象 { roleId, onlyRead:true }"));
    } else {
      const j = org.judge;
      if (!nonEmptyString(j.roleId)) {
        errors.push(err("FORGE_E_ORG_INVALID", "org.judge.roleId", "judge.roleId 必须是非空字符串"));
      } else if (!roleMap.has(j.roleId)) {
        errors.push(err("FORGE_E_ORG_INVALID", "org.judge.roleId", `judge.roleId 引用了不存在的角色 "${j.roleId}"`));
      } else {
        judgeRoleId = j.roleId;
      }
      if (j.onlyRead !== true) {
        errors.push(err("FORGE_E_ORG_JUDGE_CONFLICT", "org.judge.onlyRead", "judge.onlyRead 必须为 true：裁判只读，不能修改生产物"));
      }
    }
  }

  // ---- approvalPoints ----
  if (org.approvalPoints !== undefined) {
    if (!Array.isArray(org.approvalPoints)) {
      errors.push(err("FORGE_E_ORG_INVALID", "org.approvalPoints", "org.approvalPoints 必须是数组"));
    } else {
      org.approvalPoints.forEach((ap, i) => {
        const p = `org.approvalPoints[${i}]`;
        if (!isPlainObject(ap)) {
          errors.push(err("FORGE_E_ORG_INVALID", p, "审批点必须是对象 { phase, approver }"));
          return;
        }
        if (!nonEmptyString(ap.phase) || !phaseNames.has(ap.phase)) errors.push(err("FORGE_E_ORG_INVALID", `${p}.phase`, `审批点引用了不存在的阶段 "${ap.phase}"`));
        if (!nonEmptyString(ap.approver) || !roleMap.has(ap.approver)) errors.push(err("FORGE_E_ORG_INVALID", `${p}.approver`, `审批点引用了不存在的角色 "${ap.approver}"`));
      });
    }
  }

  // ---- rework ----
  if (org.rework !== undefined) {
    if (!isPlainObject(org.rework)) {
      errors.push(err("FORGE_E_ORG_INVALID", "org.rework", "org.rework 必须是对象 { maxTimes, backTo }"));
    } else {
      if (org.rework.maxTimes !== undefined && (!Number.isInteger(org.rework.maxTimes) || org.rework.maxTimes < 0)) {
        errors.push(err("FORGE_E_ORG_INVALID", "org.rework.maxTimes", "rework.maxTimes 必须是 ≥ 0 的整数（默认 2）"));
      }
      if (org.rework.backTo !== undefined && !nonEmptyString(org.rework.backTo)) {
        errors.push(err("FORGE_E_ORG_INVALID", "org.rework.backTo", "rework.backTo 必须是非空字符串（回退目标阶段或节点）"));
      }
    }
  }

  // ---- 模式最小结构 ----
  if (nonEmptyString(org.pattern)) {
    if (org.pattern === "phased" || org.pattern === "pair" || org.pattern === "editor-review" || org.pattern === "council") {
      if (roles && roles.length < 2) errors.push(err("FORGE_E_ORG_INVALID", "org.roles", `pattern=${org.pattern} 至少需要 2 个角色`));
      if (!judgeRoleId) errors.push(err("FORGE_E_ORG_INVALID", "org.judge", `pattern=${org.pattern} 必须声明合法的 org.judge（独立只读裁判）`));
    }
    if (org.pattern === "phased" || org.pattern === "editor-review" || org.pattern === "council") {
      if (!phases || phases.length === 0) errors.push(err("FORGE_E_ORG_INVALID", "org.phases", `pattern=${org.pattern} 必须声明非空的 phases（阶段流转）`));
      if (org.rework === undefined) errors.push(err("FORGE_E_ORG_INVALID", "org.rework", `pattern=${org.pattern} 必须声明 org.rework（回退上限）`));
    }
  }

  // ---- 节点归属 ----
  for (const node of nodes) {
    const id = typeof node.id === "string" ? node.id : "(无 id)";
    if (!nonEmptyString(node.role)) {
      errors.push(err("FORGE_E_ORG_ROLE_MISSING", `nodes[${id}].role`, `节点 "${id}" 没有归属角色：org 存在时每个节点必须声明 node.role`, { nodeId: node.id }));
    } else if (!roleMap.has(node.role)) {
      errors.push(err("FORGE_E_ORG_ROLE_MISSING", `nodes[${id}].role`, `节点 "${id}" 的角色 "${node.role}" 未在 org.roles 中声明`, { nodeId: node.id }));
    }
    if (node.isJudge !== undefined && typeof node.isJudge !== "boolean") errors.push(err("FORGE_E_ORG_INVALID", `nodes[${id}].isJudge`, "isJudge 必须是布尔值", { nodeId: node.id }));
  }

  // ---- 裁判独立性 ----
  if (judgeRoleId) {
    for (const node of nodes) {
      const id = typeof node.id === "string" ? node.id : "(无 id)";
      if (node.role === judgeRoleId && node.isJudge !== true) {
        errors.push(err("FORGE_E_ORG_JUDGE_CONFLICT", `nodes[${id}].role`, `裁判角色 "${judgeRoleId}" 同时负责生产节点 "${id}"：裁判只能只读裁决，不得同时生产`, { nodeId: node.id }));
      }
      if (node.isJudge === true && node.role !== judgeRoleId) {
        errors.push(err("FORGE_E_ORG_JUDGE_CONFLICT", `nodes[${id}].isJudge`, `裁判节点 "${id}" 必须归属裁判角色 "${judgeRoleId}"（当前为 "${node.role ?? "未归属"}"）`, { nodeId: node.id }));
      }
    }
    // 裁判不得是任何非裁判角色的（直接或间接）汇报上级
    for (const [id, { role, path: p }] of roleMap) {
      if (id === judgeRoleId) continue;
      let cur = role.reportsTo;
      const seen = new Set();
      while (cur !== undefined && cur !== null && !seen.has(cur)) {
        if (cur === judgeRoleId) {
          errors.push(err("FORGE_E_ORG_JUDGE_CONFLICT", `${p}.reportsTo`, `角色 "${id}" 向裁判角色 "${judgeRoleId}" 汇报：裁判必须独立，不得是生产方的汇报上级`));
          break;
        }
        seen.add(cur);
        cur = roleMap.get(cur)?.role?.reportsTo;
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings, present: true };
}
