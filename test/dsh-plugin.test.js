// P1.5 · DSH Host 薄封装：bundle manifest、三个工具的注册/释放、输入来源解析与行为。
// 用 fake ctx（只实现 tools.register / effect / logger）验证 Host 适配层；不启动 DSH、不修改任何 profile。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as pkg from "../index.js";
import { apply, createToolDefinitions, loadSource, TOOL_NAMES, STARTER_TEMPLATES, PLUGIN_VERSION, PROJECT_FORMATS } from "../src/dsh/plugin.js";
import { verifyContractHash } from "../packages/forge-authoring/contract.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const NOW = "2026-12-18T00:00:00.000Z";
const GOLDEN = {
  "feature-slice": "sha256:edbf853d46a7ac5d6acfce4c7b42a3fae9f17dd56589b64195ad09f81e544d73",
  "repair-review-merge": "sha256:5a965f27926efc55743a673a6269b5010d2f05f34b40481d6202390ec7d152b3",
  "research-brief": "sha256:4a99f1ef5d51cf170253273cd985cb7ce9af990003a168f78f0d022783602ca4"
};

function makeCtx() {
  const state = { defs: [], disposed: 0, cleanups: [], logs: { info: [], warn: [] } };
  const ctx = {
    effect(fn) {
      const cleanup = fn();
      if (typeof cleanup === "function") state.cleanups.push(cleanup);
      return cleanup;
    },
    tools: {
      register(def) {
        state.defs.push(def);
        let done = false;
        return () => {
          if (!done) {
            done = true;
            state.disposed += 1;
          }
        };
      }
    },
    logger: {
      info: (s) => state.logs.info.push(String(s)),
      warn: (s) => state.logs.warn.push(String(s))
    }
  };
  return { ctx, state };
}

async function invoke(def, args, context) {
  const raw = await def.execute(args, context);
  assert.equal(typeof raw, "string", "execute 必须返回字符串（不把异常抛出工具边界）");
  return JSON.parse(raw);
}

const getDef = (defs, name) => defs.find((d) => d.name === name);

// ---------------------------------------------------------------------------
// 打包与根入口
// ---------------------------------------------------------------------------

test("bundle manifest 与包根入口：dsh.bundle.patch 指向 cordis.patch.yml，main/exports 指向 index.js，引用文件都存在", () => {
  const pj = readJson("package.json");
  assert.equal(pj.name, "dsh-spinner");
  assert.equal(pj.version, "0.19.0");
  assert.equal(pj.main, "./index.js");
  assert.equal(pj.exports["."], "./index.js");
  assert.equal(pj.exports["./validate"], "./packages/core-contracts/validate.js");
  assert.equal(pj.dsh.bundle.patch, "./cordis.patch.yml");
  assert.ok(Array.isArray(pj.files));
  for (const entry of ["index.js", "src/**/*.js", "packages/**/*.js", "packages/**/*.json", "templates/*.json", "cordis.patch.yml", "README.md"]) {
    assert.ok(pj.files.includes(entry), `files 缺少 ${entry}`);
  }
  for (const [key, target] of Object.entries(pj.exports)) {
    if (key.includes("*")) continue;
    const abs = path.resolve(root, target);
    assert.equal(fs.existsSync(abs), true, `exports["${key}"] 指向不存在的 ${target}`);
  }
  const patch = fs.readFileSync(path.join(root, pj.dsh.bundle.patch), "utf8");
  assert.match(patch, /^\- insert:/m);
  assert.match(patch, /id: spinner\b/);
  assert.match(patch, /name: "dsh-spinner"/);
  assert.match(patch, /config: \{\}/);
  assert.equal(fs.existsSync(path.join(root, "src", "dsh", "plugin.js")), true);
  assert.equal(fs.existsSync(path.join(root, "index.js")), true);
});

test("包根导出：保留库 API 的命名导出，并新增 DSH 插件需要的 name / inject / apply", () => {
  assert.equal(pkg.name, "dsh-spinner");
  assert.deepEqual(pkg.inject, ["tools"]);
  assert.equal(typeof pkg.apply, "function");
  for (const fn of ["validateIR", "validateTemplate", "compile", "compileAll", "contractHash", "projectForm", "projectTextDag", "toMermaid", "canonicalJson"]) {
    assert.equal(typeof pkg[fn], "function", `根入口应导出 ${fn}`);
  }
  assert.equal(pkg.PLUGIN_VERSION, "0.19.0");
  assert.equal(pkg.default, undefined, "根出口不再默认导出 validateIR（避免被宿主误当作插件函数）；请从 dsh-spinner/validate 默认导入");
  assert.deepEqual([...TOOL_NAMES], ["spinner_validate", "spinner_compile", "spinner_project"]);
  assert.deepEqual([...STARTER_TEMPLATES], ["feature-slice", "repair-review-merge", "research-brief", "bug-fix", "code-review", "docs-refresh", "api-design", "release-notes"]);
  assert.deepEqual([...PROJECT_FORMATS], ["form", "dag", "mermaid"]);
  // 库入口与旧 validate 子路径仍可用
  assert.equal(pkg.validateIR(readJson("fixtures/valid-minimal.json")).ok, true);
});

test("apply：通过 ctx.effect 注册三个工具；卸载时调用全部 disposer；重复调用不会重复释放", () => {
  const { ctx, state } = makeCtx();
  const ret = apply(ctx, {});
  assert.equal(ret, undefined);
  assert.deepEqual(state.defs.map((d) => d.name), [...TOOL_NAMES]);
  assert.equal(state.cleanups.length, 1);
  assert.equal(state.logs.info.length, 1);
  assert.match(state.logs.info[0], /registered spinner_validate, spinner_compile, spinner_project/);
  for (const def of state.defs) {
    assert.equal(def.parameters.type, "object");
    assert.equal(def.parameters.required.length, 0, "来源是 ir / file / template 三选一，不能标记单一必填");
    assert.equal(def.parameters.additionalProperties, false);
    assert.equal(def.output.schema.type, "string");
    assert.equal(typeof def.execute, "function");
    assert.equal(typeof def.output.render, "function");
    const rendered = def.output.render({}, "hello");
    assert.deepEqual(rendered, [{ type: "text", text: "hello" }]);
    for (const [key, schema] of Object.entries(def.parameters.properties)) {
      assert.ok(schema && typeof schema === "object" && typeof schema.type === "string", `${def.name}.${key} 应有 type`);
    }
  }
  const valid = getDef(state.defs, "spinner_validate");
  assert.deepEqual(Object.keys(valid.parameters.properties).sort(), ["file", "gate", "ir", "strict", "template"]);
  const comp = getDef(state.defs, "spinner_compile");
  assert.deepEqual(Object.keys(comp.parameters.properties).sort(), ["dialect", "file", "gate", "ir", "now", "strict", "template"]);
  assert.deepEqual(comp.parameters.properties.dialect.enum, ["deepseek", "claude", "gpt", "gemini", "kimi", "qwen", "grok", "generic"]);
  const proj = getDef(state.defs, "spinner_project");
  assert.deepEqual(Object.keys(proj.parameters.properties).sort(), ["file", "format", "ir", "template"]);
  assert.deepEqual(proj.parameters.properties.format.enum, ["form", "dag", "mermaid"]);

  // 卸载
  state.cleanups[0]();
  assert.equal(state.disposed, 3);
  state.cleanups[0]();
  assert.equal(state.disposed, 3, "disposer 不应重复执行");
});

test("apply：没有 ctx.effect 时直接注册并返回清理函数；tools 服务缺失时不抛错且不注册", () => {
  const defs = [];
  let disposed = 0;
  const ctx = { tools: { register: (d) => { defs.push(d); return () => { disposed += 1; }; } } };
  const cleanup = apply(ctx, {});
  assert.equal(typeof cleanup, "function");
  assert.equal(defs.length, 3);
  cleanup();
  assert.equal(disposed, 3);

  const logs = [];
  const missing = { effect: (fn) => fn(), logger: { warn: (s) => logs.push(s), info: () => {} }, tools: null };
  assert.doesNotThrow(() => apply(missing, {}));
  assert.ok(logs.some((s) => s.includes("tools service unavailable")));
  assert.doesNotThrow(() => apply({}, {}));
});

// ---------------------------------------------------------------------------
// spinner_validate
// ---------------------------------------------------------------------------

test("spinner_validate：template / ir（对象与 JSON 字符串）/ file 三种来源；gate=true 走 validateTemplate", async () => {
  const { ctx, state } = makeCtx();
  apply(ctx, {});
  const validate = getDef(state.defs, "spinner_validate");

  const t1 = await invoke(validate, { template: "feature-slice", gate: true });
  assert.equal(t1.ok, true, JSON.stringify(t1.errors));
  assert.equal(t1.gate, true);
  assert.deepEqual(t1.source, { type: "template", ref: "tpl.feature-slice" });
  assert.equal(t1.contractHash, GOLDEN["feature-slice"]);
  assert.match(t1.irDigest, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(t1.errors, []);
  assert.deepEqual(t1.warnings, []);

  const t2 = await invoke(validate, { template: "tpl.research-brief" });
  assert.equal(t2.ok, true);
  assert.equal(t2.gate, false);
  assert.equal(t2.contractHash, GOLDEN["research-brief"]);
  assert.deepEqual(t2.source, { type: "template", ref: "tpl.research-brief" });

  const minimal = readJson("fixtures/valid-minimal.json");
  const t3 = await invoke(validate, { ir: minimal });
  assert.equal(t3.ok, true);
  assert.equal(t3.source.type, "inline");
  assert.match(t3.contractHash, /^sha256:[0-9a-f]{64}$/);
  const t4 = await invoke(validate, { ir: JSON.stringify(minimal) });
  assert.equal(t4.ok, true);
  assert.equal(t4.contractHash, t3.contractHash);

  const bad = readJson("fixtures/bare-edge.json");
  const t5 = await invoke(validate, { ir: bad });
  assert.equal(t5.ok, false);
  assert.deepEqual(t5.errors.map((e) => e.code), ["FORGE_E_BARE_EDGE", "FORGE_E_BARE_EDGE"]);
  assert.equal(t5.contractHash, undefined);

  // 非模板 IR 在门禁下被拒
  const t6 = await invoke(validate, { ir: minimal, gate: true });
  assert.equal(t6.ok, false);
  assert.ok(t6.errors.some((e) => e.code === "FORGE_E_TEMPLATE_GATE" && e.path === "contract.contractTests"));

  // file：绝对路径 / config.root 相对路径 / context.cwd 相对路径
  const abs = path.join(root, "templates", "repair-review-merge.json");
  const f1 = await invoke(validate, { file: abs, gate: true });
  assert.equal(f1.ok, true, JSON.stringify(f1.errors));
  assert.equal(f1.contractHash, GOLDEN["repair-review-merge"]);
  const withRoot = createToolDefinitions({ root });
  const f2 = await invoke(getDef(withRoot, "spinner_validate"), { file: "templates/feature-slice.json", gate: true });
  assert.equal(f2.ok, true, JSON.stringify(f2.errors));
  const f3 = await invoke(validate, { file: "templates/research-brief.json", gate: true }, { cwd: root });
  assert.equal(f3.ok, true, JSON.stringify(f3.errors));
  assert.equal(f3.contractHash, GOLDEN["research-brief"]);
});

test("spinner_validate：输入错误都是值而非异常（SPINNER_E_INPUT / FORGE_E_STRUCTURE），坏 JSON 与未知来源都有可读原因", async () => {
  const { ctx, state } = makeCtx();
  apply(ctx, {});
  const validate = getDef(state.defs, "spinner_validate");
  const minimal = readJson("fixtures/valid-minimal.json");

  for (const args of [{}, { ir: minimal, template: "feature-slice" }, { ir: minimal, file: "x.json" }, { template: "feature-slice", file: "x.json" }, { ir: null }]) {
    const r = await invoke(validate, args);
    assert.equal(r.ok, false);
    assert.equal(r.errors[0].code, "SPINNER_E_INPUT", JSON.stringify(args));
  }
  const unknownTemplate = await invoke(validate, { template: "does-not-exist" });
  assert.equal(unknownTemplate.ok, false);
  assert.equal(unknownTemplate.errors[0].code, "SPINNER_E_INPUT");
  assert.match(unknownTemplate.errors[0].message, /feature-slice \/ repair-review-merge \/ research-brief/);

  const missing = await invoke(validate, { file: "definitely/not/here.json" });
  assert.equal(missing.errors[0].code, "SPINNER_E_INPUT");
  assert.equal(missing.errors[0].path, "file");

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-spinner-host-"));
  try {
    const badJson = path.join(tmp, "bad.json");
    fs.writeFileSync(badJson, "{ nope", "utf8");
    const r = await invoke(validate, { file: badJson });
    assert.equal(r.ok, false);
    assert.equal(r.errors[0].code, "FORGE_E_STRUCTURE");
    assert.match(r.errors[0].message, /不是合法的 JSON/);
    const r2 = await invoke(validate, { ir: "{ broken" });
    assert.equal(r2.errors[0].code, "FORGE_E_STRUCTURE");
    const r3 = await invoke(validate, { ir: [1, 2, 3] });
    assert.equal(r3.errors[0].code, "FORGE_E_STRUCTURE");
    const r4 = await invoke(validate, { ir: "null" });
    assert.equal(r4.errors[0].code, "FORGE_E_STRUCTURE");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // 任何意外异常都收敛为 SPINNER_E_INTERNAL，不抛到工具边界外
  const r = await invoke(validate, { get ir() { throw new Error("boom"); } });
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].code, "SPINNER_E_INTERNAL");
  assert.match(r.errors[0].message, /boom/);
});

// ---------------------------------------------------------------------------
// spinner_compile
// ---------------------------------------------------------------------------

test("spinner_compile：单方言 / 全方言、gate、now 可复现；产物 contractHash 与库一致且自洽", async () => {
  const { ctx, state } = makeCtx();
  apply(ctx, {});
  const compileTool = getDef(state.defs, "spinner_compile");

  const one = await invoke(compileTool, { template: "feature-slice", dialect: "claude", gate: true, now: NOW });
  assert.equal(one.ok, true, JSON.stringify(one.errors));
  assert.equal(one.contractHash, GOLDEN["feature-slice"]);
  assert.equal(one.artifacts.length, 1);
  const a = one.artifacts[0];
  assert.equal(a.dialect.id, "claude");
  assert.equal(a.targetModel, "claude");
  assert.equal(a.contractHash, GOLDEN["feature-slice"]);
  assert.equal(verifyContractHash(a).ok, true);
  assert.equal(a.generatedAt, NOW);
  assert.equal(a.nodes.length, 6);
  assert.ok(a.prompt.includes("<contract>"));
  assert.ok(a.prompt.includes("<title>需求澄清</title>"));
  assert.deepEqual(one.warnings, []);
  assert.deepEqual(one.source, { type: "template", ref: "tpl.feature-slice" });

  const all = await invoke(compileTool, { template: "feature-slice", now: NOW });
  assert.equal(all.ok, true, JSON.stringify(all.errors));
  assert.deepEqual(all.artifacts.map((x) => x.dialect.id), ["deepseek", "claude", "gpt", "gemini", "kimi", "qwen", "grok", "generic"]);
  assert.equal(all.contractHash, GOLDEN["feature-slice"]);
  for (const x of all.artifacts) {
    assert.equal(x.contractHash, all.contractHash);
    assert.equal(verifyContractHash(x).ok, true);
    assert.equal(x.contractSnapshot.contract.minTests, 3);
  }
  // 确定性：相同入参与 now → 字节级相同的工具输出
  const again = await compileTool.execute({ template: "feature-slice", now: NOW });
  assert.equal(again, JSON.stringify(all));

  const research = await invoke(compileTool, { template: "research-brief", dialect: "gpt", gate: true, now: NOW });
  assert.equal(research.ok, true, JSON.stringify(research.errors));
  assert.equal(research.contractHash, GOLDEN["research-brief"]);
  assert.ok(research.artifacts[0].prompt.includes("## Node: 撰写研究简报 (compose_brief)"));
});

test("spinner_compile：门禁失败 / 非法 IR / 未知方言 / 否定式超限（strict 升级）都返回结构化错误与空产物", async () => {
  const { ctx, state } = makeCtx();
  apply(ctx, {});
  const compileTool = getDef(state.defs, "spinner_compile");
  const minimal = readJson("fixtures/valid-minimal.json");

  const gated = await invoke(compileTool, { ir: minimal, gate: true });
  assert.equal(gated.ok, false);
  assert.equal(gated.gate, true);
  assert.deepEqual(gated.artifacts, []);
  assert.ok(gated.errors.some((e) => e.code === "FORGE_E_TEMPLATE_GATE"));

  const badIr = await invoke(compileTool, { ir: readJson("fixtures/bare-edge.json") });
  assert.equal(badIr.ok, false);
  assert.deepEqual(badIr.artifacts, []);
  assert.ok(badIr.errors.some((e) => e.code === "FORGE_E_BARE_EDGE"));

  const unknown = await invoke(compileTool, { template: "feature-slice", dialect: "llama" });
  assert.equal(unknown.ok, false);
  assert.deepEqual(unknown.artifacts, []);
  assert.equal(unknown.errors[0].code, "FORGE_E_COMPILE_DIALECT_UNKNOWN");

  const negative = structuredClone(minimal);
  negative.nodes[1].intent = { goal: "写回复", prohibitions: ["不要用比喻", "不要编造", "不要超过两句"] };
  const soft = await invoke(compileTool, { ir: negative, dialect: "deepseek", now: NOW });
  assert.equal(soft.ok, true, JSON.stringify(soft.errors));
  assert.ok(soft.warnings.some((w) => w.code === "FORGE_W_COMPILE_NEGATIVE_LIMIT"));
  assert.equal(soft.artifacts.length, 1);
  const strict = await invoke(compileTool, { ir: negative, dialect: "deepseek", strict: true, now: NOW });
  assert.equal(strict.ok, false);
  assert.deepEqual(strict.artifacts, []);
  assert.ok(strict.errors.some((e) => e.code === "FORGE_E_COMPILE_NEGATIVE_LIMIT"));

  const missing = await invoke(compileTool, { template: "nope" });
  assert.equal(missing.ok, false);
  assert.equal(missing.errors[0].code, "SPINNER_E_INPUT");
});

// ---------------------------------------------------------------------------
// spinner_project
// ---------------------------------------------------------------------------

test("spinner_project：form / dag / mermaid，默认 form，只读不改文件，失败返回结构化错误", async () => {
  const { ctx, state } = makeCtx();
  apply(ctx, {});
  const project = getDef(state.defs, "spinner_project");

  const form = await invoke(project, { template: "research-brief", format: "form" });
  assert.equal(form.ok, true, JSON.stringify(form.errors));
  assert.equal(form.format, "form");
  assert.equal(form.form.readonly, true);
  assert.equal(form.form.title, "证据研究简报");
  assert.equal(form.form.nodes.length, 19);
  assert.match(form.form.irDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(form.text, undefined);

  const def = await invoke(project, { template: "research-brief" });
  assert.equal(def.format, "form");
  assert.deepEqual(def.form, form.form);

  const dag = await invoke(project, { template: "research-brief", format: "dag" });
  assert.equal(dag.ok, true);
  assert.equal(dag.format, "dag");
  assert.ok(dag.text.startsWith("# 文本 DAG · 证据研究简报"));
  assert.ok(dag.text.includes("人工确认："));
  assert.equal(dag.form, undefined);

  const mmd = await invoke(project, { template: "feature-slice", format: "mermaid" });
  assert.equal(mmd.ok, true);
  assert.equal(mmd.format, "mermaid");
  assert.ok(mmd.text.startsWith("flowchart TD\n"));
  assert.ok(mmd.text.includes("· branch"));

  // 只读：file 来源读取后文件字节不变
  const file = path.join(root, "templates", "feature-slice.json");
  const before = fs.readFileSync(file);
  const fromFile = await invoke(project, { file, format: "dag" });
  assert.equal(fromFile.ok, true);
  assert.equal(fs.readFileSync(file).equals(before), true);

  const badFormat = await invoke(project, { template: "feature-slice", format: "pie" });
  assert.equal(badFormat.ok, false);
  assert.equal(badFormat.errors[0].code, "SPINNER_E_INPUT");
  assert.equal(badFormat.errors[0].path, "format");
  assert.match(badFormat.errors[0].message, /form \/ dag \/ mermaid/);

  const badIr = await invoke(project, { ir: readJson("fixtures/bare-edge.json"), format: "dag" });
  assert.equal(badIr.ok, false);
  assert.equal(badIr.text, undefined);
  assert.ok(badIr.errors.some((e) => e.code === "FORGE_E_BARE_EDGE"));

  const missing = await invoke(project, {});
  assert.equal(missing.ok, false);
  assert.equal(missing.errors[0].code, "SPINNER_E_INPUT");

  const r = await invoke(project, { get template() { throw new Error("nope"); } });
  assert.equal(r.errors[0].code, "SPINNER_E_INTERNAL");
});

// ---------------------------------------------------------------------------
// loadSource 纯函数
// ---------------------------------------------------------------------------

test("loadSource：三种来源与错误路径；templatesDir 可配置；`tpl.` 前缀被接受", () => {
  const minimal = readJson("fixtures/valid-minimal.json");
  assert.equal(loadSource({ ir: minimal }).source.type, "inline");
  assert.equal(loadSource({ template: "tpl.feature-slice" }).source.ref, "tpl.feature-slice");
  const abs = path.join(root, "templates", "research-brief.json");
  assert.equal(loadSource({ file: abs }).ir.manifest.id, "tpl.research-brief");
  assert.equal(loadSource({ file: "nope.json" }, { root: "", templatesDir: path.join(root, "templates") }).ok, false);
  // 自定义 templatesDir
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-spinner-tpl-"));
  try {
    fs.writeFileSync(path.join(tmp, "feature-slice.json"), JSON.stringify(minimal), "utf8");
    const res = loadSource({ template: "feature-slice" }, { root: "", templatesDir: tmp });
    assert.equal(res.ok, true);
    assert.equal(res.ir.manifest.id, minimal.manifest.id);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
