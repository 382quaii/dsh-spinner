// dsh-spinner 的 DSH Host 薄封装（P1.5 · Q7）。
// 只做三件事：把 validate / compile / project 暴露为 DSH 工具；不含 runtime、UI 面板、提示词分段或调度。
// 所有逻辑都在 packages/ 的纯库里；本文件只负责：工具 schema、输入解析（ir | file | template）、注册与释放。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateIR } from "../../packages/core-contracts/validate.js";
import { validateTemplate } from "../../packages/forge-authoring/validate-template.js";
import { compile, compileAll } from "../../packages/forge-authoring/compiler.js";
import { projectForm, projectTextDag, toMermaid, irDigest } from "../../packages/forge-authoring/projection.js";
import { contractHash } from "../../packages/forge-authoring/contract.js";
import { BUILTIN_DIALECT_IDS } from "../../packages/forge-authoring/dialects/index.js";
import { registerSpinnerRoutes } from "./ui.js";

const PLUGIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const PACKAGE_JSON = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, "package.json"), "utf8"));

/** Cordis/DSH 使用的插件名（package.json 的 name 也必须是 dsh-spinner，Host 才能按包名解析）。 */
export const name = "dsh-spinner";
/** 只依赖 tools 服务；没有 tools 就不注册任何东西，也不做其它副作用。 */
export const inject = ["tools"];
export const PLUGIN_VERSION = PACKAGE_JSON.version;
export const TOOL_NAMES = Object.freeze(["spinner_validate", "spinner_compile", "spinner_project"]);
export const STARTER_TEMPLATES = Object.freeze(["feature-slice", "repair-review-merge", "research-brief", "bug-fix", "code-review", "docs-refresh", "api-design", "release-notes"]);
export const PROJECT_FORMATS = Object.freeze(["form", "dag", "mermaid"]);

function toolResult(value) {
  return [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }];
}

function inputError(message, pathHint = "") {
  return { code: "SPINNER_E_INPUT", level: "error", path: pathHint, message };
}

function structureError(message) {
  return { code: "FORGE_E_STRUCTURE", level: "error", path: "", message };
}

function normalizeConfig(rawConfig = {}) {
  const c = rawConfig && typeof rawConfig === "object" ? rawConfig : {};
  return {
    root: typeof c.root === "string" && c.root.trim() ? c.root.trim() : "",
    templatesDir: typeof c.templatesDir === "string" && c.templatesDir.trim() ? c.templatesDir.trim() : path.join(PLUGIN_DIR, "templates")
  };
}

function candidateDirs(config, context) {
  const dirs = [];
  const push = (p) => {
    if (typeof p === "string" && p.trim() && !dirs.includes(p)) dirs.push(p);
  };
  push(process.cwd());
  push(config.root);
  push(context?.cwd);
  push(context?.workspaceDir);
  push(context?.workspace);
  push(context?.session?.cwd);
  return dirs;
}

/**
 * 解析工具输入来源：ir（内联对象或 JSON 字符串）、file（路径）、template（内置 starter 名）。
 * 恰好提供一个；返回 { ok, ir, source } 或 { ok:false, errors }。
 */
export function loadSource(args, config = normalizeConfig(), context = undefined) {
  const a = args && typeof args === "object" ? args : {};
  const provided = ["ir", "file", "template"].filter((k) => a[k] !== undefined && a[k] !== null && a[k] !== "");
  if (provided.length === 0) {
    return { ok: false, errors: [inputError("必须提供 ir、file、template 三者之一作为 IR 来源")] };
  }
  if (provided.length > 1) {
    return { ok: false, errors: [inputError(`ir、file、template 只能提供一个，实际提供了：${provided.join(", ")}`)] };
  }
  const kind = provided[0];

  if (kind === "template") {
    const raw = String(a.template ?? "");
    const wanted = raw.startsWith("tpl.") ? raw.slice(4) : raw;
    if (!STARTER_TEMPLATES.includes(wanted)) {
      return { ok: false, errors: [inputError(`未知的内置模板 "${raw}"；可用：${STARTER_TEMPLATES.join(" / ")}`, "template")] };
    }
    const file = path.join(config.templatesDir, `${wanted}.json`);
    try {
      const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
      try {
        return { ok: true, ir: JSON.parse(text), source: { type: "template", ref: `tpl.${wanted}` } };
      } catch (e) {
        return { ok: false, errors: [structureError(`模板 ${wanted}.json 不是合法的 JSON：${e.message}`)] };
      }
    } catch (e) {
      return { ok: false, errors: [inputError(`无法读取模板 ${wanted}.json（${config.templatesDir}）：${e.code ?? e.message}`, "template")] };
    }
  }

  if (kind === "ir") {
    let ir = a.ir;
    if (typeof ir === "string") {
      try {
        ir = JSON.parse(ir.replace(/^\uFEFF/, ""));
      } catch (e) {
        return { ok: false, errors: [structureError(`ir 不是合法的 JSON：${e.message}`)] };
      }
    }
    if (ir === null || typeof ir !== "object" || Array.isArray(ir)) {
      return { ok: false, errors: [structureError("ir 必须是 IR 对象（或 IR 的 JSON 字符串）")] };
    }
    return { ok: true, ir, source: { type: "inline", ref: "ir" } };
  }

  // kind === "file"
  const raw = String(a.file ?? "");
  if (!raw.trim()) return { ok: false, errors: [inputError("file 不能为空", "file")] };
  let resolved = null;
  if (path.isAbsolute(raw)) {
    if (fs.existsSync(raw)) resolved = raw;
  } else {
    for (const dir of candidateDirs(config, context)) {
      const p = path.resolve(dir, raw);
      if (fs.existsSync(p) && fs.statSync(p).isFile()) {
        resolved = p;
        break;
      }
    }
  }
  if (!resolved) {
    return {
      ok: false,
      errors: [inputError(`找不到 IR 文件 "${raw}"（相对路径在 ${candidateDirs(config, context).join("、") || "当前目录"} 下查找）`, "file")]
    };
  }
  let text;
  try {
    text = fs.readFileSync(resolved, "utf8");
  } catch (e) {
    return { ok: false, errors: [inputError(`无法读取文件 ${resolved}：${e.code ?? e.message}`, "file")] };
  }
  try {
    const ir = JSON.parse(text.replace(/^\uFEFF/, ""));
    return { ok: true, ir, source: { type: "file", ref: raw } };
  } catch (e) {
    return { ok: false, errors: [structureError(`文件 ${raw} 不是合法的 JSON：${e.message}`)] };
  }
}

function loadSourceOrError(args, config, context) {
  const loaded = loadSource(args, config, context);
  if (!loaded.ok) return { failed: { ok: false, errors: loaded.errors, warnings: [] } };
  return loaded;
}

function handleValidate(args, config, context) {
  const src = loadSourceOrError(args, config, context);
  if (src.failed) return src.failed;
  const gate = args.gate === true;
  const result = gate ? validateTemplate(src.ir) : validateIR(src.ir, { strict: args.strict === true });
  const out = { ok: result.ok, gate, source: src.source, errors: result.errors, warnings: result.warnings };
  if (result.ok) {
    try {
      out.contractHash = contractHash(src.ir);
      out.irDigest = irDigest(src.ir);
    } catch {
      // 展示用的摘要算不出来不影响校验结论
    }
  }
  return out;
}

function handleCompile(args, config, context) {
  const src = loadSourceOrError(args, config, context);
  if (src.failed) return src.failed;
  const warnings = [];
  if (args.gate === true) {
    const gate = validateTemplate(src.ir);
    warnings.push(...gate.warnings);
    if (!gate.ok) {
      return { ok: false, gate: true, source: src.source, errors: gate.errors, warnings, artifacts: [], contractHash: null };
    }
  }
  const options = { strict: args.strict === true };
  if (typeof args.now === "string" && args.now.trim()) options.now = args.now.trim();
  let res;
  if (typeof args.dialect === "string" && args.dialect.trim()) {
    const one = compile(src.ir, args.dialect.trim(), options);
    warnings.push(...one.warnings);
    res = {
      ok: one.ok,
      errors: one.errors,
      warnings,
      source: src.source,
      contractHash: one.ok ? one.artifact.contractHash : null,
      artifacts: one.ok ? [one.artifact] : []
    };
  } else {
    const all = compileAll(src.ir, options);
    warnings.push(...all.warnings);
    res = { ok: all.ok, errors: all.errors, warnings, source: src.source, contractHash: all.contractHash, artifacts: all.artifacts };
  }
  return res;
}

function handleProject(args, config, context) {
  const src = loadSourceOrError(args, config, context);
  if (src.failed) return src.failed;
  const format = args.format === undefined || args.format === null || args.format === "" ? "form" : String(args.format);
  if (!PROJECT_FORMATS.includes(format)) {
    return { ok: false, errors: [inputError(`未知的投影格式 "${format}"；只支持 ${PROJECT_FORMATS.join(" / ")}`, "format")], warnings: [] };
  }
  const validation = validateIR(src.ir);
  if (!validation.ok) return { ok: false, errors: validation.errors, warnings: validation.warnings };
  if (format === "form") {
    return { ok: true, format, source: src.source, warnings: validation.warnings, form: projectForm(src.ir) };
  }
  const text = format === "dag" ? projectTextDag(src.ir) : toMermaid(src.ir);
  return { ok: true, format, source: src.source, warnings: validation.warnings, text };
}

function sourceParameters() {
  return {
    ir: { type: "object", description: "Inline IR object (or a JSON string of the IR). Provide exactly one of ir / file / template." },
    file: { type: "string", description: "Path to an IR JSON file. Relative paths resolve against the working directory, config.root and the tool context cwd. Provide exactly one of ir / file / template." },
    template: { type: "string", enum: [...STARTER_TEMPLATES], description: "Built-in starter template name to load instead of passing an IR. Provide exactly one of ir / file / template." }
  };
}

function makeTool(nameValue, description, properties, config) {
  const required = Object.keys(properties).filter((k) => properties[k]?.required === true);
  const cleanProps = {};
  for (const [key, raw] of Object.entries(properties)) {
    const { required: _required, ...schema } = raw ?? {};
    cleanProps[key] = schema;
  }
  return {
    name: nameValue,
    description,
    parameters: { type: "object", properties: cleanProps, required, additionalProperties: false },
    output: { schema: { type: "string" }, render: (_args, value) => toolResult(value) },
    execute: async (args = {}, context) => {
      try {
        const a = args && typeof args === "object" ? args : {};
        let result;
        if (nameValue === "spinner_validate") result = handleValidate(a, config, context);
        else if (nameValue === "spinner_compile") result = handleCompile(a, config, context);
        else result = handleProject(a, config, context);
        return JSON.stringify(result);
      } catch (e) {
        return JSON.stringify({
          ok: false,
          errors: [{ code: "SPINNER_E_INTERNAL", level: "error", path: "", message: String(e && e.message ? e.message : e) }],
          warnings: []
        });
      }
    }
  };
}

/**
 * 构建三个 DSH 工具的完整定义（纯函数，便于测试）。execute 返回 JSON 字符串。
 * @param {object} rawConfig 可含 root（相对路径基准目录）、templatesDir（默认包内 templates/）
 */
export function createToolDefinitions(rawConfig = {}) {
  const config = normalizeConfig(rawConfig);
  return [
    makeTool(
      "spinner_validate",
      "Validate a dsh-spinner orchestration IR against the P0 contract layer (validateIR: schema, ports, bounds, loops, joins, deadlock, budget, bindings, depth). " +
        "With gate=true run the template gate (validateTemplate: coarse layer, contractTests with local deterministic assertions, weaknesses / forbid / acceptance / failure, intent pollution scan, at least one intent node). " +
        "Read-only. Provide exactly one source: ir (inline IR object), file (IR JSON path), or template (built-in starter: feature-slice | repair-review-merge | research-brief). " +
        'Returns {ok, gate, source, errors[], warnings[], contractHash?, irDigest?}. Errors carry FORGE_* codes, path and a Chinese message.',
      {
        ...sourceParameters(),
        gate: { type: "boolean", description: "true = run validateTemplate (template gate) instead of plain validateIR. Default false." },
        strict: { type: "boolean", description: "For plain validateIR only: pass strict=true to turn template-governance warnings into errors. Default false." }
      },
      config
    ),
    makeTool(
      "spinner_compile",
      "Compile a dsh-spinner IR into dialect prompt artifact(s): deepseek, claude, gpt, gemini, kimi, qwen, grok or generic. " +
        "The pipeline is validateIR -> sanitize intents (role-play / model names / vendor tricks / dialect markers removed) -> inject canonical contract core -> data-driven dialect render -> checks -> seal. " +
        "Deterministic, offline, no model call, no files written. Provide exactly one source: ir | file | template. " +
        "Options: dialect (omit = all eight built-ins; or one of deepseek / claude / gpt / gemini / kimi / qwen / grok / generic), gate=true to require validateTemplate first, strict=true to make negative-instruction over-limit an error, now (ISO timestamp; default current time) for reproducible generatedAt. " +
        'Returns {ok, source, contractHash, errors[], warnings[], artifacts[]}. Each artifact has {dialect:{id,...}, targetModel, contractHash, contractSnapshot, canonicalContract, prompt, promptDigest, tokenEstimate, nodes[{id,kind,label,prompt,tokenEstimate,promptDigest}], generatedAt}. ' +
        "The contract portion is identical across dialects; only the prompt shell differs.",
      {
        ...sourceParameters(),
        dialect: { type: "string", enum: [...BUILTIN_DIALECT_IDS], description: "Compile to this dialect only. Omit to compile all eight built-ins (deepseek, claude, gpt, gemini, kimi, qwen, grok, generic)." },
        gate: { type: "boolean", description: "true = run validateTemplate first and refuse to compile if the template gate fails. Default false." },
        strict: { type: "boolean", description: "true = negative-instruction over-limit is an error instead of a warning. Default false." },
        now: { type: "string", description: "Optional ISO timestamp used as generatedAt (for byte-identical reproducible output). Defaults to the current time." }
      },
      config
    ),
    makeTool(
      "spinner_project",
      "Read-only projection of a dsh-spinner IR into a human-readable shape. Never modifies the IR or any file. " +
        "formats: form = pure JSON for a form view (title, inputs, outputs, nodes with Chinese labels + internalName, edges, contract, irDigest); " +
        "dag = layered plain-text DAG (contract, layers, nodes, ports, branch conditions, join strategy, edges, loops, back-edges); " +
        "mermaid = Mermaid flowchart text (display only, not parsed back). Provide exactly one source: ir | file | template. " +
        'Returns {ok, format, source, warnings[], form?} or {ok, format, source, warnings[], text?}.',
      {
        ...sourceParameters(),
        format: { type: "string", enum: [...PROJECT_FORMATS], description: "Projection format: form (default), dag, or mermaid." }
      },
      config
    )
  ];
}

/**
 * DSH Host 插件入口。ctx 需要 tools 服务（inject = ['tools']）；所有注册都放在 ctx.effect 内，卸载时自动释放。
 */
export function apply(ctx, rawConfig = {}) {
  const config = normalizeConfig(rawConfig);
  const register = () => {
    const disposers = [];
    if (!ctx || !ctx.tools || typeof ctx.tools.register !== "function") {
      try {
        ctx?.logger?.warn?.("dsh-spinner: tools service unavailable; no spinner tools registered");
      } catch {
        // 日志失败不影响插件加载
      }
      return () => {};
    }
    for (const definition of createToolDefinitions(config)) {
      const d = ctx.tools.register(definition);
      if (typeof d === "function") disposers.push(d);
      else if (d && typeof d.dispose === "function") disposers.push(() => d.dispose());
    }
    try {
      ctx.logger?.info?.(`dsh-spinner: registered ${TOOL_NAMES.join(", ")} (v${PLUGIN_VERSION})`);
    } catch {
      // 忽略日志通道错误
    }
    return () => {
      for (const d of disposers.reverse()) {
        try {
          d();
        } catch {
          // 释放失败不阻断其它工具的释放
        }
      }
    };
  };
  if (typeof ctx?.effect === "function") {
    ctx.effect(() => register());
  } else {
    return register();
  }
  // P4：设置页的同源 API（挂到 DSH 既有 webServer；不可用只告警，不影响工具注册）。
  const wireUi = (scope) => {
    try {
      const routes = registerSpinnerRoutes(scope, { templatesDir: config.templatesDir });
      if (!routes.registered) {
        try { ctx?.logger?.warn?.(`dsh-spinner: UI routes unavailable (${routes.reason})`); } catch { /* ignore */ }
        return;
      }
      try { scope?.effect?.(() => routes.dispose, "dsh-spinner: ui routes"); } catch { /* ignore */ }
      try { ctx?.logger?.info?.(`dsh-spinner: UI API registered (${routes.paths.join(", ")})`); } catch { /* ignore */ }
    } catch (e) {
      try { ctx?.logger?.warn?.(`dsh-spinner: UI routes failed: ${e?.message ?? e}`); } catch { /* ignore */ }
    }
  };
  try {
    if (typeof ctx?.inject === "function") ctx.inject(["webServer"], wireUi);
    else if (ctx?.get?.("webServer")) wireUi(ctx);
  } catch (e) {
    try { ctx?.logger?.warn?.(`dsh-spinner: UI inject failed: ${e?.message ?? e}`); } catch { /* ignore */ }
  }
  return undefined;
}
