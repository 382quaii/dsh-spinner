// 方言污染扫描：模板 intent 里不允许出现角色扮演 / 模型名 / 方言标记 / 供应商技巧。
import { isPlainObject } from "../core-contracts/schema-lite.js";
import { scanText } from "./sanitize.js";

const INTENT_FIELDS = Object.freeze({
  goal: "string",
  context: "string",
  constraints: "array",
  acceptance: "array",
  prohibitions: "array"
});

/** 收集一个 IR 的所有 intent 文本： [{nodeId, field, index?, text}]。 */
export function collectIntentTexts(ir) {
  const out = [];
  const nodes = Array.isArray(ir?.nodes) ? ir.nodes : [];
  for (const node of nodes) {
    if (!isPlainObject(node) || !isPlainObject(node.intent)) continue;
    for (const [field, shape] of Object.entries(INTENT_FIELDS)) {
      const val = node.intent[field];
      if (shape === "string") {
        if (typeof val === "string") out.push({ nodeId: node.id, field, text: val });
      } else if (Array.isArray(val)) {
        val.forEach((text, index) => {
          if (typeof text === "string") out.push({ nodeId: node.id, field, index, text });
        });
      }
    }
  }
  return out;
}

/**
 * 扫描整个 IR 的 intent 污染。
 * @returns {{ ok: boolean, hits: {nodeId: string, field: string, index?: number, kind: string, matched: string}[] }}
 */
export function scanDialectPollution(ir) {
  const hits = [];
  for (const item of collectIntentTexts(ir)) {
    for (const h of scanText(item.text)) {
      hits.push({ nodeId: item.nodeId, field: item.field, ...(item.index !== undefined ? { index: item.index } : {}), kind: h.kind, matched: h.matched.trim() });
    }
  }
  return { ok: hits.length === 0, hits };
}

/** intent 结构校验（供 validateTemplate 使用）；返回 { ok, errors }。 */
export function validateIntentShape(node) {
  const errors = [];
  const intent = node?.intent;
  if (intent === undefined) return { ok: true, errors };
  if (!isPlainObject(intent)) return { ok: false, errors: [`intent 必须是对象`] };
  if (typeof intent.goal !== "string" || intent.goal.trim().length === 0) errors.push("intent.goal 必须是非空字符串");
  if (intent.context !== undefined && typeof intent.context !== "string") errors.push("intent.context 必须是字符串");
  for (const key of ["constraints", "acceptance", "prohibitions"]) {
    if (intent[key] !== undefined && (!Array.isArray(intent[key]) || !intent[key].every((s) => typeof s === "string" && s.trim().length > 0))) {
      errors.push(`intent.${key} 必须是非空字符串数组`);
    }
  }
  for (const key of Object.keys(intent)) {
    if (!(key in INTENT_FIELDS)) errors.push(`intent 含未知字段 ${key}`);
  }
  return { ok: errors.length === 0, errors };
}
