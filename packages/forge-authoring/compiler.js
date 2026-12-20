// 编译器（P1 → P3b）：intent → 方言编译产物（8 个内置 + 可注入自定义方言）。
// 管线：validateIR → 净化 intent → 注入契约核心 → 方言渲染 → 校验 → seal。
// 纯函数式：不联网、不调模型、不执行子进程；generatedAt 可由 options.now 注入以便确定性测试。

import { createHash } from "node:crypto";
import { validateIR } from "../core-contracts/validate.js";
import { isPlainObject } from "../core-contracts/schema-lite.js";
import { canonicalJson, contractCore, contractHash } from "./contract.js";
import { BUILTIN_DIALECT_IDS, loadDialects } from "./dialects/index.js";
import { sanitizeIntentText } from "./sanitize.js";
import { validateIntentShape } from "./lint.js";
import { flattenIR, hasBlockNodes } from "./flatten.js";

export const AUTHORING_VERSION = "1.0.0";
export const MAX_NEGATIVE_INSTRUCTIONS = 2;
export const TOKEN_ESTIMATOR = Object.freeze({
  id: "heuristic-cjk+ascii-v1",
  method: "ceil(cjkChars * 0.8 + otherChars / 4)；离线估算，偏差 ≤20% 的实测留到 P2"
});

const NEGATIVE_START =
  /^(?:不要|不得|禁止|严禁|不能|不可|不允许|避免|切勿|请勿|勿|别|never\b|do not\b|don't\b|avoid\b|must not\b|mustn't\b)/i;

/** 离线 token 估算（确定性）。 */
export function estimateTokens(text) {
  const s = typeof text === "string" ? text : "";
  const cjk = (s.match(/[\u3400-\u9fff\uf900-\ufaff]/g) ?? []).length;
  return Math.ceil(cjk * 0.8 + (s.length - cjk) / 4);
}

/** 把一段文本拆成句子（中英文终止符与换行）。导出供测试。 */
export function splitSentences(text) {
  return String(text)
    .split(/[。！？!?;\n；]+|(?<=\.)\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * 否定式指令计数：prohibitions 每条计 1；goal / context / constraints / acceptance 中以否定词开头的句子计 1。
 * contract.forbid 与方言外壳不计入本上限（契约硬边界）。
 */
export function countNegativeInstructions(intent, sanitized = null) {
  const src = sanitized ?? intent;
  let count = Array.isArray(src.prohibitions) ? src.prohibitions.filter((s) => s.trim().length > 0).length : 0;
  for (const key of ["goal", "context"]) {
    if (typeof src[key] === "string") {
      for (const sentence of splitSentences(src[key])) if (NEGATIVE_START.test(sentence)) count += 1;
    }
  }
  for (const key of ["constraints", "acceptance"]) {
    if (Array.isArray(src[key])) {
      for (const item of src[key]) for (const sentence of splitSentences(item)) if (NEGATIVE_START.test(sentence)) count += 1;
    }
  }
  return count;
}

function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function fillTitleTokens(lines, node) {
  return lines.map((line) =>
    line
      .replace(/\{\{title\}\}/g, () => String(node.label ?? node.id))
      .replace(/\{\{id\}\}/g, () => String(node.id))
  );
}

/**
 * 净化一个节点的 intent。返回 { sanitized, removed }，不修改入参。
 * removed: {field, index?, kind, matched}[]
 */
export function sanitizeIntent(intent) {
  const removed = [];
  const record = (field, index, result) => {
    for (const r of result.removed) removed.push({ field, ...(index !== undefined ? { index } : {}), kind: r.kind, matched: r.matched });
  };
  const goal = sanitizeIntentText(intent.goal ?? "");
  record("goal", undefined, goal);
  const out = { goal: goal.text.trim() };
  if (typeof intent.context === "string") {
    const ctx = sanitizeIntentText(intent.context);
    record("context", undefined, ctx);
    if (ctx.text.trim()) out.context = ctx.text.trim();
  }
  for (const key of ["constraints", "acceptance", "prohibitions"]) {
    if (!Array.isArray(intent[key])) continue;
    out[key] = intent[key].map((item, i) => {
      const r = sanitizeIntentText(item);
      record(key, i, r);
      return r.text.trim();
    }).filter((s) => s.length > 0);
  }
  return { sanitized: out, removed };
}

function renderPromptBody(dialect, sanitized) {
  const t = dialect.intentTitles;
  const lines = [`**${t.goal}**：${sanitized.goal}`];
  if (sanitized.context) lines.push("", `**${t.context}**：${sanitized.context}`);
  for (const key of ["constraints", "acceptance", "prohibitions"]) {
    if (Array.isArray(sanitized[key]) && sanitized[key].length > 0) {
      lines.push("", `**${t[key]}**：`);
      for (const item of sanitized[key]) lines.push(`- ${item}`);
    }
  }
  return lines;
}

function resolveNow(options) {
  if (options && options.now !== undefined) {
    const d = options.now instanceof Date ? options.now : new Date(options.now);
    if (Number.isNaN(d.getTime())) throw new TypeError("compile: options.now 不是合法时间");
    return d;
  }
  return new Date();
}

function extractContractBlock(prompt, dialect, canonical) {
  const open = dialect.blocks.contractOpen.join("\n");
  const close = dialect.blocks.contractClose.join("\n");
  const start = prompt.indexOf(open);
  if (start < 0) return { ok: false, reason: "找不到契约块起点标记" };
  const afterOpen = start + open.length;
  const end = prompt.indexOf(close, afterOpen);
  if (end < 0) return { ok: false, reason: "找不到契约块终点标记" };
  const extracted = prompt.slice(afterOpen, end).trim();
  if (extracted !== canonical) return { ok: false, reason: "契约块内容与 contractCore 的 canonical JSON 不一致", extracted };
  return { ok: true, extracted };
}

/** 编译到单个方言。返回 { ok, errors, warnings, artifact? }。 */
export function compile(ir, dialectId, options = {}) {
  const strict = options.strict === true;
  const errors = [];
  const warnings = [];
  const fail = () => ({ ok: false, errors, warnings });

  if (typeof dialectId !== "string" || dialectId.length === 0) {
    errors.push({ code: "FORGE_E_COMPILE_DIALECT_UNKNOWN", level: "error", path: "dialect", message: "必须指定方言 id" });
    return fail();
  }
  // ① 输入必须是合法 IR（通用校验，不启用 strict 的模板警告）。
  const validation = validateIR(ir);
  if (!validation.ok) {
    errors.push(...validation.errors);
    return fail();
  }
  // 三层抽象：block/coarse 节点在编译前展开为原子子图；契约哈希仍基于原始根 IR（含块边界的契约）。
  let compileIr = ir;
  if (hasBlockNodes(ir)) {
    const flat = flattenIR(ir);
    if (!flat.ok) { errors.push(...flat.errors); return fail(); }
    compileIr = flat.ir;
  }

  // ② 方言注册表。
  let registry;
  if (options.dialects !== undefined) {
    registry = options.dialects;
  } else {
    const loaded = loadDialects();
    if (!loaded.ok) {
      errors.push(...loaded.errors);
      return fail();
    }
    registry = loaded.dialects;
  }
  const dialect = registry[dialectId];
  if (!isPlainObject(dialect)) {
    errors.push({
      code: "FORGE_E_COMPILE_DIALECT_UNKNOWN",
      level: "error",
      path: "dialect",
      message: `方言 "${dialectId}" 未注册；内置方言：${BUILTIN_DIALECT_IDS.join(" / ")}（自定义方言须通过 loadCustomDialects / loadAllDialects 加载并传入 options.dialects）`
    });
    return fail();
  }

  const budgetTokens = Number(ir.contract?.budget?.tokens);
  const core = contractCore(ir);
  const canonical = canonicalJson(core);
  const hash = contractHash(ir);

  // ③ 净化 intent（逐节点）。
  const prepared = [];
  compileIr.nodes.forEach((node, index) => {
    if (node.intent === undefined) return;
    const shape = validateIntentShape(node);
    if (!shape.ok) {
      for (const msg of shape.errors) errors.push({ code: "FORGE_E_STRUCTURE", level: "error", path: `nodes[${index}].intent`, message: msg, nodeId: node.id });
      return;
    }
    const { sanitized, removed } = sanitizeIntent(node.intent);
    if (removed.length > 0) {
      warnings.push({
        code: "FORGE_W_COMPILE_SANITIZED",
        level: "warning",
        path: `nodes[${index}].intent`,
        nodeId: node.id,
        message: `净化器从节点 "${node.id}" 的 intent 中移除了 ${removed.length} 处角色扮演 / 模型名 / 方言标记 / 供应商技巧`
      });
    }
    if (!sanitized.goal) {
      errors.push({
        code: "FORGE_E_COMPILE_EMPTY_INTENT",
        level: "error",
        path: `nodes[${index}].intent.goal`,
        nodeId: node.id,
        message: `节点 "${node.id}" 的 intent.goal 经净化后为空，无法渲染`
      });
      return;
    }
    prepared.push({ node, index, sanitized, removed });
  });
  if (errors.length > 0) return fail();

  // ④ 否定式指令上限（逐节点）。
  for (const item of prepared) {
    const count = countNegativeInstructions(item.node.intent, item.sanitized);
    if (count > MAX_NEGATIVE_INSTRUCTIONS) {
      const extra = {
        nodeId: item.node.id,
        hint: "把可做可不做的禁止条目提升为 contract.forbid（契约硬边界，不计入上限），或把禁止改写为正面约束"
      };
      if (strict) {
        errors.push({
          code: "FORGE_E_COMPILE_NEGATIVE_LIMIT",
          level: "error",
          path: `nodes[${item.index}].intent`,
          ...extra,
          message: `节点 "${item.node.id}" 有 ${count} 条否定式指令，超过上限 ${MAX_NEGATIVE_INSTRUCTIONS}（strict）`
        });
      } else {
        warnings.push({
          code: "FORGE_W_COMPILE_NEGATIVE_LIMIT",
          level: "warning",
          path: `nodes[${item.index}].intent`,
          ...extra,
          message: `节点 "${item.node.id}" 有 ${count} 条否定式指令，超过上限 ${MAX_NEGATIVE_INSTRUCTIONS}`
        });
      }
    }
  }
  if (errors.length > 0) return fail();

  // ⑤ 方言渲染。
  const lines = [];
  lines.push(dialect.taskTitle, "", dialect.contractTitle, "");
  lines.push(...dialect.blocks.contractOpen, canonical, ...dialect.blocks.contractClose);
  lines.push("", dialect.rules.map((r) => `- ${r}`).join("\n"), "");
  const renderedNodes = [];
  for (const item of prepared) {
    const { node, index, sanitized } = item;
    lines.push(...fillTitleTokens(dialect.blocks.nodeOpen, node));
    if (dialect.blocks.promptOpen.length > 0) lines.push(...dialect.blocks.promptOpen);
    lines.push(...renderPromptBody(dialect, sanitized));
    if (dialect.blocks.promptClose.length > 0) lines.push(...dialect.blocks.promptClose);
    if (dialect.blocks.nodeClose.length > 0) lines.push(...dialect.blocks.nodeClose);
    lines.push("");

    // 单节点 prompt：节点自身片段（不含其它节点），用于给运行时按节点取用。
    const nodeLines = [
      ...fillTitleTokens(dialect.blocks.nodeOpen, node),
      ...(dialect.blocks.promptOpen.length > 0 ? dialect.blocks.promptOpen : []),
      ...renderPromptBody(dialect, sanitized),
      ...(dialect.blocks.promptClose.length > 0 ? dialect.blocks.promptClose : []),
      ...(dialect.blocks.nodeClose.length > 0 ? dialect.blocks.nodeClose : [])
    ];
    const nodePrompt = `${nodeLines.join("\n")}\n`;
    const nodeTokens = estimateTokens(nodePrompt);
    renderedNodes.push({
      id: node.id,
      kind: node.kind,
      label: node.label ?? node.id,
      tokenEstimate: nodeTokens,
      promptDigest: `sha256:${sha256Hex(nodePrompt)}`,
      prompt: nodePrompt
    });
    if (nodeTokens > budgetTokens) {
      errors.push({
        code: "FORGE_E_COMPILE_BUDGET_EXCEEDED",
        level: "error",
        path: `nodes[${index}].intent`,
        nodeId: node.id,
        message: `节点 "${node.id}" 的编译 prompt 估算 ${nodeTokens} tokens，超过契约预算 ${budgetTokens}`
      });
    }
  }
  lines.push(dialect.outputContractTitle, "", dialect.outputContract.map((r) => `- ${r}`).join("\n"));
  const prompt = `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;

  // ⑥ 校验：占位符、契约块抽取、预算、哈希自检。
  const leftover = [...new Set(prompt.match(/\{\{[^{}\n]{1,80}\}\}/g) ?? [])];
  for (const token of leftover) {
    errors.push({ code: "FORGE_E_COMPILE_UNRESOLVED_PLACEHOLDER", level: "error", path: "prompt", message: `渲染结果残留未解析占位符 ${token}` });
  }
  const extracted = extractContractBlock(prompt, dialect, canonical);
  if (!extracted.ok) {
    errors.push({ code: "FORGE_E_COMPILE_CONTRACT_MISMATCH", level: "error", path: "prompt", message: `契约块抽取校验失败：${extracted.reason}` });
  } else {
    const extractedHash = `sha256:${sha256Hex(extracted.extracted)}`;
    if (extractedHash !== hash) {
      errors.push({ code: "FORGE_E_COMPILE_CONTRACT_MISMATCH", level: "error", path: "prompt", message: `从产物抽出的契约块哈希 ${extractedHash} 与 IR 的 contractHash ${hash} 不一致` });
    }
  }
  const tokenEstimate = estimateTokens(prompt);
  if (tokenEstimate > budgetTokens) {
    errors.push({
      code: "FORGE_E_COMPILE_BUDGET_EXCEEDED",
      level: "error",
      path: "prompt",
      message: `方言 ${dialectId} 的整体产物估算 ${tokenEstimate} tokens，超过契约预算 ${budgetTokens}`
    });
  }
  if (errors.length > 0) return fail();

  const artifact = {
    schemaVersion: 1,
    kind: "dsh-spinner-compiled-prompt",
    generator: { name: "dsh-spinner", version: AUTHORING_VERSION },
    dialect: { id: dialect.id, label: dialect.label, targetModelFamily: dialect.targetModelFamily },
    targetModel: dialect.targetModelFamily,
    manifest: {
      id: ir.manifest.id,
      name: ir.manifest.name,
      version: ir.manifest.version,
      layer: ir.manifest.layer,
      ...(ir.manifest.description !== undefined ? { description: ir.manifest.description } : {})
    },
    contractHash: hash,
    contractSnapshot: core,
    canonicalContract: canonical,
    prompt,
    promptDigest: `sha256:${sha256Hex(prompt)}`,
    tokenEstimate,
    tokenEstimator: TOKEN_ESTIMATOR,
    nodes: renderedNodes,
    generatedAt: resolveNow(options).toISOString()
  };
  return { ok: true, errors: [], warnings, artifact };
}

/**
 * 编译全部注册方言（默认 8 个内置；传入 options.dialects 时含其中全部可用方言），要求所有产物 contractHash 相同、总量不超预算。
 * @returns {{ ok: boolean, errors: object[], warnings: object[], contractHash: string|null, artifacts: object[] }}
 */
export function compileAll(ir, options = {}) {
  const strict = options.strict === true;
  const now = resolveNow(options);
  const errors = [];
  const warnings = [];
  const validation = validateIR(ir);
  if (!validation.ok) return { ok: false, errors: validation.errors, warnings: [], contractHash: null, artifacts: [] };

  let registry;
  if (options.dialects !== undefined) {
    registry = options.dialects;
  } else {
    const loaded = loadDialects();
    if (!loaded.ok) return { ok: false, errors: loaded.errors, warnings: [], contractHash: null, artifacts: [] };
    registry = loaded.dialects;
  }

  const artifacts = [];
  const hashes = new Set();
  const ids = [...BUILTIN_DIALECT_IDS.filter((id) => Object.hasOwn(registry, id)), ...Object.keys(registry).filter((id) => !BUILTIN_DIALECT_IDS.includes(id)).sort()];
  for (const id of ids) {
    const res = compile(ir, id, { strict, dialects: registry, now });
    errors.push(...res.errors);
    warnings.push(...res.warnings);
    if (res.ok) {
      artifacts.push(res.artifact);
      hashes.add(res.artifact.contractHash);
    }
  }
  if (errors.length === 0) {
    if (hashes.size !== 1) {
      errors.push({ code: "FORGE_E_COMPILE_CONTRACT_MISMATCH", level: "error", path: "artifacts", message: "不同方言产物的 contractHash 不一致" });
    }
    const budget = Number(ir.contract?.budget?.tokens);
    const total = artifacts.reduce((sum, a) => sum + a.tokenEstimate, 0);
    if (total > budget) {
      errors.push({
        code: "FORGE_E_COMPILE_BUDGET_EXCEEDED",
        level: "error",
        path: "artifacts",
        message: `同一 IR 全部方言产物合计估算 ${total} tokens，超过契约预算 ${budget}`
      });
    }
  }
  const ok = errors.length === 0;
  return { ok, errors, warnings, contractHash: ok ? [...hashes][0] : null, artifacts: ok ? artifacts : [] };
}
