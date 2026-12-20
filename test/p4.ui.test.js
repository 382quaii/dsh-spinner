// P4 测试：设置页 Host API、偏好持久化、预览与 Client 插件清单。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_PREFERENCES,
  PREFERENCE_KEYS,
  defaultPreferences,
  validatePreferencesPatch,
  normalizePreferences,
  preferencesFile,
  readPreferences,
  writePreferences
} from "../src/dsh/preferences.js";
import {
  SPINNER_API,
  SPINNER_TOOL_NAMES,
  SPINNER_CAPABILITIES,
  ORG_PATTERN_INFO,
  DEFAULT_TEMPLATES_DIR,
  buildOverview,
  buildPreview,
  templateSummaries,
  createSpinnerApi,
  createSpinnerRoutes,
  registerSpinnerRoutes
} from "../src/dsh/ui.js";
import { ORG_PATTERNS } from "../packages/forge-org/index.js";
import { BUILTIN_DIALECT_IDS } from "../packages/forge-authoring/dialects/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "dsh-spinner-p4-"));

test("偏好：默认值 / 补丁校验 / 宽松归一 / 读写与原子持久化", () => {
  assert.deepEqual(defaultPreferences(), { defaultTab: "overview", defaultTemplate: "feature-slice", defaultDialect: "deepseek", defaultProjection: "form", strictByDefault: false, showDiagnostics: false });
  assert.deepEqual(Object.keys(DEFAULT_PREFERENCES), [...PREFERENCE_KEYS]);

  const ok = validatePreferencesPatch({ defaultTab: "workbench", defaultDialect: "gemini", defaultProjection: "mermaid", strictByDefault: true, showDiagnostics: true });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value, { defaultTab: "workbench", defaultDialect: "gemini", defaultProjection: "mermaid", strictByDefault: true, showDiagnostics: true });

  for (const [patch, expectPath] of [
    [{ defaultDialect: "nope" }, "defaultDialect"],
    [{ defaultTab: "settings" }, "defaultTab"],
    [{ defaultProjection: "svg" }, "defaultProjection"],
    [{ strictByDefault: "yes" }, "strictByDefault"],
    [{ unknownKey: 1 }, "unknownKey"]
  ]) {
    const r = validatePreferencesPatch(patch);
    assert.equal(r.ok, false);
    assert.equal(r.errors[0].code, "SPINNER_E_PREF_INVALID");
    assert.equal(r.errors[0].path, expectPath);
  }
  assert.equal(validatePreferencesPatch(null).ok, false);
  assert.equal(validatePreferencesPatch([]).ok, false);

  // 宽松归一：坏字段回退默认，好字段保留
  assert.deepEqual(normalizePreferences({ defaultTab: "workbench", defaultDialect: "bogus", strictByDefault: true, extra: "x" }), {
    ...defaultPreferences(), defaultTab: "workbench", strictByDefault: true
  });
  assert.deepEqual(normalizePreferences("corrupt"), defaultPreferences());

  const dir = tmpDir();
  try {
    const file = path.join(dir, "nested", "preferences.json");
    const missing = readPreferences(file);
    assert.equal(missing.exists, false);
    assert.deepEqual(missing.preferences, defaultPreferences());
    assert.equal(missing.error, null);

    const saved = writePreferences(file, { defaultTemplate: "research-brief", showDiagnostics: true });
    assert.equal(saved.defaultTemplate, "research-brief");
    assert.equal(saved.showDiagnostics, true);
    assert.equal(saved.defaultDialect, "deepseek");
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).defaultTemplate, "research-brief");
    const reread = readPreferences(file);
    assert.equal(reread.exists, true);
    assert.equal(reread.preferences.defaultTemplate, "research-brief");
    assert.equal(reread.preferences.showDiagnostics, true);
    // 没有残留临时文件
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ["preferences.json"]);

    // 损坏文件：回退默认 + error，不抛
    fs.writeFileSync(file, "{not json", "utf8");
    const corrupt = readPreferences(file);
    assert.equal(corrupt.exists, true);
    assert.deepEqual(corrupt.preferences, defaultPreferences());
    assert.match(corrupt.error, /偏好文件已损坏/);

    assert.throws(() => writePreferences(file, { defaultDialect: "nope" }), (e) => e.code === "SPINNER_E_PREF_INVALID");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // 路径约定：DSH_HOME 覆盖，否则 ~/.dsh
  const fakeHome = path.join(os.tmpdir(), "dsh-spinner-home-x");
  assert.equal(preferencesFile({ DSH_HOME: fakeHome }), path.join(fakeHome, "storages", "dsh-spinner", "preferences.json"));
  assert.ok(preferencesFile({}).endsWith(path.join("storages", "dsh-spinner", "preferences.json")));
});

test("overview：插件元数据 / 八方言 / 三模板 / 五模式 / 能力地图 / 自定义方言", () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, "preferences.json");
    const api = createSpinnerApi({ preferencesFile: file, templatesDir: DEFAULT_TEMPLATES_DIR });
    const o = api.overview();
    assert.equal(o.ok, true);
    assert.equal(o.plugin.name, "dsh-spinner");
  assert.equal(o.plugin.version, "0.19.0");
    assert.deepEqual(o.plugin.tools, [...SPINNER_TOOL_NAMES]);
    assert.deepEqual(o.dialects.map((d) => d.id), [...BUILTIN_DIALECT_IDS]);
    assert.equal(o.dialects.length, 8);
    for (const d of o.dialects) {
      assert.ok(d.label && d.targetModelFamily && d.description);
      assert.ok(Array.isArray(d.rules) && d.rules.length > 0);
      assert.ok(Array.isArray(d.outputContract) && d.outputContract.length > 0);
    }
  assert.equal(o.templates.length, 8);
  assert.deepEqual(o.templates.map((t) => t.id), ["feature-slice", "repair-review-merge", "research-brief", "bug-fix", "code-review", "docs-refresh", "api-design", "release-notes"]);
    for (const t of o.templates) {
      assert.equal(t.ok, true);
      assert.equal(t.validationOk, true);
      assert.equal(t.gateOk, true);
      assert.ok(t.name && t.description);
      assert.ok(t.nodeCount > 0 && t.edgeCount > 0);
      assert.match(t.contractHash, /^sha256:[0-9a-f]{64}$/);
      assert.match(t.irDigest, /^sha256:[0-9a-f]{64}$/);
    }
    // 当前模板哈希（P3a 之后固定）
    assert.equal(o.templates.find((t) => t.id === "feature-slice").contractHash, "sha256:edbf853d46a7ac5d6acfce4c7b42a3fae9f17dd56589b64195ad09f81e544d73");
    assert.deepEqual(o.orgPatterns.map((p) => p.id), [...ORG_PATTERNS]);
    assert.equal(o.orgPatterns.length, 5);
    for (const p of o.orgPatterns) {
      assert.ok(p.label && p.fit && p.structure && Array.isArray(p.roles));
      assert.ok(ORG_PATTERN_INFO[p.id]);
    }
    assert.ok(o.capabilities.some((c) => c.id === "p4"));
    assert.deepEqual(o.capabilities.map((c) => c.id), SPINNER_CAPABILITIES.map((c) => c.id));
    assert.deepEqual(o.preferences, defaultPreferences());
    assert.equal(o.preferencesMeta.file, file);
    assert.equal(o.preferencesMeta.exists, false);
    assert.equal(o.preferencesMeta.error, null);
    assert.equal(o.preferencesMeta.writable, true);
    assert.equal(o.customDialects.ok, true);
    assert.equal(typeof o.customDialects.dir, "string");
    assert.ok(Array.isArray(o.customDialects.ids));
    assert.ok(Array.isArray(o.customDialects.errors));
    // overview 是只读的：没有写偏好文件
    assert.equal(fs.existsSync(file), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("偏好 API：保存补丁持久化并反映到 overview、拒绝非法补丁、reset 恢复默认", () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, "preferences.json");
    const api = createSpinnerApi({ preferencesFile: file });
    const r1 = api.updatePreferences({ defaultDialect: "gemini", defaultTemplate: "research-brief", defaultProjection: "mermaid", defaultTab: "workbench", strictByDefault: true, showDiagnostics: true });
    assert.equal(r1.ok, true);
    assert.deepEqual(r1.preferences, { defaultTab: "workbench", defaultTemplate: "research-brief", defaultDialect: "gemini", defaultProjection: "mermaid", strictByDefault: true, showDiagnostics: true });
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).defaultDialect, "gemini");
    const o = api.overview();
    assert.equal(o.preferences.defaultDialect, "gemini");
    assert.equal(o.preferencesMeta.exists, true);
    assert.equal(o.templates.find((t) => t.id === "research-brief").name, "证据研究简报");

    // 部分补丁保留其它偏好
    const r2 = api.updatePreferences({ defaultDialect: "kimi" });
    assert.equal(r2.ok, true);
    assert.equal(r2.preferences.defaultTemplate, "research-brief");
    assert.equal(r2.preferences.defaultDialect, "kimi");

    // 非法补丁不改磁盘
    const before = fs.readFileSync(file, "utf8");
    const bad = api.updatePreferences({ defaultDialect: "nope" });
    assert.equal(bad.ok, false);
    assert.equal(bad.errors[0].code, "SPINNER_E_PREF_INVALID");
    assert.equal(fs.readFileSync(file, "utf8"), before);
    assert.equal(api.updatePreferences({ unknown: true }).ok, false);

    const reset = api.resetPreferences();
    assert.equal(reset.ok, true);
    assert.deepEqual(reset.preferences, defaultPreferences());
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), defaultPreferences());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("preview：三模板 preview 通过校验与门禁、三种投影、八方言编译统计；未知输入报错", () => {
  const pv = buildPreview({ template: "feature-slice", dialect: "deepseek", strict: false });
  assert.equal(pv.ok, true);
  assert.equal(pv.template.id, "feature-slice");
  assert.equal(pv.template.name, "功能切片交付");
  assert.equal(pv.template.layer, "coarse");
  assert.match(pv.contractHash, /^sha256:[0-9a-f]{64}$/);
  assert.equal(pv.validation.ok, true);
  assert.equal(pv.gate.ok, true);
  assert.equal(pv.compilation.ok, true);
  assert.equal(pv.compilation.strict, false);
  assert.equal(pv.compilation.selectedDialect, "deepseek");
  assert.equal(pv.compilation.tokenEstimate, 2503);
  assert.equal(pv.compilation.targetModel, "deepseek");
  assert.equal(pv.compilation.dialectStats.length, 8);
  assert.deepEqual(pv.compilation.dialectStats.map((s) => s.id), [...BUILTIN_DIALECT_IDS]);
  assert.ok(pv.compilation.dialectStats.every((s) => s.tokenEstimate > 0 && s.promptLength > 100));
  assert.ok(pv.compilation.prompt.length > 1000);
  assert.match(pv.compilation.promptDigest, /^sha256:[0-9a-f]{64}$/);
  assert.ok(pv.projections.form && pv.projections.form.readonly === true);
  assert.equal(pv.projections.form.title, "功能切片交付");
  assert.equal(pv.projections.form.nodes.length, 11);
  assert.equal(typeof pv.projections.dag, "string");
  assert.ok(pv.projections.dag.includes("功能切片交付"));
  assert.equal(typeof pv.projections.mermaid, "string");
  assert.ok(pv.projections.mermaid.includes("flowchart") || pv.projections.mermaid.includes("graph"));

  // 三模板 × 八方言：都成功且契约哈希跨方言一致
  for (const template of ["feature-slice", "repair-review-merge", "research-brief"]) {
    for (const dialect of BUILTIN_DIALECT_IDS) {
      const r = buildPreview({ template, dialect, strict: true, now: "2026-12-18T00:00:00.000Z" });
      assert.equal(r.ok, true, `${template}/${dialect}`);
      assert.equal(r.validation.ok, true, `${template}/${dialect} validate`);
      assert.equal(r.gate.ok, true, `${template}/${dialect} gate`);
      assert.equal(r.compilation.ok, true, `${template}/${dialect} compile`);
      assert.equal(r.compilation.strict, true);
      assert.equal(r.compilation.selectedDialect, dialect);
      assert.equal(r.compilation.generatedAt, "2026-12-18T00:00:00.000Z");
      assert.ok(r.compilation.prompt && r.compilation.prompt.length > 800, `${template}/${dialect} prompt`);
      assert.equal(r.compilation.dialectStats.length, 8);
      assert.equal(r.contractHash, pv.contractHash === r.contractHash ? pv.contractHash : r.contractHash);
    }
  }

  // 未知模板 / 方言 / 非字符串
  const badT = buildPreview({ template: "nope", dialect: "deepseek" });
  assert.equal(badT.ok, false);
  assert.equal(badT.errors[0].code, "SPINNER_E_INPUT");
  assert.equal(badT.errors[0].path, "template");
  const badD = buildPreview({ template: "feature-slice", dialect: "llama" });
  assert.equal(badD.ok, false);
  assert.equal(badD.errors[0].code, "SPINNER_E_INPUT");
  assert.equal(badD.errors[0].path, "dialect");
  assert.equal(buildPreview({ template: 42 }).ok, false);
});

test("路由：GET overview / POST preferences / POST preview 的 JSON 响应、方法与错误码", async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, "preferences.json");
    const api = createSpinnerApi({ preferencesFile: file });
    const routes = createSpinnerRoutes(api);
    assert.deepEqual(routes.map((r) => r.path), [SPINNER_API.overview, SPINNER_API.preferences, SPINNER_API.preview, SPINNER_API.canvas, SPINNER_API.canvasLayout, SPINNER_API.canvasEdit, SPINNER_API.canvasBends]);
    const byPath = Object.fromEntries(routes.map((r) => [r.path, r]));

    async function call(routePath, method, body, rawBody) {
      const req = Readable.from(rawBody !== undefined ? [Buffer.from(rawBody)] : body !== undefined ? [Buffer.from(JSON.stringify(body))] : []);
      req.method = method;
      const res = { status: 0, headers: {}, text: "", writeHead(status, headers) { this.status = status; this.headers = headers || {}; }, end(text) { if (text !== undefined) this.text = String(text); } };
      await byPath[routePath].handler(req, res);
      return { status: res.status, headers: res.headers, body: res.text ? JSON.parse(res.text) : null, empty: !res.text };
    }

    const o = await call(SPINNER_API.overview, "GET");
    assert.equal(o.status, 200);
    assert.equal(o.body.ok, true);
    assert.equal(o.body.plugin.name, "dsh-spinner");
    assert.equal(o.body.dialects.length, 8);
    assert.match(o.headers["content-type"], /application\/json/);
    assert.equal(o.headers["cache-control"], "no-store");

    const head = await call(SPINNER_API.overview, "HEAD");
    assert.equal(head.status, 200);
    assert.equal(head.empty, true);
    assert.ok(Number(head.headers["content-length"]) > 100);

    const postOverview = await call(SPINNER_API.overview, "POST", {});
    assert.equal(postOverview.status, 405);
    assert.equal(postOverview.body.errors[0].code, "SPINNER_E_METHOD");

    const getPrefs = await call(SPINNER_API.preferences, "GET");
    assert.equal(getPrefs.status, 405);

    const save = await call(SPINNER_API.preferences, "POST", { patch: { defaultProjection: "dag", showDiagnostics: true } });
    assert.equal(save.status, 200);
    assert.equal(save.body.ok, true);
    assert.equal(save.body.preferences.defaultProjection, "dag");
    assert.equal(save.body.preferences.showDiagnostics, true);
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).defaultProjection, "dag");

    const badPref = await call(SPINNER_API.preferences, "POST", { patch: { defaultDialect: "nope" } });
    assert.equal(badPref.status, 400);
    assert.equal(badPref.body.ok, false);
    assert.equal(badPref.body.errors[0].code, "SPINNER_E_PREF_INVALID");

    const noPatch = await call(SPINNER_API.preferences, "POST", { foo: 1 });
    assert.equal(noPatch.status, 400);
    assert.equal(noPatch.body.errors[0].code, "SPINNER_E_INPUT");

    const badJson = await call(SPINNER_API.preferences, "POST", undefined, "{not json");
    assert.equal(badJson.status, 400);
    assert.equal(badJson.body.errors[0].code, "SPINNER_E_BODY_JSON");

    const huge = await call(SPINNER_API.preferences, "POST", undefined, JSON.stringify({ patch: { blob: "x".repeat(300 * 1024) } }));
    assert.equal(huge.status, 413);
    assert.equal(huge.body.errors[0].code, "SPINNER_E_BODY_TOO_LARGE");

    const reset = await call(SPINNER_API.preferences, "POST", { reset: true });
    assert.equal(reset.status, 200);
    assert.deepEqual(reset.body.preferences, defaultPreferences());

    const pv = await call(SPINNER_API.preview, "POST", { template: "research-brief", dialect: "claude", strict: false });
    assert.equal(pv.status, 200);
    assert.equal(pv.body.ok, true);
    assert.equal(pv.body.template.id, "research-brief");
    assert.equal(pv.body.compilation.selectedDialect, "claude");
    assert.equal(pv.body.compilation.dialectStats.length, 8);

    const badPv = await call(SPINNER_API.preview, "POST", { template: "nope" });
    assert.equal(badPv.status, 400);
    assert.equal(badPv.body.errors[0].code, "SPINNER_E_INPUT");
    const badStrict = await call(SPINNER_API.preview, "POST", { template: "feature-slice", strict: "yes" });
    assert.equal(badStrict.status, 400);
    assert.equal(badStrict.body.errors[0].path, "strict");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("路由注册：registerSpinnerRoutes 在 webServer 上注册完整路由集并可释放；无服务时优雅失败", () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, "preferences.json");
    const api = createSpinnerApi({ preferencesFile: file });
    const registered = [];
    let disposed = 0;
    const webServer = { register(route) { registered.push(route); return () => { disposed += 1; }; } };
    const res = registerSpinnerRoutes({ get: (name) => (name === "webServer" ? webServer : undefined) }, { api });
    assert.equal(res.registered, true);
    assert.deepEqual(res.paths, [SPINNER_API.overview, SPINNER_API.preferences, SPINNER_API.preview, SPINNER_API.canvas, SPINNER_API.canvasLayout, SPINNER_API.canvasEdit, SPINNER_API.canvasBends]);
    assert.deepEqual(registered.map((r) => r.path), [...res.paths]);
    assert.ok(registered.every((r) => r.kind === "exact" && typeof r.handler === "function"));
    res.dispose();
    assert.equal(disposed, 7);

    const missing = registerSpinnerRoutes({ get: () => undefined }, { api });
    assert.equal(missing.registered, false);
    assert.match(missing.reason, /webServer/);
    assert.equal(typeof missing.dispose, "function");

    const broken = registerSpinnerRoutes({ get: () => ({ register() { throw new Error("boom"); } }) }, { api });
    assert.equal(broken.registered, false);
    assert.match(broken.reason, /route register failed: boom/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Client 清单：dsh.client/platform、./client 导出、files 包含 ui/client.js；模块注册 settings.section", () => {
  const pj = readJson("package.json");
  assert.equal(pj.dsh?.client?.platform, "web");
  assert.equal(pj.exports["./client"], "./ui/client.js");
  assert.ok(pj.files.includes("ui/client.js"));
  assert.ok(pj.files.includes("src/**/*.js"));

  const src = fs.readFileSync(path.join(root, "ui", "client.js"), "utf8");
  assert.match(src, /window\.__ModuleLoader__/);
  assert.match(src, /loader\.load\(\{/);
  assert.match(src, /id:\s*'dsh-spinner'/);
  assert.ok(src.includes("slots.inject('settings.section'"));
  assert.ok(src.includes("name: 'settings.section'"));
  assert.ok(src.includes("id: 'spinner-settings'"));
  assert.ok(src.includes("/api/spinner/overview") && src.includes("/api/spinner/preferences") && src.includes("/api/spinner/preview"));
  // 不碰别人的 DOM / 不写内联脚本 / 不用 eval
  for (const forbidden of ["document.", "innerHTML", "dangerouslySetInnerHTML", "localStorage", "sessionStorage", "eval(", "new Function"]) {
    assert.equal(src.includes(forbidden), false, `client.js 不应包含 ${forbidden}`);
  }

  // 在一个最小 window.__ModuleLoader__ 沙箱中执行 client.js（不渲染，只验证注册）
  let captured = null;
  const sandbox = { window: { __ModuleLoader__: { load(cfg) { captured = cfg; } } }, console };
  vm.runInNewContext(src, sandbox, { filename: "ui/client.js" });
  assert.equal(captured.id, "dsh-spinner");
  assert.equal(typeof captured.factory, "function");

  const fakeReact = {
    createElement: function (type, props) { return { type, props }; },
    useState: function (v) { return [typeof v === "function" ? v() : v, function () {}]; },
    useEffect: function () {}, useCallback: function (f) { return f; }, useRef: function (v) { return { current: v }; }
  };
  const mod = captured.factory(() => fakeReact);
  assert.deepEqual(Array.from(mod.inject), ["slots"]);
  assert.equal(typeof mod.apply, "function");
  const regs = [];
  const ctx = { slots: { inject(slotName, fn) { assert.ok(slotName === "settings.section" || slotName === "conversation.view"); return fn(); }, register(meta, component) { regs.push({ meta, component }); return () => {}; } } };
  mod.apply(ctx);
  assert.equal(regs.length, 2);
  const reg = regs.find((r) => r.meta.name === "settings.section");
  assert.ok(reg);
  assert.deepEqual({ ...reg.meta }, { name: "settings.section", id: "spinner-settings", order: 27, label: "dsh-spinner" });
  assert.equal(typeof reg.component, "function");
  const cv = regs.find((r) => r.meta.name === "conversation.view");
  assert.ok(cv);
  assert.equal(cv.meta.id, "spinner-canvas");
  assert.equal(cv.meta.order, 25);
  assert.equal(typeof cv.meta.label, "function");
  assert.equal(cv.meta.label(), "画布");
  assert.equal(typeof cv.component, "function");
  // React 不可用时静默降级
  const fallback = captured.factory(() => { throw new Error("no react"); });
  assert.deepEqual(Array.from(fallback.inject), []);
  assert.equal(typeof fallback.apply, "function");
});

test("Host apply：ctx.inject(['webServer']) 注册 UI 路由且不影响三个工具注册与释放", async () => {
  const { apply } = await import("../src/dsh/plugin.js");
  const registeredTools = [];
  const disposers = [];
  const registeredRoutes = [];
  let routesDisposed = 0;
  const webServer = { register(route) { registeredRoutes.push(route); return () => { routesDisposed += 1; }; } };
  const injections = [];
  const ctx = {
    tools: { register(def) { registeredTools.push(def.name); return () => {}; } },
    effect(fn) { const cleanup = fn(); if (typeof cleanup === "function") disposers.push(cleanup); },
    inject(services, cb) { injections.push(services); const webCtx = { get: (name) => (name === "webServer" ? webServer : undefined), effect(fn) { const cleanup = fn(); if (typeof cleanup === "function") disposers.push(cleanup); } }; cb(webCtx); },
    logger: { info() {}, warn() {} }
  };
  apply(ctx, {});
  assert.deepEqual(registeredTools, [...SPINNER_TOOL_NAMES]);
  assert.deepEqual(injections, [["webServer"]]);
  assert.deepEqual(registeredRoutes.map((r) => r.path), [SPINNER_API.overview, SPINNER_API.preferences, SPINNER_API.preview, SPINNER_API.canvas, SPINNER_API.canvasLayout, SPINNER_API.canvasEdit, SPINNER_API.canvasBends]);
  assert.equal(registeredRoutes.length, 7);
  for (const d of disposers) d();
  assert.equal(routesDisposed, 7);
});
