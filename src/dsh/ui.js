// dsh-spinner 设置页的 Host 侧（P4）+ 只读画布 API（P5a）：只读概览 / 预览投影与编译 / 读写 UI 偏好 / 画布视图与布局。
// 路由挂在 DSH 已有 webServer 上（同源 /api/spinner/*），不另起服务器；不读用户项目文件、不联网、不调模型。
// 参考 dsh-context 的「设置页」做法：偏好只存插件自己的存储；页面通过同源 API 读写。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateIR } from "../../packages/core-contracts/validate.js";
import { validateTemplate } from "../../packages/forge-authoring/validate-template.js";
import { compileAll } from "../../packages/forge-authoring/compiler.js";
import { projectForm, projectTextDag, toMermaid, irDigest } from "../../packages/forge-authoring/projection.js";
import { contractHash } from "../../packages/forge-authoring/contract.js";
import { BUILTIN_DIALECT_IDS, loadDialects } from "../../packages/forge-authoring/dialects/index.js";
import { loadCustomDialects, defaultCustomDialectDir } from "../../packages/forge-authoring/dialect-loader.js";
import { ORG_PATTERNS } from "../../packages/forge-org/index.js";
import { buildCanvasModel, portListFromSchema } from "../../packages/forge-canvas/index.js";
import {
  STARTER_TEMPLATE_IDS,
  DEFAULT_PREFERENCES,
  defaultPreferences,
  validatePreferencesPatch,
  readPreferences,
  writePreferences,
  preferencesFile,
  canvasLayoutsFile,
  readCanvasLayouts,
  writeCanvasLayouts,
  sanitizeLayoutPositions,
  canvasDraftsFile,
  readCanvasDrafts,
  writeCanvasDrafts,
  canvasBendsFile,
  readCanvasBends,
  writeCanvasBends,
  sanitizeWireBends
} from "./preferences.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_DIR = path.resolve(HERE, "..", "..");
const PACKAGE_JSON = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, "package.json"), "utf8"));
export const DEFAULT_TEMPLATES_DIR = path.join(PACKAGE_DIR, "templates");
export const SPINNER_TOOL_NAMES = Object.freeze(["spinner_validate", "spinner_compile", "spinner_project"]);

export const SPINNER_API = Object.freeze({
  overview: "/api/spinner/overview",
  preferences: "/api/spinner/preferences",
  preview: "/api/spinner/preview",
  canvas: "/api/spinner/canvas",
  canvasLayout: "/api/spinner/canvas-layout",
  canvasEdit: "/api/spinner/canvas-edit",
  canvasBends: "/api/spinner/canvas-bends"
});

/** 五种 org 模式的说明元数据（展示用；真实构造在 forge-org/patterns.js）。 */
export const ORG_PATTERN_INFO = Object.freeze({
  flat: { label: "扁平协作", fit: "简单并行任务", structure: "无汇报线，扇出后直接汇总", roles: ["main"], phases: [], judge: null, rework: { maxTimes: 2, backTo: "main" } },
  phased: { label: "阶段制", fit: "研究 / 证明 / 复杂修复", structure: "探索 → 构建 → 独立裁判 → 超限返工升级", roles: ["lead", "explorer", "builder", "judge"], phases: ["explore", "build", "judge"], judge: "judge", rework: { maxTimes: 2, backTo: "build" } },
  pair: { label: "结对互检", fit: "高风险小任务", structure: "主执行 + 独立审阅（只读裁判）互检", roles: ["main", "reviewer"], phases: ["work"], judge: "reviewer", rework: { maxTimes: 2, backTo: "main" } },
  "editor-review": { label: "编辑审阅", fit: "内容 / 文档 / 代码评审", structure: "生产者 → 独立编辑审阅 → 签发人签署", roles: ["producer", "editor", "signer"], phases: ["draft", "edit", "signoff"], judge: "editor", rework: { maxTimes: 2, backTo: "draft" } },
  council: { label: "议事会", fit: "选项选择 / 事实核查 / 评审", structure: "N 个独立成员投票 → council-v1 加权计票；平票交 human_gate", roles: ["chair", "member_1..N"], phases: ["vote"], judge: "chair", rework: { maxTimes: 2, backTo: "vote" } }
});

export const SPINNER_CAPABILITIES = Object.freeze([
  { id: "p0", title: "IR 契约与静态校验", detail: "validateIR：schema / 端口 / 边界 / 循环 / join / 死锁 / 预算 / 绑定 / 深度" },
  { id: "p1", title: "契约哈希 · 八方言编译 · 投影 · 模板", detail: "contractHash + compileAll（8 内置）+ form / dag / mermaid + 3 启动模板 + 模板门禁" },
  { id: "p1.5", title: "DSH 工具", detail: "spinner_validate · spinner_compile · spinner_project" },
  { id: "p2", title: "forge-runtime", detail: "调度器 / 检查点 / 预算 / human_gate / 暂停恢复单步重放 / auto-wire" },
  { id: "p3a", title: "join 输出映射 · tool / http 适配器", detail: "outputMapping 契约化与求值器；tool / http 适配器" },
  { id: "p3b", title: "八内置方言 · 自定义方言", detail: "deepseek / claude / gpt / gemini / kimi / qwen / grok / generic + 自定义方言目录加载" },
  { id: "p3c/p3d", title: "org 层五模式 · council-v1", detail: "flat / phased / pair / editor-review / council；裁判独立、返工升级、干预审计、权重计票" },
  { id: "p4", title: "设置页 · 工作台预览 · 偏好", detail: "设置页：概览 / 工作台（模板投影与提示词预览）/ 偏好设置 / 方言 / 模板 / 组织模式" },
  { id: "p5", title: "可视化画布 · 连线编辑", detail: "会话顶部「画布」标签：单轴 IDE 式分层、四向引脚、矢量形状、彩色正交导线、缩略图/图例筛选；P5c 连线草稿：引脚拖拽/点选增删连线、实时校验、撤销重做、恢复模板；模板文件不被覆盖" }
]);

function diag(code, pathStr, message, extra = {}) {
  return { code, path: pathStr, message, ...extra };
}

export function loadTemplateIr(templatesDir, templateId) {
  if (!STARTER_TEMPLATE_IDS.includes(templateId)) {
    return { ok: false, errors: [diag("SPINNER_E_INPUT", "template", `未知的内置模板 "${String(templateId)}"；可用：${STARTER_TEMPLATE_IDS.join(" / ")}`)] };
  }
  const file = path.join(templatesDir, `${templateId}.json`);
  try {
    const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
    return { ok: true, ir: JSON.parse(text) };
  } catch (e) {
    return { ok: false, errors: [diag("SPINNER_E_TEMPLATE_READ", "template", `无法读取模板 ${templateId}.json：${e?.code ?? e?.message ?? e}`)] };
  }
}

export function templateSummaries(templatesDir = DEFAULT_TEMPLATES_DIR) {
  const out = [];
  for (const id of STARTER_TEMPLATE_IDS) {
    const loaded = loadTemplateIr(templatesDir, id);
    if (!loaded.ok) {
      out.push({ id, ok: false, errors: loaded.errors });
      continue;
    }
    const ir = loaded.ir;
    const m = ir.manifest ?? {};
    const nodes = Array.isArray(ir.nodes) ? ir.nodes : [];
    const validation = validateIR(ir);
    const gate = validateTemplate(ir);
    out.push({
      id,
      ok: validation.ok,
      manifestId: m.id ?? null,
      name: m.name ?? id,
      description: m.description ?? "",
      layer: m.layer ?? null,
      version: m.version ?? null,
      tags: Array.isArray(m.tags) ? m.tags : [],
      nodeCount: nodes.length,
      edgeCount: Array.isArray(ir.edges) ? ir.edges.length : 0,
      loopCount: Array.isArray(ir.loops) ? ir.loops.length : 0,
      joinCount: nodes.filter((n) => n?.kind === "join").length,
      contractHash: contractHash(ir),
      irDigest: irDigest(ir),
      validationOk: validation.ok,
      errorCount: validation.errors.length,
      warningCount: validation.warnings.length,
      gateOk: gate.ok
    });
  }
  return out;
}

function dialectSummaries() {
  const loaded = loadDialects();
  return BUILTIN_DIALECT_IDS.map((id) => {
    const d = loaded.dialects?.[id];
    if (!d) return { id, label: id, targetModelFamily: id, description: "", tone: "", rules: [], outputContract: [] };
    return {
      id: d.id,
      label: d.label,
      targetModelFamily: d.targetModelFamily,
      description: d.description,
      tone: d.style?.tone ?? "",
      reasoningPolicy: d.style?.reasoningPolicy ?? "",
      outputFormat: d.style?.outputFormat ?? "",
      rules: Array.isArray(d.rules) ? d.rules : [],
      outputContract: Array.isArray(d.outputContract) ? d.outputContract : []
    };
  });
}

export function buildOverview({ templatesDir = DEFAULT_TEMPLATES_DIR, prefsFile } = {}) {
  const file = prefsFile ?? preferencesFile();
  const prefInfo = readPreferences(file);
  let templates = [];
  try {
    templates = templateSummaries(templatesDir);
  } catch (e) {
    templates = [];
  }
  let custom = { ok: true, dialects: {}, errors: [], fileCount: 0 };
  try {
    custom = loadCustomDialects();
  } catch (e) {
    custom = { ok: false, dialects: {}, errors: [diag("SPINNER_E_CUSTOM_DIALECTS", "customDialects", String(e?.message ?? e))], fileCount: 0 };
  }
  const customIds = Object.keys(custom.dialects ?? {}).sort();
  return {
    ok: true,
    plugin: {
      name: PACKAGE_JSON.name,
      version: PACKAGE_JSON.version,
      description: PACKAGE_JSON.description ?? "",
      tools: [...SPINNER_TOOL_NAMES],
      builtinDialects: [...BUILTIN_DIALECT_IDS],
      templates: [...STARTER_TEMPLATE_IDS]
    },
    preferences: prefInfo.preferences,
    preferencesMeta: { file, exists: prefInfo.exists, error: prefInfo.error, writable: true },
    dialects: dialectSummaries(),
    customDialects: {
      ok: custom.ok === true,
      dir: defaultCustomDialectDir(),
      count: customIds.length,
      ids: customIds,
      errors: (custom.errors ?? []).map((e) => ({ code: e.code, path: e.path, message: e.message }))
    },
    templates,
    orgPatterns: ORG_PATTERNS.map((id) => ({ id, ...(ORG_PATTERN_INFO[id] ?? { label: id, fit: "", structure: "", roles: [], phases: [], judge: null, rework: null }) })),
    capabilities: SPINNER_CAPABILITIES.map((c) => ({ ...c }))
  };
}

/** 预览：对内置模板做 validateIR / validateTemplate / 三投影 / 八方言编译，返回只读数据（不改任何文件）。 */
export function buildPreview({ template, dialect, strict, now, templatesDir = DEFAULT_TEMPLATES_DIR } = {}) {
  const errors = [];
  const requestedDialect = dialect === undefined || dialect === null || dialect === "" ? "deepseek" : dialect;
  if (typeof requestedDialect !== "string" || !BUILTIN_DIALECT_IDS.includes(requestedDialect)) {
    errors.push(diag("SPINNER_E_INPUT", "dialect", `未知方言 "${String(dialect)}"；可用：${BUILTIN_DIALECT_IDS.join(" / ")}`));
  }
  if (typeof template !== "string") errors.push(diag("SPINNER_E_INPUT", "template", "template 必须是模板 id 字符串（feature-slice / repair-review-merge / research-brief）"));
  if (errors.length > 0) return { ok: false, errors };
  const loaded = loadTemplateIr(templatesDir, template);
  if (!loaded.ok) return { ok: false, errors: loaded.errors };
  const ir = loaded.ir;
  const m = ir.manifest ?? {};
  const validation = validateIR(ir);
  let gate;
  try {
    gate = validateTemplate(ir);
  } catch (e) {
    gate = { ok: false, errors: [diag("SPINNER_E_GATE", "gate", String(e?.message ?? e))], warnings: [] };
  }
  let projections = { form: null, dag: null, mermaid: null };
  try {
    projections = { form: projectForm(ir), dag: projectTextDag(ir), mermaid: toMermaid(ir) };
  } catch (e) {
    projections.error = String(e?.message ?? e);
  }
  let compilation = null;
  if (validation.ok) {
    try {
      const compiled = compileAll(ir, { now: typeof now === "string" && now.trim() ? now : new Date().toISOString(), strict: strict === true });
      const artifacts = Array.isArray(compiled.artifacts) ? compiled.artifacts : [];
      const chosen = artifacts.find((a) => a.dialect?.id === requestedDialect) ?? null;
      compilation = {
        ok: compiled.ok === true,
        errors: compiled.errors ?? [],
        warnings: compiled.warnings ?? [],
        strict: strict === true,
        contractHash: compiled.contractHash ?? null,
        selectedDialect: requestedDialect,
        prompt: chosen?.prompt ?? null,
        promptDigest: chosen?.promptDigest ?? null,
        tokenEstimate: chosen?.tokenEstimate ?? null,
        targetModel: chosen?.targetModel ?? null,
        generatedAt: chosen?.generatedAt ?? null,
        dialectStats: artifacts.map((a) => ({ id: a.dialect?.id ?? "?", label: a.dialect?.label ?? "?", tokenEstimate: a.tokenEstimate ?? 0, promptLength: typeof a.prompt === "string" ? a.prompt.length : 0, promptDigest: a.promptDigest ?? null }))
      };
    } catch (e) {
      compilation = { ok: false, errors: [diag("SPINNER_E_COMPILE", "compile", String(e?.message ?? e))], warnings: [], strict: strict === true, selectedDialect: requestedDialect, prompt: null, dialectStats: [] };
    }
  }
  return {
    ok: true,
    template: { id: template, manifestId: m.id ?? null, name: m.name ?? template, description: m.description ?? "", layer: m.layer ?? null, version: m.version ?? null, tags: Array.isArray(m.tags) ? m.tags : [], formatVersion: ir.formatVersion ?? null },
    contractHash: contractHash(ir),
    irDigest: irDigest(ir),
    validation: { ok: validation.ok, errors: validation.errors ?? [], warnings: validation.warnings ?? [] },
    gate: { ok: gate.ok === true, errors: gate.errors ?? [], warnings: gate.warnings ?? [] },
    projections,
    compilation,
    generatedAt: new Date().toISOString()
  };
}

/**
 * 构造只读画布视图（P5a）：只对内置模板，不写 IR / 不改契约；可带已保存的节点坐标。
 * @returns {{ok:true, canvas:object, layoutMeta:object} | {ok:false, errors:object[]}}
 */
export function buildCanvas({ template, templatesDir = DEFAULT_TEMPLATES_DIR, layouts = undefined } = {}) {
  if (typeof template !== "string" || !STARTER_TEMPLATE_IDS.includes(template)) {
    return { ok: false, errors: [diag("SPINNER_E_INPUT", "template", `未知的内置模板 "${String(template)}"；可用：${STARTER_TEMPLATE_IDS.join(" / ")}`)] };
  }
  const loaded = loadTemplateIr(templatesDir, template);
  if (!loaded.ok) return { ok: false, errors: loaded.errors };
  const layout = layouts && typeof layouts === "object" ? layouts : {};
  const model = buildCanvasModel(loaded.ir, { layout: layout[template], templateId: template });
  return { ok: true, canvas: model, layoutMeta: { template, hasSavedLayout: Boolean(layout[template]) } };
}

export function createSpinnerApi(options = {}) {
  const templatesDir = options.templatesDir ?? DEFAULT_TEMPLATES_DIR;
  const file = options.preferencesFile ?? preferencesFile(options.env ?? process.env);
  const layoutsFile = options.layoutsFile ?? canvasLayoutsFile(options.env ?? process.env);
  const draftsFile = options.draftsFile ?? canvasDraftsFile(options.env ?? process.env);
  const bendsFile = options.bendsFile ?? canvasBendsFile(options.env ?? process.env);

  function updatePreferences(patch) {
    const check = validatePreferencesPatch(patch);
    if (!check.ok) return { ok: false, errors: check.errors };
    const current = readPreferences(file).preferences;
    try {
      const saved = writePreferences(file, { ...current, ...check.value });
      return { ok: true, preferences: saved };
    } catch (e) {
      return { ok: false, errors: [diag("SPINNER_E_PREF_IO", "preferences", `保存偏好失败：${e?.message ?? e}`)] };
    }
  }

  function resetPreferences() {
    try {
      const saved = writePreferences(file, defaultPreferences());
      return { ok: true, preferences: saved };
    } catch (e) {
      return { ok: false, errors: [diag("SPINNER_E_PREF_IO", "preferences", `重置偏好失败：${e?.message ?? e}`)] };
    }
  }

  function canvas(params = {}) {
    const template = params?.template;
    if (typeof template !== "string" || !STARTER_TEMPLATE_IDS.includes(template)) {
      return { ok: false, errors: [diag("SPINNER_E_INPUT", "template", `未知的内置模板 "${String(template)}"；可用：${STARTER_TEMPLATE_IDS.join(" / ")}`)] };
    }
    const loadedTemplate = loadTemplateIr(templatesDir, template);
    if (!loadedTemplate.ok) return { ok: false, errors: loadedTemplate.errors };
    const draftsRead = readCanvasDrafts(draftsFile);
    const draft = draftsRead.drafts[template];
    let ir = loadedTemplate.ir;
    let draftMeta = { exists: false, updatedAt: null, source: "template", error: draftsRead.error };
    if (draft && draft.ir) {
      ir = draft.ir;
      draftMeta = { exists: true, updatedAt: draft.updatedAt ?? null, source: "draft", error: draftsRead.error };
    }
    const saved = readCanvasLayouts(layoutsFile);
    const savedBends = readCanvasBends(bendsFile);
    const model = buildCanvasModel(ir, { layout: saved.layouts[template], templateId: template });
    return {
      ok: true,
      canvas: model,
      draftMeta,
      bends: savedBends.bends[template] || {},
      bendsMeta: { template, exists: savedBends.exists, error: savedBends.error },
      layoutMeta: { template, file: layoutsFile, exists: saved.exists, error: saved.error, hasSavedLayout: Boolean(saved.layouts[template]) }
    };
  }

  /** P5c-2：手动转折点（只存视图元数据；系统自动转角不落盘、不显示白点）。 */
  function updateCanvasBends(body = {}) {
    const template = body?.template;
    if (typeof template !== "string" || !STARTER_TEMPLATE_IDS.includes(template)) {
      return { ok: false, errors: [diag("SPINNER_E_INPUT", "template", `未知的内置模板 "${String(template)}"；可用：${STARTER_TEMPLATE_IDS.join(" / ")}`)] };
    }
    const op = body?.op;
    const all = { ...readCanvasBends(bendsFile).bends };
    const current = { ...(all[template] || {}) };
    if (op === "clear") {
      delete all[template];
    } else if (op === "set") {
      const edgeId = body.edgeId;
      if (typeof edgeId !== "string" || !edgeId) return { ok: false, errors: [diag("SPINNER_E_INPUT", "edgeId", "需要 edgeId 字符串")] };
      if (!Array.isArray(body.points)) return { ok: false, errors: [diag("SPINNER_E_INPUT", "points", "points 必须是 [{x,y},...] 数组")] };
      const clean = sanitizeWireBends({ [edgeId]: body.points })[edgeId] || [];
      if (clean.length === 0 && body.points.length > 0) return { ok: false, errors: [diag("SPINNER_E_INPUT", "points", "points 里没有合法的有限数字坐标")] };
      if (clean.length === 0) delete current[edgeId]; else current[edgeId] = clean;
      if (Object.keys(current).length > 0) all[template] = current; else delete all[template];
    } else if (op === "remove") {
      const edgeId = body.edgeId;
      if (typeof edgeId !== "string" || !edgeId) return { ok: false, errors: [diag("SPINNER_E_INPUT", "edgeId", "需要 edgeId 字符串")] };
      delete current[edgeId];
      if (Object.keys(current).length > 0) all[template] = current; else delete all[template];
    } else {
      return { ok: false, errors: [diag("SPINNER_E_INPUT", "op", "op 必须是 set / remove / clear")] };
    }
    try {
      writeCanvasBends(bendsFile, all);
    } catch (e) {
      return { ok: false, errors: [diag("SPINNER_E_BENDS_IO", "bends", `保存手动转折点失败：${e?.message ?? e}`)] };
    }
    return { ok: true, template, bends: all[template] || {} };
  }

  /** P5c：编辑连线草稿（add-edge / remove-edge / set-edges 撤销用 / reset 恢复模板）。只写 canvas-drafts.json，绝不改 templates/*.json。 */
  function editCanvas(body = {}) {
    const template = body?.template;
    const badTemplate = { ok: false, errors: [diag("SPINNER_E_INPUT", "template", `未知的内置模板 "${String(template)}"；可用：${STARTER_TEMPLATE_IDS.join(" / ")}`)] };
    if (typeof template !== "string" || !STARTER_TEMPLATE_IDS.includes(template)) return badTemplate;
    const op = body?.op;
    const editErr = (path, message) => ({ ok: false, errors: [diag("SPINNER_E_EDIT", path, message)] });
    if (!op || typeof op !== "object" || Array.isArray(op)) return editErr("op", "op 必须是 {type:'add-edge'|'remove-edge'|'set-edges'|'reset', ...}");
    const templatesRead = loadTemplateIr(templatesDir, template);
    if (!templatesRead.ok) return templatesRead;
    const draftsRead = readCanvasDrafts(draftsFile);
    const all = { ...draftsRead.drafts };
    const savedLayouts = readCanvasLayouts(layoutsFile).layouts;
    const freshModel = () => buildCanvasModel(templatesRead.ir, { layout: savedLayouts[template], templateId: template });
    if (op.type === "reset") {
      delete all[template];
      try {
        writeCanvasDrafts(draftsFile, all);
      } catch (e) {
        return { ok: false, errors: [diag("SPINNER_E_DRAFT_IO", "draft", `清除连线草稿失败：${e?.message ?? e}`)] };
      }
      return { ok: true, canvas: freshModel(), draftMeta: { exists: false, updatedAt: null, source: "template", error: null }, edit: { type: "reset" } };
    }
    const baseDraft = draftsRead.drafts[template];
    const ir = baseDraft && baseDraft.ir ? JSON.parse(JSON.stringify(baseDraft.ir)) : JSON.parse(JSON.stringify(templatesRead.ir));
    if (!Array.isArray(ir.edges)) ir.edges = [];
    let edit = { type: op.type };
    if (op.type === "add-edge") {
      const from = op.from;
      const to = op.to;
      if (!from || !to || typeof from.node !== "string" || typeof from.port !== "string" || typeof to.node !== "string" || typeof to.port !== "string") return editErr("op", "add-edge 需要 from:{node,port} 与 to:{node,port}");
      const src = ir.nodes.find((n) => n.id === from.node);
      const dst = ir.nodes.find((n) => n.id === to.node);
      if (!src) return editErr("from.node", `源节点 "${from.node}" 不存在`);
      if (!dst) return editErr("to.node", `目标节点 "${to.node}" 不存在`);
      if (src.id === dst.id) return editErr("to.node", "不能把连线连到同一节点");
      const outPort = portListFromSchema(src.schema?.output).find((p) => p.name === from.port);
      const inPort = portListFromSchema(dst.schema?.input).find((p) => p.name === to.port);
      if (!outPort) return editErr("from.port", `源节点 "${from.node}" 没有输出端口 "${from.port}"`);
      if (!inPort) return editErr("to.port", `目标节点 "${to.node}" 没有输入端口 "${to.port}"`);
      if (ir.edges.some((e) => e.from?.node === from.node && e.from?.port === from.port && e.to?.node === to.node && e.to?.port === to.port)) {
        return editErr("op", `已存在相同连线 ${from.node}.${from.port} → ${to.node}.${to.port}`);
      }
      const usedIds = new Set(ir.edges.map((e) => e.id));
      let n = 1;
      while (usedIds.has(`e-ui-${n}`)) n += 1;
      const id = `e-ui-${n}`;
      const isControl = src.kind === "branch";
      const edge = {
        id,
        from: { node: from.node, port: from.port },
        to: { node: to.node, port: to.port },
        kind: isControl ? "control" : "data",
        data: { type: isControl ? "control" : (outPort.type || "any") }
      };
      ir.edges.push(edge);
      edit = { type: "add-edge", edgeId: id, edge };
    } else if (op.type === "remove-edge") {
      if (typeof op.edgeId !== "string") return editErr("edgeId", "remove-edge 需要 edgeId 字符串");
      const idx = ir.edges.findIndex((e) => e.id === op.edgeId);
      if (idx < 0) return editErr("edgeId", `连线 "${op.edgeId}" 不存在`);
      const removed = ir.edges.splice(idx, 1)[0];
      edit = { type: "remove-edge", edgeId: op.edgeId, removed };
    } else if (op.type === "set-edges") {
      if (!Array.isArray(op.edges)) return editErr("edges", "set-edges 需要 edges 数组");
      const ids = new Set();
      for (const e of op.edges) {
        if (!e || typeof e !== "object" || Array.isArray(e) || typeof e.id !== "string" || !e.id) return editErr("edges", "每条边必须是带非空 id 的对象");
        if (ids.has(e.id)) return editErr("edges", `边 id 重复：${e.id}`);
        ids.add(e.id);
        if (!e.from || !e.to || typeof e.from.node !== "string" || typeof e.to.node !== "string" || typeof e.from.port !== "string" || typeof e.to.port !== "string") return editErr("edges", `边 ${e.id} 缺少 from/to 端口`);
        if (typeof e.kind !== "string" || !e.data || typeof e.data.type !== "string" || !e.data.type) return editErr("edges", `边 ${e.id} 必须声明 kind 与 data.type`);
      }
      ir.edges = JSON.parse(JSON.stringify(op.edges));
      edit = { type: "set-edges", count: ir.edges.length };
    } else {
      return editErr("op.type", `未知编辑操作 "${String(op.type)}"；支持 add-edge / remove-edge / set-edges / reset`);
    }
    const stamp = new Date().toISOString();
    all[template] = { ir, updatedAt: stamp };
    try {
      writeCanvasDrafts(draftsFile, all);
    } catch (e) {
      return { ok: false, errors: [diag("SPINNER_E_DRAFT_IO", "draft", `保存连线草稿失败：${e?.message ?? e}`)] };
    }
    const model = buildCanvasModel(ir, { layout: savedLayouts[template], templateId: template });
    return {
      ok: true,
      canvas: model,
      draftMeta: { exists: true, updatedAt: stamp, source: "draft", error: null },
      edit
    };
  }

  /** 保存 / 清除某个模板的节点坐标（仅视图状态；不写 IR、不影响契约哈希）。 */
  function updateCanvasLayout(body = {}) {
    const template = body?.template;
    if (typeof template !== "string" || !STARTER_TEMPLATE_IDS.includes(template)) {
      return { ok: false, errors: [diag("SPINNER_E_INPUT", "template", `未知的内置模板 "${String(template)}"；可用：${STARTER_TEMPLATE_IDS.join(" / ")}`)] };
    }
    const current = readCanvasLayouts(layoutsFile);
    const next = { ...current.layouts };
    if (body.clear === true) {
      delete next[template];
    } else {
      if (!body.positions || typeof body.positions !== "object" || Array.isArray(body.positions)) {
        return { ok: false, errors: [diag("SPINNER_E_INPUT", "positions", "positions 必须是 {nodeId:{x,y}} 对象；或用 {clear:true} 清除")] };
      }
      const clean = sanitizeLayoutPositions(body.positions);
      if (Object.keys(clean).length === 0) return { ok: false, errors: [diag("SPINNER_E_INPUT", "positions", "positions 里没有合法的有限数字坐标")] };
      next[template] = clean;
    }
    try {
      const layouts = writeCanvasLayouts(layoutsFile, next);
      return { ok: true, template, cleared: body.clear === true, layouts, positions: layouts[template] ?? null };
    } catch (e) {
      return { ok: false, errors: [diag("SPINNER_E_LAYOUT_IO", "layout", `保存画布布局失败：${e?.message ?? e}`)] };
    }
  }

  return {
    preferenceFile: file,
    layoutsFile,
    draftsFile,
    bendsFile,
    templatesDir,
    overview: () => buildOverview({ templatesDir, prefsFile: file }),
    updatePreferences,
    resetPreferences,
    preview: (params = {}) => buildPreview({ ...params, templatesDir }),
    canvas,
    updateCanvasLayout,
    editCanvas,
    updateCanvasBends
  };
}

function sendJson(res, status, body, headOnly = false) {
  const text = JSON.stringify(body);
  const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "content-length": Buffer.byteLength(text) };
  if (typeof res.writeHead === "function") res.writeHead(status, headers);
  if (typeof res.end === "function") res.end(headOnly ? undefined : text);
}

async function readJsonBody(req, limit = 256 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("request body too large"), { status: 413, code: "SPINNER_E_BODY_TOO_LARGE" });
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("request body is not valid JSON"), { status: 400, code: "SPINNER_E_BODY_JSON" });
  }
}

/** 构造五个同源路由（纯函数，便于测试直接调用 handler）。 */
export function createSpinnerRoutes(api) {
  const json = (handler, allowed) => async (req, res) => {
    const method = String(req?.method ?? "GET").toUpperCase();
    const headOnly = method === "HEAD";
    try {
      if (!allowed.includes(method) && !(headOnly && allowed.includes("GET"))) {
        sendJson(res, 405, { ok: false, errors: [diag("SPINNER_E_METHOD", "", `use ${allowed.join("/")}`)] });
        return;
      }
      const result = await handler(req, method);
      const status = typeof result?.status === "number" ? result.status : result?.ok === false ? 400 : 200;
      sendJson(res, status, result?.body ?? result, headOnly);
    } catch (e) {
      const status = Number.isInteger(e?.status) ? e.status : 500;
      sendJson(res, status, { ok: false, errors: [diag(typeof e?.code === "string" ? e.code : "SPINNER_E_INTERNAL", "", String(e?.message ?? e))] });
    }
  };

  const overview = json(async () => api.overview(), ["GET", "HEAD"]);
  const preferences = json(async (req) => {
    const body = await readJsonBody(req);
    if (body && typeof body === "object" && body.reset === true) return api.resetPreferences();
    const patch = body && typeof body === "object" ? body.patch : undefined;
    if (patch === undefined) return { ok: false, errors: [diag("SPINNER_E_INPUT", "patch", "请求体应为 {patch:{...}} 或 {reset:true}")] };
    return api.updatePreferences(patch);
  }, ["POST"]);
  const preview = json(async (req) => {
    const body = await readJsonBody(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, errors: [diag("SPINNER_E_INPUT", "", "请求体必须是 JSON 对象")] };
    if (body.strict !== undefined && typeof body.strict !== "boolean") return { ok: false, errors: [diag("SPINNER_E_INPUT", "strict", "strict 必须是布尔值")] };
    if (body.now !== undefined && typeof body.now !== "string") return { ok: false, errors: [diag("SPINNER_E_INPUT", "now", "now 必须是 ISO 时间字符串")] };
    return api.preview({ template: body.template, dialect: body.dialect, strict: body.strict, now: body.now });
  }, ["POST"]);
  const canvas = json(async (req) => {
    const body = await readJsonBody(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, errors: [diag("SPINNER_E_INPUT", "", "请求体必须是 JSON 对象")] };
    return api.canvas({ template: body.template });
  }, ["POST"]);
  const canvasLayout = json(async (req) => {
    const body = await readJsonBody(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, errors: [diag("SPINNER_E_INPUT", "", "请求体必须是 JSON 对象")] };
    return api.updateCanvasLayout(body);
  }, ["POST"]);
  const canvasEdit = json(async (req) => {
    const body = await readJsonBody(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, errors: [diag("SPINNER_E_INPUT", "", "请求体必须是 JSON 对象")] };
    return api.editCanvas({ template: body.template, op: body.op });
  }, ["POST"]);
  const canvasBends = json(async (req) => {
    const body = await readJsonBody(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, errors: [diag("SPINNER_E_INPUT", "", "请求体必须是 JSON 对象")] };
    return api.updateCanvasBends({ template: body.template, op: body.op, edgeId: body.edgeId, points: body.points });
  }, ["POST"]);

  return [
    { kind: "exact", path: SPINNER_API.overview, handler: overview },
    { kind: "exact", path: SPINNER_API.preferences, handler: preferences },
    { kind: "exact", path: SPINNER_API.preview, handler: preview },
    { kind: "exact", path: SPINNER_API.canvas, handler: canvas },
    { kind: "exact", path: SPINNER_API.canvasLayout, handler: canvasLayout },
    { kind: "exact", path: SPINNER_API.canvasEdit, handler: canvasEdit },
    { kind: "exact", path: SPINNER_API.canvasBends, handler: canvasBends }
  ];
}

/** 在 DSH 的 webServer 上注册路由；返回 {registered, paths, api, dispose}。 */
export function registerSpinnerRoutes(ctx, options = {}) {
  const webServer = ctx?.get?.("webServer") ?? ctx?.webServer ?? null;
  if (!webServer || typeof webServer.register !== "function") {
    return { registered: false, reason: "webServer service unavailable", paths: [], dispose: () => {} };
  }
  const api = options.api ?? createSpinnerApi(options);
  const routes = createSpinnerRoutes(api);
  const disposers = [];
  try {
    for (const route of routes) {
      const d = webServer.register(route);
      if (typeof d === "function") disposers.push(d);
      else if (d && typeof d.dispose === "function") disposers.push(() => d.dispose());
    }
  } catch (e) {
    for (const d of disposers.reverse()) { try { d(); } catch { /* ignore */ } }
    return { registered: false, reason: `route register failed: ${e?.message ?? e}`, paths: [], dispose: () => {} };
  }
  return {
    registered: true,
    paths: routes.map((r) => r.path),
    api,
    dispose: () => {
      for (const d of disposers.reverse()) { try { d(); } catch { /* ignore */ } }
    }
  };
}
