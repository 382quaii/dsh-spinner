// P5a 测试：只读可视化画布的视图模型、布局持久化、API 与 Client conversation.view 注册。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import { buildCanvasModel, computeLayers, nodeCategory, NODE_WIDTH, NODE_HEIGHT, MAX_COLUMNS, COLUMN_GAP } from "../packages/forge-canvas/index.js";
import { contractHash } from "../packages/forge-authoring/contract.js";
import { applyOrgPattern } from "../packages/forge-org/index.js";
import {
  canvasLayoutsFile,
  readCanvasLayouts,
  writeCanvasLayouts,
  sanitizeLayoutPositions,
  preferencesFile
} from "../src/dsh/preferences.js";
import { SPINNER_API, buildCanvas, createSpinnerApi, createSpinnerRoutes } from "../src/dsh/ui.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "dsh-spinner-p5-"));
const nodeById = (m, id) => m.nodes.find((n) => n.id === id);
const edgeById = (m, id) => m.edges.find((e) => e.id === id);

test("画布模型：feature-slice 节点/边/端口/分层换行/分类/校验/哈希", () => {
  const ir = readJson("templates/feature-slice.json");
  const m = buildCanvasModel(ir, { templateId: "feature-slice" });
  assert.equal(m.schemaVersion, 1);
  assert.equal(m.template.id, "feature-slice");
  assert.equal(m.template.name, "功能切片交付");
  assert.equal(m.contractHash, contractHash(ir));
  assert.match(m.contractHash, /^sha256:edbf853d/);
  assert.equal(m.validation.ok, true);
  assert.equal(m.validation.errors.length, 0);
  assert.equal(m.stats.nodes, 11);
  assert.equal(m.stats.edges, 25);
  assert.equal(m.stats.layers, 11);
  assert.equal(m.stats.branches, 2);
  assert.equal(m.stats.joins, 1);
  assert.equal(m.stats.humanGates, 0);
  assert.equal(m.stats.loops, 0);
  assert.equal(m.nodes.length, 11);
  assert.equal(m.edges.length, 25);
  for (const n of m.nodes) {
    assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
    assert.equal(n.width, NODE_WIDTH);
    assert.equal(n.height, NODE_HEIGHT);
    assert.ok(Array.isArray(n.inputs) && Array.isArray(n.outputs));
    assert.ok(Array.isArray(n.badges));
  }
  const start = nodeById(m, "start");
  assert.equal(start.category, "input");
  assert.equal(start.x, 0);
  assert.equal(start.y, 0);
  assert.equal(start.layer, 0);
  assert.ok(start.outputs.some((p) => p.name === "request"));
  // 长链换行：layer 5 在下一带 col0；layer 6 在 col1
  const tests = nodeById(m, "write_tests");
  const accept = nodeById(m, "acceptance_check");
  assert.equal(tests.layer, 5);
  assert.equal(tests.x, 0);
  assert.ok(accept.layer === 6 && accept.x === COLUMN_GAP + NODE_WIDTH && accept.y > start.y);
  assert.equal(start.layer < accept.layer, true);
  // 分类
  assert.equal(nodeById(m, "route_contract").category, "branch");
  assert.equal(nodeById(m, "final_join").category, "join");
  assert.equal(nodeById(m, "report").category, "output");
  assert.equal(nodeById(m, "report").isOutput, true);
  assert.equal(nodeById(m, "write_tests").category, "atom");
  const joinNode = nodeById(m, "final_join");
  assert.equal(joinNode.join.strategy, "quorum(1)");
  assert.ok(joinNode.badges.some((b) => b.id === "strategy" && b.label === "quorum(1)"));
  // 边变体与分支条件标签
  const branchEdge = edgeById(m, "e-route-ready-implement");
  assert.equal(branchEdge.variant, "branch");
  assert.equal(branchEdge.condition, 'contract_doc !== ""');
  assert.match(branchEdge.label, /^ready: contract_doc !== ""/);
  assert.equal(branchEdge.fromPortIndex, 0);
  const passEdge = edgeById(m, "e-route-accept-pass");
  assert.equal(passEdge.variant, "branch");
  assert.equal(passEdge.condition, "accepted === true");
  const joinEdge = edgeById(m, "e-merge-join");
  assert.equal(joinEdge.variant, "join");
  assert.equal(joinEdge.label, "quorum(1)");
  const dataEdge = edgeById(m, "e-start-clarify");
  assert.equal(dataEdge.variant, "data");
  assert.equal(dataEdge.label, null);
  assert.ok(m.bounds.width > 0 && m.bounds.height > 0);
  assert.ok(m.bounds.minX < 0 && m.bounds.minY < 0, "bounds 含 padding");
  assert.equal(m.savedLayoutUsed, false);
  // 模型不修改原 IR
  const before = JSON.stringify(ir);
  buildCanvasModel(ir);
  assert.equal(JSON.stringify(ir), before);
});

test("画布模型：human_gate / join / loop 回边 / 校验错误锚点与定位", () => {
  const repair = buildCanvasModel(readJson("templates/repair-review-merge.json"));
  assert.equal(repair.stats.nodes, 15);
  assert.equal(repair.stats.edges, 36);
  assert.equal(repair.stats.humanGates, 2);
  const ask = nodeById(repair, "ask_user");
  assert.equal(ask.category, "human");
  assert.ok(ask.badges.some((b) => b.id === "human"));
  assert.equal(nodeById(repair, "merge_join").category, "join");
  assert.equal(edgeById(repair, "e-route-need-ask").variant, "branch");
  assert.ok(repair.validation.ok);

  const loop = buildCanvasModel(readJson("fixtures/valid-loop.json"));
  assert.equal(loop.stats.loops, 1);
  assert.equal(loop.loops[0].controller, "loop_main");
  assert.equal(loop.loops[0].id, "loop.revise");
  assert.equal(loop.loops[0].maxIterations, 10);
  assert.equal(loop.loops[0].termination.expression, "feedback.approved === true");
  assert.equal(nodeById(loop, "loop_main").category, "loop");
  const back = loop.edges.find((e) => e.variant === "loop");
  assert.ok(back);
  assert.equal(back.kind, "back-edge");
  assert.match(back.label, /^↺ loop\.revise$/);
  assert.equal(nodeById(loop, "loop_main").layer <= nodeById(loop, "worker").layer, true);

  const invalid = buildCanvasModel(readJson("fixtures/schema-missing.json"));
  assert.equal(invalid.validation.ok, false);
  assert.ok(invalid.validation.errors.length > 0);
  const anchored = invalid.validation.errors.filter((e) => e.nodeId);
  assert.ok(anchored.length > 0);
  assert.ok(anchored.some((e) => e.code === "FORGE_E_SCHEMA_MISSING"));
  const target = invalid.nodes.find((n) => n.id === anchored[0].nodeId);
  assert.ok(target.errorCount > 0);
  assert.equal(invalid.nodes.reduce((s, n) => s + n.errorCount, 0), anchored.length);
  // 分级计算是纯函数
  const layers = computeLayers(invalid.nodes, invalid.edges);
  assert.ok(layers.layer instanceof Map);
  assert.equal(nodeCategory({ kind: "human_gate" }), "human");
  assert.equal(nodeCategory({ impl: "output" }), "output");
});

test("画布模型：保存的手工坐标覆盖 / 非法坐标忽略 / org 角色叠加", () => {
  const ir = readJson("templates/feature-slice.json");
  const base = buildCanvasModel(ir);
  const saved = buildCanvasModel(ir, { layout: { start: { x: 123.5, y: -45 }, ghost: { x: 1, y: 2 }, bad: { x: "oops", y: 3 } } });
  const s = nodeById(saved, "start");
  assert.equal(s.x, 123.5);
  assert.equal(s.y, -45);
  assert.equal(saved.savedLayoutUsed, true);
  assert.equal(nodeById(saved, "clarify").x, nodeById(base, "clarify").x);
  assert.ok(saved.bounds.minX <= 123.5 - 40);
  assert.ok(saved.bounds.minY <= -45 - 40);
  const badOnly = buildCanvasModel(ir, { layout: { start: { x: "oops", y: 4 } } });
  assert.equal(nodeById(badOnly, "start").x, nodeById(base, "start").x);
  assert.equal(badOnly.savedLayoutUsed, false);
  assert.equal(base.contractHash, saved.contractHash, "布局不影响契约哈希");

  const plain = readJson("fixtures/valid-minimal.json");
  const applied = applyOrgPattern(plain, "pair", { judgeNodeIds: ["draft"] });
  assert.equal(applied.ok, true);
  const m = buildCanvasModel(applied.ir);
  assert.equal(m.org.pattern, "pair");
  assert.equal(m.org.roles.length, 2);
  assert.equal(m.org.judge.roleId, "reviewer");
  assert.equal(m.org.rework.maxTimes, 2);
  assert.equal(nodeById(m, "draft").role, "reviewer");
  assert.equal(nodeById(m, "draft").roleName, "审阅者");
  assert.ok(nodeById(m, "draft").badges.some((b) => b.id === "role" && b.label === "reviewer"));
  assert.equal(m.contractHash, buildCanvasModel(plain).contractHash, "org 不进契约哈希");
});

test("画布布局存储：路径 / 清洗 / 原子读写 / 损坏回退 / DSH_HOME", () => {
  const env = { DSH_HOME: path.join("C:", "custom-dsh") };
  assert.equal(canvasLayoutsFile(env), path.join("C:", "custom-dsh", "storages", "dsh-spinner", "canvas-layouts.json"));
  assert.equal(path.dirname(canvasLayoutsFile(env)), path.dirname(preferencesFile(env)));

  const clean = sanitizeLayoutPositions({ a: { x: 1.23456, y: 2000001 }, b: { x: "no", y: 1 }, c: null, d: { x: Infinity, y: 0 } });
  assert.deepEqual(clean, { a: { x: 1.23, y: 1000000 } });

  const dir = tmpDir();
  try {
    const file = path.join(dir, "storages", "dsh-spinner", "canvas-layouts.json");
    const missing = readCanvasLayouts(file);
    assert.deepEqual(missing, { layouts: {}, exists: false, error: null });
    const written = writeCanvasLayouts(file, {
      "feature-slice": { start: { x: 10, y: 20 }, bad: { x: "x", y: 1 } },
      "../evil": { a: { x: 1, y: 2 } },
      "bad id!": { a: { x: 1, y: 2 } },
      "research-brief": { n1: { x: 3.333, y: 4.444 } }
    });
    assert.deepEqual(written, { "feature-slice": { start: { x: 10, y: 20 } }, "research-brief": { n1: { x: 3.33, y: 4.44 } } });
    const dump = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(dump.version, 1);
    assert.deepEqual(dump.layouts, written);
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ["canvas-layouts.json"]);
    const again = readCanvasLayouts(file);
    assert.equal(again.exists, true);
    assert.equal(again.error, null);
    assert.deepEqual(again.layouts, written);
    fs.writeFileSync(file, "{broken", "utf8");
    const corrupt = readCanvasLayouts(file);
    assert.deepEqual(corrupt.layouts, {});
    assert.equal(corrupt.exists, true);
    assert.match(corrupt.error, /画布布局文件已损坏/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("buildCanvas：内置模板成功 / 未知模板与缺模板报错", () => {
  const ok = buildCanvas({ template: "research-brief" });
  assert.equal(ok.ok, true);
  assert.equal(ok.canvas.template.id, "research-brief");
  assert.equal(ok.canvas.stats.nodes, 19);
  assert.equal(ok.canvas.stats.edges, 39);
  assert.equal(ok.layoutMeta.hasSavedLayout, false);

  const bad = buildCanvas({ template: "nope" });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors[0].code, "SPINNER_E_INPUT");
  assert.equal(bad.errors[0].path, "template");
  assert.equal(buildCanvas({ template: 42 }).ok, false);
});

test("画布 API 路由：POST canvas / canvas-layout 保存、清除、非法输入与 405", async () => {
  const dir = tmpDir();
  try {
    const api = createSpinnerApi({
      preferencesFile: path.join(dir, "preferences.json"),
      layoutsFile: path.join(dir, "canvas-layouts.json")
    });
    const routes = createSpinnerRoutes(api);
    const byPath = Object.fromEntries(routes.map((r) => [r.path, r]));
    async function call(routePath, method, body) {
      const req = Readable.from(body !== undefined ? [Buffer.from(JSON.stringify(body))] : []);
      req.method = method;
      const res = { status: 0, headers: {}, text: "", writeHead(status, headers) { this.status = status; this.headers = headers || {}; }, end(text) { if (text !== undefined) this.text = String(text); } };
      await byPath[routePath].handler(req, res);
      return { status: res.status, body: res.text ? JSON.parse(res.text) : null };
    }
    const r = await call(SPINNER_API.canvas, "POST", { template: "feature-slice" });
    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true);
    assert.equal(r.body.canvas.nodes.length, 11);
    assert.equal(r.body.layoutMeta.hasSavedLayout, false);

    const saved = await call(SPINNER_API.canvasLayout, "POST", { template: "feature-slice", positions: { start: { x: 321, y: 456 } } });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.ok, true);
    assert.equal(saved.body.positions.start.x, 321);
    const r2 = await call(SPINNER_API.canvas, "POST", { template: "feature-slice" });
    const start2 = r2.body.canvas.nodes.find((n) => n.id === "start");
    assert.equal(start2.x, 321);
    assert.equal(start2.y, 456);
    assert.equal(r2.body.canvas.savedLayoutUsed, true);
    assert.equal(r2.body.layoutMeta.hasSavedLayout, true);

    const cleared = await call(SPINNER_API.canvasLayout, "POST", { template: "feature-slice", clear: true });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.cleared, true);
    const r3 = await call(SPINNER_API.canvas, "POST", { template: "feature-slice" });
    assert.equal(r3.body.canvas.nodes.find((n) => n.id === "start").x, 0);
    assert.equal(r3.body.layoutMeta.hasSavedLayout, false);

    const badTpl = await call(SPINNER_API.canvas, "POST", { template: "nope" });
    assert.equal(badTpl.status, 400);
    assert.equal(badTpl.body.errors[0].code, "SPINNER_E_INPUT");
    const badPos = await call(SPINNER_API.canvasLayout, "POST", { template: "feature-slice", positions: { start: { x: "a", y: 1 } } });
    assert.equal(badPos.status, 400);
    assert.equal(badPos.body.errors[0].code, "SPINNER_E_INPUT");
    const badLayoutTpl = await call(SPINNER_API.canvasLayout, "POST", { template: "nope", positions: { a: { x: 1, y: 2 } } });
    assert.equal(badLayoutTpl.status, 400);
    const noPos = await call(SPINNER_API.canvasLayout, "POST", { template: "feature-slice" });
    assert.equal(noPos.status, 400);
    const getCanvas = await call(SPINNER_API.canvas, "GET");
    assert.equal(getCanvas.status, 405);
    assert.equal(getCanvas.body.errors[0].code, "SPINNER_E_METHOD");
    const getLayout = await call(SPINNER_API.canvasLayout, "GET");
    assert.equal(getLayout.status, 405);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Client：conversation.view 注册「画布」标签（id spinner-canvas / order 25）且保留 settings.section", () => {
  const src = fs.readFileSync(path.join(root, "ui", "client.js"), "utf8");
  assert.ok(src.includes("slots.inject('conversation.view'"));
  assert.ok(src.includes("name: 'conversation.view'"));
  assert.ok(src.includes("id: 'spinner-canvas'"));
  assert.ok(src.includes("return '画布'"));
  assert.ok(src.includes("/api/spinner/canvas") && src.includes("/api/spinner/canvas-layout"));
  assert.ok(src.includes("SpinnerCanvas"));
  for (const forbidden of ["document.", "innerHTML", "dangerouslySetInnerHTML", "localStorage", "sessionStorage", "eval(", "new Function"]) {
    assert.equal(src.includes(forbidden), false, `client.js 不应包含 ${forbidden}`);
  }
  let captured = null;
  vm.runInNewContext(src, { window: { __ModuleLoader__: { load(cfg) { captured = cfg; } } }, console }, { filename: "ui/client.js" });
  const fakeReact = {
    createElement: function (type, props) { return { type, props }; },
    useState: function (v) { return [typeof v === "function" ? v() : v, function () {}]; },
    useEffect: function () {}, useCallback: function (f) { return f; }, useRef: function (v) { return { current: v }; }
  };
  const mod = captured.factory(() => fakeReact);
  const regs = [];
  const ctx = { slots: { inject(slotName, fn) { return fn(); }, register(meta, component) { regs.push({ meta, component }); return () => {}; } } };
  mod.apply(ctx);
  assert.equal(regs.length, 2);
  const cv = regs.find((r) => r.meta.name === "conversation.view");
  assert.ok(cv);
  assert.equal(cv.meta.id, "spinner-canvas");
  assert.equal(cv.meta.order, 25);
  assert.equal(typeof cv.meta.label, "function");
  assert.equal(cv.meta.label(), "画布");
  assert.equal(typeof cv.component, "function");
  const st = regs.find((r) => r.meta.name === "settings.section");
  assert.ok(st && st.meta.id === "spinner-settings");
});
