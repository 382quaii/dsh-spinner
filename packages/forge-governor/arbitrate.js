// arbitrate(request, rules?) —— 单规则版治理器（P0）。
// 确定性规则表 → 裁决；AI 只提案，不亲自执行裁决。
// 固定判定顺序（主规范 §3.2）：契约检查 → 硬边界（危险动作规则库）→ 软策略（P0 为空）→ 裁决。
// 本模块零依赖、无网络、无子进程；规则来自可审计的 JSON 数据文件，不在代码里硬编码。

import { readFileSync } from "node:fs";
import { explain } from "./explain.js";

export { explain };

const DEFAULT_RULES_URL = new URL("./rules/danger.json", import.meta.url);
const VERDICTS = new Set(["deny", "confirm"]);
const ALLOWED_FLAGS = /^[imsu]*$/;

let cachedRules = null;

/** 读取随包附带的第一套真实规则（危险动作规则库）。返回深拷贝，调用方改动不影响缓存。 */
export function loadDangerRules() {
  if (!cachedRules) {
    const doc = JSON.parse(readFileSync(DEFAULT_RULES_URL, "utf8"));
    cachedRules = doc.rules;
  }
  return structuredClone(cachedRules);
}

function compileRules(rules) {
  const list = Array.isArray(rules) ? rules : rules && Array.isArray(rules.rules) ? rules.rules : null;
  if (!list) throw new TypeError("arbitrate: rules 必须是规则数组，或带 rules 数组的规则库对象");
  return list.map((rule, index) => {
    if (!rule || typeof rule !== "object") throw new TypeError(`arbitrate: rules[${index}] 不是对象`);
    const { id, verdict, why, match } = rule;
    if (typeof id !== "string" || id === "") throw new TypeError(`arbitrate: rules[${index}] 缺少 id`);
    if (!VERDICTS.has(verdict)) throw new TypeError(`arbitrate: 规则 ${id} 的 verdict 必须是 deny 或 confirm`);
    if (typeof why !== "string" || why === "") throw new TypeError(`arbitrate: 规则 ${id} 缺少 why`);
    if (!match || typeof match !== "object") throw new TypeError(`arbitrate: 规则 ${id} 缺少 match`);
    let tools = null;
    if (match.tool !== undefined) {
      tools = (Array.isArray(match.tool) ? match.tool : [match.tool]).map((t) => String(t).toLowerCase());
    }
    let regex = null;
    if (match.pattern !== undefined) {
      const flags = match.flags ?? "";
      if (typeof flags !== "string" || !ALLOWED_FLAGS.test(flags)) {
        throw new TypeError(`arbitrate: 规则 ${id} 的 flags "${flags}" 不受支持（只允许 i/m/s/u，禁止 g/y 以免正则状态影响确定性）`);
      }
      try {
        regex = new RegExp(match.pattern, flags);
      } catch (err) {
        throw new TypeError(`arbitrate: 规则 ${id} 的正则无法编译：${err.message}`);
      }
      if (regex.test("")) regex.lastIndex = 0;
    }
    if (tools === null && regex === null) throw new TypeError(`arbitrate: 规则 ${id} 的 match 至少需要 tool 或 pattern`);
    return {
      id,
      title: typeof rule.title === "string" ? rule.title : "",
      verdict,
      why,
      tools,
      regex,
      unlockBy: Array.isArray(rule.unlockBy) ? rule.unlockBy.filter((s) => typeof s === "string") : [],
      alternatives: Array.isArray(rule.alternatives) ? rule.alternatives.filter((s) => typeof s === "string") : []
    };
  });
}

/** 从请求里收集用于正则匹配的文本：命令、目标路径、URL、参数…… */
function collectSubjects(request) {
  const parts = [];
  const push = (v) => {
    if (typeof v === "string") {
      if (v.trim() !== "") parts.push(v);
    } else if (Array.isArray(v)) {
      for (const item of v) push(item);
    }
  };
  push(request.command);
  push(request.target);
  push(request.url);
  push(request.endpoint);
  push(request.path);
  push(request.paths);
  push(request.args);
  push(request.files);
  return parts.join("\n");
}

function allow(why) {
  return {
    verdict: "allow",
    ruleId: null,
    ruleTitle: null,
    why,
    unlockBy: [],
    alternatives: [],
    matchedRules: []
  };
}

/**
 * @param {object} request 形如 { tool: "shell", command: "rm -rf /tmp/x" }；
 *                         也接受 target / url / args / paths 等文本字段参与匹配。
 * @param {object[]|{rules: object[]}} [rules] 省略时使用随包的 rules/danger.json。
 * @returns {{verdict: "allow"|"confirm"|"deny", ruleId: string|null, ruleTitle: string|null,
 *            why: string, unlockBy: string[], alternatives: string[], matchedRules: string[]}}
 */
export function arbitrate(request, rules) {
  const compiled = compileRules(rules === undefined ? loadDangerRules() : rules);

  // 第 1 步：契约检查 —— 请求本身是否可被判定
  if (!request || typeof request !== "object" || Array.isArray(request) || typeof request.tool !== "string" || request.tool.trim() === "") {
    return {
      verdict: "deny",
      ruleId: "CONTRACT_INVALID",
      ruleTitle: "请求契约不完整",
      why: "请求缺少必填的 tool 字段，无法进入规则判定（契约检查不通过时默认拒绝）",
      unlockBy: ["调用方补全 request.tool 后重新提交"],
      alternatives: [],
      matchedRules: []
    };
  }
  const tool = request.tool.trim().toLowerCase();
  const subjects = collectSubjects(request);

  // 第 2 步：硬边界 —— 危险动作规则库（按规则表声明顺序全部求值，取最强裁决）
  const hits = [];
  for (const rule of compiled) {
    if (rule.tools !== null && !rule.tools.includes(tool)) continue;
    if (rule.regex !== null && !rule.regex.test(subjects)) continue;
    hits.push(rule);
  }

  // 第 3 步：软策略 —— P0 单规则版不实现（契约测试 / 预算软约束等留给后续阶段），此处为空。

  // 第 4 步：裁决 —— deny 优先于 confirm；同级取规则表中先声明者。
  const matchedRules = [...new Set(hits.map((h) => h.id))];
  const denyHit = hits.find((h) => h.verdict === "deny");
  const confirmHit = hits.find((h) => h.verdict === "confirm");
  const chosen = denyHit ?? confirmHit;
  if (!chosen) {
    return allow("未命中危险动作规则库（rules/danger.json）中的任何 deny / confirm 规则");
  }
  return {
    verdict: chosen.verdict,
    ruleId: chosen.id,
    ruleTitle: chosen.title,
    why: chosen.why,
    unlockBy: [...chosen.unlockBy],
    alternatives: [...chosen.alternatives],
    matchedRules
  };
}

export default arbitrate;
