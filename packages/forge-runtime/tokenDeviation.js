// A2（P7）：token 估算偏差实测。
// 估算来源：编译器产物（forge-authoring/compiler.js）的节点提示词 tokenEstimate（默认 deepseek 方言，可换方言或显式提供 estimates）。
// 实际来源：适配器通过 ctx.consume({ tokens, promptTokens?, completionTokens?, ... }) 上报的 usage（运行时按节点聚合到 state.usage.nodes）。
// 口径：节点偏差 = (actualComparedTokens - estimatedPromptTokens) / estimatedPromptTokens；abs = |偏差|；withinTarget = abs <= targetTolerance（默认 20%）。
// actualComparedTokens 优先用 promptTokens（basis="prompt"）；未上报 promptTokens 时退回 tokens 总量（basis="total"，会含 completion，仅作近似观察，报告里标明）。
// 纯函数、无网络、无模型调用；全部数据来自注入的 usage（测试用假 usage）。

import { compile, TOKEN_ESTIMATOR } from "../forge-authoring/compiler.js";

export const TOKEN_DEVIATION_TARGET = 0.2;

function isNonNegNumber(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

/** 归一 tokenDeviation 选项（start options.tokenDeviation）。非法配置抛 TypeError（start 快速失败）。 */
export function normalizeTokenDeviationOptions(raw) {
  if (raw === false) return { enabled: false, dialect: "deepseek", target: TOKEN_DEVIATION_TARGET, estimates: null, total: null, estimator: null, targetSource: "default" };
  const o = raw === undefined || raw === null || raw === true ? {} : raw;
  if (typeof o !== "object" || Array.isArray(o)) throw new TypeError("tokenDeviation 必须是 false / true / {enabled,dialect,target,estimates,total}");
  const enabled = o.enabled !== false;
  const dialect = o.dialect === undefined ? "deepseek" : o.dialect;
  if (typeof dialect !== "string" || !dialect) throw new TypeError("tokenDeviation.dialect 必须是非空字符串");
  const target = o.target === undefined ? TOKEN_DEVIATION_TARGET : o.target;
  if (typeof target !== "number" || !Number.isFinite(target) || target < 0) throw new TypeError("tokenDeviation.target 必须是非负有限数字（0.2 = 20%）");
  let estimates = null;
  if (o.estimates !== undefined && o.estimates !== null) {
    if (typeof o.estimates !== "object" || Array.isArray(o.estimates)) throw new TypeError("tokenDeviation.estimates 必须是 {nodeId: number}");
    estimates = {};
    for (const [id, v] of Object.entries(o.estimates)) {
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new TypeError(`tokenDeviation.estimates.${id} 必须是非负有限数字`);
      estimates[id] = v;
    }
  }
  let total = null;
  if (o.total !== undefined && o.total !== null) {
    if (typeof o.total !== "number" || !Number.isFinite(o.total) || o.total <= 0) throw new TypeError("tokenDeviation.total 必须是正有限数字");
    total = o.total;
  }
  return { enabled, dialect, target, estimates, total, estimator: o.estimator && typeof o.estimator === "object" ? o.estimator : null };
}

/**
 * 解析估算：显式 estimates 优先；否则用编译器 compile(ir, dialect) 的 artifact.nodes[].tokenEstimate。
 * @returns {{ok:true, source:"provided"|"compiler", dialect:string, total:number|null, nodes:Record<string,number>, estimator:object|null} | {ok:false, error:{code:string,message:string}}}
 */
export function resolveTokenEstimates(ir, options) {
  if (!options || options.enabled === false) return { ok: false, error: { code: "TOKEN_DEVIATION_DISABLED", message: "tokenDeviation 已禁用" } };
  if (options.estimates) {
    const nodes = { ...options.estimates };
    const sum = Object.values(nodes).reduce((a, b) => a + b, 0);
    const total = options.total ?? sum;
    return { ok: true, source: "provided", dialect: options.dialect, total, nodes, estimator: options.estimator ?? { id: "provided-estimates", method: "调用方显式提供的节点提示词估算" } };
  }
  try {
    const res = compile(ir, options.dialect);
    if (!res || !res.ok || !res.artifact) {
      const msg = (res && Array.isArray(res.errors) ? res.errors : []).map((e) => String(e.code ?? "ERROR") + (e.path ? " " + e.path : "") + ": " + String(e.message ?? "")).slice(0, 4).join("; ");
      return { ok: false, error: { code: "TOKEN_ESTIMATE_COMPILE_FAILED", message: msg || "编译器未产出 artifact" } };
    }
    const nodes = {};
    for (const n of res.artifact.nodes ?? []) {
      if (typeof n.tokenEstimate === "number") nodes[n.id] = n.tokenEstimate;
    }
    return { ok: true, source: "compiler", dialect: options.dialect, total: typeof res.artifact.tokenEstimate === "number" ? res.artifact.tokenEstimate : null, nodes, estimator: res.artifact.tokenEstimator ?? TOKEN_ESTIMATOR };
  } catch (e) {
    return { ok: false, error: { code: "TOKEN_ESTIMATE_COMPILER_ERROR", message: String(e?.message ?? e) } };
  }
}

function within(absDeviation, target) {
  if (absDeviation === null) return null;
  return absDeviation <= target + 1e-9;
}

function groupOf(estimatedTokens, actualTokens, comparableNodes, target) {
  const estimated = Number(estimatedTokens) || 0;
  const actual = Number(actualTokens) || 0;
  const deviation = estimated > 0 ? (actual - estimated) / estimated : null;
  const absDeviation = deviation === null ? null : Math.abs(deviation);
  return { estimatedTokens: estimated, actualTokens: actual, comparableNodes, deviation, absDeviation, withinTarget: within(absDeviation, target) };
}

function groupKeyTemplate(templateId) {
  return templateId === null || templateId === undefined || templateId === "" ? "(unknown)" : String(templateId);
}

/**
 * 构造偏差报告（纯函数）。usageNodes 形如 { nodeId: { tokens, calls, promptTokens, hasPromptTokens, completionTokens } }。
 */
export function buildTokenDeviationReport({ enabled = true, templateId = null, dialect = "deepseek", targetTolerance = TOKEN_DEVIATION_TARGET, estimates = null, error = null, usageNodes = {} } = {}) {
  const base = {
    enabled: Boolean(enabled),
    status: enabled ? "no-usage" : "disabled",
    templateId: templateId ?? null,
    dialect: dialect ?? "deepseek",
    targetTolerance,
    estimator: null,
    error: null,
    nodes: [],
    totals: { comparableNodes: 0, nodesWithEstimate: 0, nodesWithUsage: 0, estimatedTokens: 0, actualTokens: 0, deviation: null, absDeviation: null, withinTarget: null, basis: null },
    byTemplate: {},
    byDialect: {}
  };
  if (!enabled) return base;
  if (!estimates || estimates.ok !== true) {
    return { ...base, status: "unavailable", error: error ?? (estimates && estimates.error) ?? { code: "TOKEN_ESTIMATE_UNAVAILABLE", message: "没有可用的 token 估算" } };
  }
  base.estimator = estimates.estimator ?? null;
  base.estimateSource = estimates.source ?? null;
  base.estimatedTotalTokens = estimates.total ?? null;
  const ids = new Set([...Object.keys(estimates.nodes ?? {}), ...Object.keys(usageNodes ?? {})]);
  const nodes = [];
  const b = { estimatedTokens: 0, actualTokens: 0, comparableNodes: 0 };
  let withEstimate = 0;
  let withUsage = 0;
  const bases = new Set();
  for (const id of ids) {
    const hasEstimate = Object.prototype.hasOwnProperty.call(estimates.nodes ?? {}, id) && typeof estimates.nodes[id] === "number";
    const estimatedPromptTokens = hasEstimate ? estimates.nodes[id] : null;
    const u = usageNodes ? usageNodes[id] : undefined;
    const hasUsage = Boolean(u) && (isNonNegNumber(u.tokens) && u.tokens > 0 || u.hasPromptTokens === true);
    const hasPrompt = hasUsage && u.hasPromptTokens === true;
    const actualPromptTokens = hasPrompt && isNonNegNumber(u.promptTokens) ? u.promptTokens : null;
    const actualTotalTokens = hasUsage && isNonNegNumber(u.tokens) ? u.tokens : null;
    const basis = actualPromptTokens !== null ? "prompt" : "total";
    const actualComparedTokens = actualPromptTokens !== null ? actualPromptTokens : actualTotalTokens;
    const comparable = hasEstimate && hasUsage && estimatedPromptTokens > 0 && isNonNegNumber(actualComparedTokens) && actualComparedTokens > 0;
    let deviation = null;
    let absDeviation = null;
    if (comparable) {
      deviation = (actualComparedTokens - estimatedPromptTokens) / estimatedPromptTokens;
      absDeviation = Math.abs(deviation);
    }
    if (hasEstimate) withEstimate += 1;
    if (hasUsage) withUsage += 1;
    nodes.push({
      id,
      hasEstimate,
      hasUsage,
      estimatedPromptTokens,
      actualPromptTokens,
      actualTotalTokens,
      actualComparedTokens: comparable ? actualComparedTokens : null,
      basis: hasUsage ? basis : null,
      comparable,
      deviation,
      absDeviation,
      withinTarget: within(absDeviation, targetTolerance),
      calls: u && Number.isFinite(u.calls) ? u.calls : 0
    });
    if (comparable) {
      b.estimatedTokens += estimatedPromptTokens;
      b.actualTokens += actualComparedTokens;
      b.comparableNodes += 1;
      bases.add(basis);
    }
  }
  const totals = groupOf(b.estimatedTokens, b.actualTokens, b.comparableNodes, targetTolerance);
  const report = {
    ...base,
    status: b.comparableNodes > 0 ? "measured" : "no-usage",
    totalTokensEstimate: estimates.total ?? null,
    nodes: nodes.sort((a, c) => (a.id < c.id ? -1 : a.id > c.id ? 1 : 0)),
    totals: { ...totals, nodesWithEstimate: withEstimate, nodesWithUsage: withUsage, basis: b.comparableNodes === 0 ? null : bases.size === 1 ? [...bases][0] : "mixed" }
  };
  const tKey = groupKeyTemplate(templateId);
  report.byTemplate = { [tKey]: groupOf(b.estimatedTokens, b.actualTokens, b.comparableNodes, targetTolerance) };
  report.byDialect = { [String(dialect ?? "deepseek")]: groupOf(b.estimatedTokens, b.actualTokens, b.comparableNodes, targetTolerance) };
  return report;
}

/**
 * 跨多次 run 的偏差汇总（按模板 / 方言 / 节点）。只统计 status="measured" 的可比节点（comparable=true）。
 */
export function aggregateTokenDeviation(reports) {
  const list = Array.isArray(reports) ? reports.filter((r) => r && r.enabled !== false && r.status === "measured" && Array.isArray(r.nodes)) : [];
  const targetTolerance = list.length > 0 && typeof list[0].targetTolerance === "number" ? list[0].targetTolerance : TOKEN_DEVIATION_TARGET;
  const total = { estimated: 0, actual: 0, count: 0 };
  const byTemplate = new Map();
  const byDialect = new Map();
  const nodes = new Map();
  for (const r of list) {
    for (const n of r.nodes) {
      if (!n.comparable) continue;
      const acc = (map, key) => {
        if (!map.has(key)) map.set(key, { estimated: 0, actual: 0, count: 0 });
        return map.get(key);
      };
      for (const a of [total, acc(byTemplate, groupKeyTemplate(r.templateId)), acc(byDialect, String(r.dialect ?? "deepseek")), acc(nodes, n.id)]) {
        a.estimated += n.estimatedPromptTokens;
        a.actual += n.actualComparedTokens;
        a.count += 1;
      }
    }
  }
  const out = (m) => Object.fromEntries([...m.entries()].map(([k, v]) => [k, groupOf(v.estimated, v.actual, v.count, targetTolerance)]));
  return {
    runs: list.length,
    targetTolerance,
    totals: groupOf(total.estimated, total.actual, total.count, targetTolerance),
    byTemplate: out(byTemplate),
    byDialect: out(byDialect),
    nodes: out(nodes)
  };
}

export const TOKEN_DEVIATION_INFO = Object.freeze({
  version: 1,
  formula: "(actual - estimated) / estimated；absDeviation = |deviation|；withinTarget = absDeviation <= targetTolerance（默认 0.2）",
  actualPreference: "优先 promptTokens（basis=prompt）；未上报时退回 usage.tokens（basis=total，含 completion，仅近似观察）"
});
