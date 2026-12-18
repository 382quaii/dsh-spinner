// 模板门禁（P1 · Q4）：validateTemplate(ir) = validateIR(ir) + 模板级阻断项（FORGE_E_TEMPLATE_GATE）。
// contractTests 为声明 + 本地确定性断言求值；P1 不调用模型、不执行 IR、不联网。

import { validateIR } from "../core-contracts/validate.js";
import { deepEqual, isPlainObject } from "../core-contracts/schema-lite.js";
import { scanDialectPollution } from "./lint.js";

const gate = (path, message, hint) => ({ code: "FORGE_E_TEMPLATE_GATE", level: "error", path, message, ...(hint ? { hint } : {}) });

function getPath(root, dotted) {
  if (typeof dotted !== "string" || dotted.length === 0) return undefined;
  let cur = root;
  for (const part of dotted.split(".")) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      const idx = Number(part);
      if (!Number.isInteger(idx)) return undefined;
      cur = cur[idx];
    } else if (typeof cur === "object") {
      if (!Object.hasOwn(cur, part)) return undefined;
      cur = cur[part];
    } else return undefined;
  }
  return cur;
}

function reachableFrom(ir, starts) {
  const adjacency = new Map();
  for (const node of ir.nodes ?? []) adjacency.set(node.id, []);
  for (const e of ir.edges ?? []) {
    if (adjacency.has(e.from?.node) && adjacency.has(e.to?.node)) adjacency.get(e.from.node).push(e.to.node);
  }
  const seen = new Set();
  const queue = [...starts];
  while (queue.length > 0) {
    const id = queue.shift();
    if (seen.has(id)) continue;
    seen.add(id);
    for (const next of adjacency.get(id) ?? []) if (!seen.has(next)) queue.push(next);
  }
  return seen;
}

function nonEmptyObject(v) {
  return isPlainObject(v) && Object.keys(v).length > 0;
}

/**
 * 求值一条 contractTests 断言。
 * @returns {{ ok: boolean, reason: string }}
 */
export function evaluateAssertion(ir, assertion) {
  const ok = (detail = "") => ({ ok: true, reason: detail || "满足" });
  const no = (reason) => ({ ok: false, reason });
  if (!isPlainObject(assertion)) return no("assert 必须是对象");
  const type = assertion.type;
  const nodes = Array.isArray(ir?.nodes) ? ir.nodes : [];
  const edges = Array.isArray(ir?.edges) ? ir.edges : [];
  switch (type) {
    case "ir-field": {
      const actual = getPath(ir, assertion.path);
      return deepEqual(actual, assertion.equals) ? ok(`ir.${assertion.path} 等于期望值`) : no(`ir.${assertion.path} 实际为 ${JSON.stringify(actual)}，期望 ${JSON.stringify(assertion.equals)}`);
    }
    case "node-exists": {
      const match = isPlainObject(assertion.match) ? assertion.match : {};
      const keys = Object.keys(match);
      if (keys.length === 0) return no("node-exists 需要 match 条件");
      const count = nodes.filter((n) => keys.every((k) => deepEqual(n[k], match[k]))).length;
      const min = Number.isInteger(assertion.min) ? assertion.min : 1;
      return count >= min ? ok(`匹配节点 ${count} 个（至少 ${min} 个）`) : no(`匹配 ${JSON.stringify(match)} 的节点只有 ${count} 个，至少需要 ${min} 个`);
    }
    case "node-field": {
      const node = nodes.find((n) => n.id === assertion.node);
      if (!node) return no(`节点 ${assertion.node} 不存在`);
      const actual = getPath(node, assertion.path);
      return deepEqual(actual, assertion.equals) ? ok(`节点 ${assertion.node}.${assertion.path} 符合期望`) : no(`节点 ${assertion.node}.${assertion.path} 实际为 ${JSON.stringify(actual)}，期望 ${JSON.stringify(assertion.equals)}`);
    }
    case "node-schema-required": {
      const node = nodes.find((n) => n.id === assertion.node);
      if (!node) return no(`节点 ${assertion.node} 不存在`);
      const dir = assertion.direction;
      if (dir !== "input" && dir !== "output") return no("direction 只能是 input 或 output");
      const schema = node.schema?.[dir];
      const required = Array.isArray(schema?.required) ? schema.required : [];
      const fields = Array.isArray(assertion.fields) ? assertion.fields : [];
      if (fields.length === 0) return no("fields 不能为空");
      const missing = fields.filter((f) => !required.includes(f));
      return missing.length === 0 ? ok(`节点 ${assertion.node} 的 ${dir} 必填字段包含 ${fields.join("、")}`) : no(`节点 ${assertion.node} 的 ${dir} schema 缺少必填字段 ${missing.join("、")}`);
    }
    case "edge-exists": {
      const found = edges.some(
        (e) => e.from?.node === assertion.from?.node && e.from?.port === assertion.from?.port && e.to?.node === assertion.to?.node && e.to?.port === assertion.to?.port
      );
      return found ? ok("边存在") : no(`缺少边 ${assertion.from?.node}.${assertion.from?.port} → ${assertion.to?.node}.${assertion.to?.port}`);
    }
    case "path-exists": {
      if (typeof assertion.from !== "string" || typeof assertion.to !== "string") return no("path-exists 需要 from / to 节点 id");
      if (!nodes.some((n) => n.id === assertion.from) || !nodes.some((n) => n.id === assertion.to)) return no("from / to 节点不存在");
      const seen = reachableFrom(ir, [assertion.from]);
      return seen.has(assertion.to) ? ok(`${assertion.from} 可达 ${assertion.to}`) : no(`${assertion.from} 到 ${assertion.to} 不存在路径`);
    }
    case "no-path": {
      if (typeof assertion.from !== "string" || typeof assertion.to !== "string") return no("no-path 需要 from / to 节点 id");
      if (!nodes.some((n) => n.id === assertion.from) || !nodes.some((n) => n.id === assertion.to)) return no("from / to 节点不存在");
      const seen = reachableFrom(ir, [assertion.from]);
      return !seen.has(assertion.to) ? ok(`${assertion.from} 不可达 ${assertion.to}`) : no(`${assertion.from} 到 ${assertion.to} 存在路径（不应存在）`);
    }
    case "port-no-path": {
      const from = assertion.from;
      if (!isPlainObject(from) || typeof from.node !== "string" || typeof from.port !== "string" || typeof assertion.to !== "string") return no("port-no-path 需要 from:{node,port} 与 to");
      if (!nodes.some((n) => n.id === from.node) || !nodes.some((n) => n.id === assertion.to)) return no("from / to 节点不存在");
      const starts = edges.filter((e) => e.from?.node === from.node && e.from?.port === from.port).map((e) => e.to.node);
      if (starts.length === 0) return no(`节点 ${from.node} 没有从端口 ${from.port} 出发的边`);
      const seen = reachableFrom(ir, starts);
      return !seen.has(assertion.to) ? ok(`从 ${from.node}.${from.port} 出发不可达 ${assertion.to}`) : no(`从 ${from.node}.${from.port} 出发可以到达 ${assertion.to}（不应到达）`);
    }
    case "loop-guarded": {
      const controller = assertion.controller;
      if (typeof controller !== "string" || !controller) return no("loop-guarded 需要 controller");
      const loops = (Array.isArray(ir.loops) ? ir.loops : []).filter((l) => l.controller === controller);
      if (loops.length !== 1) return no(`控制器 ${controller} 的 loops[] 声明应恰好 1 条，实际 ${loops.length}`);
      const loop = loops[0];
      const hasTermination = (typeof loop.termination === "string" && loop.termination.trim().length > 0) || nonEmptyObject(loop.termination);
      if (!hasTermination) return no(`控制器 ${controller} 缺少终止条件 termination`);
      if (!(Number.isInteger(loop.maxIterations) && loop.maxIterations >= 1)) return no(`控制器 ${controller} 缺少整数 maxIterations ≥ 1`);
      const b = loop.budget;
      if (!isPlainObject(b) || typeof b.tokens !== "number" || !Number.isFinite(b.tokens) || b.tokens < 0 || typeof b.wallMs !== "number" || !Number.isFinite(b.wallMs) || b.wallMs < 0) {
        return no(`控制器 ${controller} 缺少合法的独立预算 budget`);
      }
      return ok(`控制器 ${controller} 有终止条件、maxIterations 与独立预算`);
    }
    default:
      return no(`未知断言类型 ${JSON.stringify(type)}`);
  }
}

/**
 * 模板门禁。
 * @returns {{ ok: boolean, errors: object[], warnings: object[] }}
 */
export function validateTemplate(ir) {
  const errors = [];
  const warnings = [];
  if (!isPlainObject(ir)) {
    errors.push(gate("", "模板 IR 必须是对象"));
    return { ok: false, errors, warnings };
  }
  const base = validateIR(ir);
  errors.push(...base.errors);
  warnings.push(...base.warnings);

  const manifest = isPlainObject(ir.manifest) ? ir.manifest : {};
  if (manifest.layer !== "coarse") {
    errors.push(gate("manifest.layer", `模板必须是 coarse 层，实际为 ${JSON.stringify(manifest.layer)}`));
  }
  if (manifest.reserved === true) {
    errors.push(gate("manifest.reserved", "reserved 模板（参考保留）不得作为可运行模板入库或发布"));
  }
  const contract = isPlainObject(ir.contract) ? ir.contract : {};
  if (!Array.isArray(contract.weaknesses) || !contract.weaknesses.some((s) => typeof s === "string" && s.trim().length > 0)) {
    errors.push(gate("contract.weaknesses", "模板必须声明至少一条 weaknesses"));
  }
  if (!Array.isArray(contract.forbid) || !contract.forbid.some((s) => typeof s === "string" && s.trim().length > 0)) {
    errors.push(gate("contract.forbid", "模板必须声明至少一条 forbid（契约硬边界）"));
  }
  if (!Array.isArray(contract.acceptance) || !contract.acceptance.some((s) => typeof s === "string" && s.trim().length > 0)) {
    errors.push(gate("contract.acceptance", "模板必须声明至少一条 acceptance"));
  }
  const failure = contract.failure;
  if (
    !isPlainObject(failure) ||
    !Array.isArray(failure.on) ||
    failure.on.length === 0 ||
    !failure.on.every((s) => typeof s === "string" && s.trim().length > 0) ||
    typeof failure.fallback !== "string" ||
    failure.fallback.trim().length === 0
  ) {
    errors.push(gate("contract.failure", "模板必须声明 contract.failure{ on: 非空字符串数组, fallback: 非空字符串 }"));
  }

  const tests = contract.contractTests;
  if (!Array.isArray(tests) || tests.length < 3) {
    errors.push(gate("contract.contractTests", `模板的 contractTests 至少 3 条，实际 ${Array.isArray(tests) ? tests.length : 0} 条`));
  } else {
    const seen = new Set();
    tests.forEach((t, i) => {
      const path = `contract.contractTests[${i}]`;
      if (!isPlainObject(t)) {
        errors.push(gate(path, "contractTests 条目必须是对象"));
        return;
      }
      if (typeof t.id !== "string" || t.id.trim().length === 0) errors.push(gate(`${path}.id`, "contractTests 条目缺少非空 id"));
      else if (seen.has(t.id)) errors.push(gate(`${path}.id`, `contractTests id 重复：${t.id}`));
      else seen.add(t.id);
      if (typeof t.description !== "string" || t.description.trim().length === 0) errors.push(gate(`${path}.description`, "contractTests 条目缺少 description"));
      const res = evaluateAssertion(ir, t.assert);
      if (!res.ok) errors.push(gate(`${path}.assert`, `contractTests "${t.id ?? i}" 未通过：${res.reason}`));
    });
  }

  const nodes = Array.isArray(ir.nodes) ? ir.nodes : [];
  const intentNodes = nodes.filter((n) => isPlainObject(n) && n.intent !== undefined);
  if (intentNodes.length === 0) {
    errors.push(gate("nodes", "模板至少要有一个带 intent 的可编译节点"));
  }
  const scan = scanDialectPollution(ir);
  if (!scan.ok) {
    for (const hit of scan.hits) {
      const idx = nodes.findIndex((n) => n.id === hit.nodeId);
      const path = `nodes[${idx}].intent.${hit.field}${hit.index !== undefined ? `[${hit.index}]` : ""}`;
      errors.push(gate(path, `节点 "${hit.nodeId}" 的 intent 含方言污染（${hit.kind}）：${JSON.stringify(hit.matched)}`, "intent 只写纯意图；角色扮演、模型名、格式技巧与方言标记都不属于意图"));
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}
