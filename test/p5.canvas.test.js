// P5a 测试：只读可视化画布的视图模型、布局持久化、API 与 Client conversation.view 注册。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import { buildCanvasModel, computeLayers, nodeCategory, COLUMN_WIDTH, COLUMN_GAP, SIDES, SHAPE_SPECS, shapePath, pinAnchor, roundedOrthoPath, SIDE_NORMAL } from "../packages/forge-canvas/index.js";
import { contractHash } from "../packages/forge-authoring/contract.js";
import { applyOrgPattern } from "../packages/forge-org/index.js";
import {
  canvasLayoutsFile,
  readCanvasLayouts,
  writeCanvasLayouts,
  sanitizeLayoutPositions,
  preferencesFile,
  canvasDraftsFile,
  readCanvasDrafts,
  writeCanvasDrafts
} from "../src/dsh/preferences.js";
import { SPINNER_API, buildCanvas, createSpinnerApi, createSpinnerRoutes } from "../src/dsh/ui.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "dsh-spinner-p5-"));
const nodeById = (m, id) => m.nodes.find((n) => n.id === id);
const edgeById = (m, id) => m.edges.find((e) => e.id === id);

test("几何：六种矢量形状 / 四向引脚落在轮廓边界 / 正交折线圆角 path", () => {
  for (const [shape, spec] of Object.entries(SHAPE_SPECS)) {
    const d = shapePath(shape, spec.width, spec.height);
    assert.ok(typeof d === "string" && d.startsWith("M ") && d.endsWith("Z"), shape);
    for (const side of SIDES) {
      for (const t of [0.14, 0.5, 0.86]) {
        const a = pinAnchor(shape, spec.width, spec.height, side, t);
        assert.ok(a.x >= -0.01 && a.x <= spec.width + 0.01, shape + " " + side + " x");
        assert.ok(a.y >= -0.01 && a.y <= spec.height + 0.01, shape + " " + side + " y");
        const n = SIDE_NORMAL[side];
        if (n.nx === -1) assert.ok(a.x <= 34.01, shape + " left pin 应贴左边");
        if (n.nx === 1) assert.ok(a.x >= spec.width - 34.01, shape + " right pin 应贴右边");
        if (n.ny === -1) assert.ok(a.y <= 34.01, shape + " top pin 应贴上边");
        if (n.ny === 1) assert.ok(a.y >= spec.height - 34.01, shape + " bottom pin 应贴下边");
      }
    }
  }
  const p = roundedOrthoPath([{ x: 0, y: 0 }, { x: 0, y: 40 }, { x: 80, y: 40 }, { x: 80, y: 90 }], 8);
  assert.match(p, /^M 0 0 L 0 32 Q 0 40 8 40 L 72 40 Q 80 40 80 48 L 80 90$/);
  assert.equal(roundedOrthoPath([{ x: 1, y: 2 }, { x: 5, y: 2 }]), "M 1 2 L 5 2");
  // 回归：引脚 y 带浮点残差（7.2 + 1e-14）时，转角端点必须沿出边方向，而不是被微小残差带偏。
  const fp = roundedOrthoPath([{ x: 0, y: 0 }, { x: 0, y: 63 }, { x: 100, y: 63 }, { x: 100, y: 7.2 }, { x: 160, y: 7.2 + 1e-14 }], 8);
  assert.match(fp, /Q 100 7\.2 108 7\.2/);
  assert.equal(fp.includes("Q 100 7.2 108 15.2"), false);
});

test("画布模型 v2：feature-slice 单轴列布局 / 四向引脚 / 矢量形状 / 语义颜色 / 正交路由", () => {
  const ir = readJson("templates/feature-slice.json");
  const before = JSON.stringify(ir);
  const m = buildCanvasModel(ir, { templateId: "feature-slice" });
  assert.equal(m.schemaVersion, 2);
  assert.equal(m.layout.mode, "single-axis-lr");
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
  assert.equal(m.columns.length, 11);
  assert.deepEqual(m.columns.map((c) => c.label), ["R0", "R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "R9", "R10"]);
  for (const n of m.nodes) {
    assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
    assert.ok(Array.isArray(n.inputs) && Array.isArray(n.outputs));
    assert.ok(Array.isArray(n.pins) && n.pins.length === n.inputs.length + n.outputs.length);
    assert.ok(Array.isArray(n.badges));
    assert.ok(typeof n.shapePath === "string" && n.shapePath.startsWith("M "));
    assert.ok(n.width > 0 && n.height > 0);
    for (const p of n.pins) {
      assert.ok(SIDES.includes(p.side));
      assert.ok(p.x >= -0.01 && p.x <= n.width + 0.01 && p.y >= -0.01 && p.y <= n.height + 0.01);
      assert.ok(typeof p.color === "string" && p.color.startsWith("#"));
    }
  }
  const start = nodeById(m, "start");
  assert.equal(start.category, "input");
  assert.equal(start.shape, "pill");
  assert.equal(start.x, (COLUMN_WIDTH - start.width) / 2);
  assert.equal(start.layer, 0);
  assert.ok(start.outputs.some((p) => p.name === "request"));
  // 单轴 11 列：不折行/不蛇形——所有节点按 rank 从左到右严格递增，同层节点同列、垂直居中。
  const tests = nodeById(m, "write_tests");
  const accept = nodeById(m, "acceptance_check");
  assert.equal(tests.layer, 5);
  assert.equal(accept.layer, 6);
  assert.ok(tests.x > start.x && accept.x > tests.x);
  assert.ok(accept.x - tests.x <= COLUMN_WIDTH + COLUMN_GAP);
  const columnCenter = (n) => n.layer * (COLUMN_WIDTH + COLUMN_GAP) + COLUMN_WIDTH / 2;
  assert.ok(Math.abs((tests.x + tests.width / 2) - columnCenter(tests)) < 0.01);
  assert.ok(Math.abs((accept.x + accept.width / 2) - columnCenter(accept)) < 0.01);
  for (const n of m.nodes) {
    assert.ok(Math.abs(n.x - (n.layer * (COLUMN_WIDTH + COLUMN_GAP) + (COLUMN_WIDTH - n.width) / 2)) < 0.01);
  }
  assert.ok(m.bounds.width > 3500 && m.bounds.height < 700, "单行长图：宽而扁，不折行");
  // 分类
  assert.equal(nodeById(m, "route_contract").category, "branch");
  assert.equal(nodeById(m, "route_contract").shape, "hex");
  assert.equal(nodeById(m, "final_join").category, "join");
  assert.equal(nodeById(m, "final_join").shape, "circle");
  assert.equal(nodeById(m, "report").category, "output");
  assert.equal(nodeById(m, "report").shape, "pill");
  assert.equal(nodeById(m, "report").isOutput, true);
  assert.equal(nodeById(m, "write_tests").category, "atom");
  assert.equal(nodeById(m, "write_tests").shape, "chip");
  const joinNode = nodeById(m, "final_join");
  assert.equal(joinNode.join.strategy, "quorum(1)");
  assert.ok(joinNode.badges.some((b) => b.id === "strategy" && b.label === "quorum(1)"));
  // 四向端口：上下左右都实际用到；分支主出口→右，备选出口→下；对应汇合输入→上。
  const sidesUsed = new Set(m.edges.flatMap((e) => [e.from.side, e.to.side]));
  assert.deepEqual([...sidesUsed].sort(), ["bottom", "left", "right", "top"]);
  const branchNode = nodeById(m, "route_contract");
  const outSide = (node, name) => node.outputs.find((p) => p.name === name).side;
  const inSide = (node, name) => node.inputs.find((p) => p.name === name).side;
  assert.equal(outSide(branchNode, "ready"), "right");
  assert.equal(outSide(branchNode, "missing"), "bottom");
  assert.equal(inSide(joinNode, "contract_missing"), "top");
  assert.equal(inSide(joinNode, "acceptance_failed"), "top");
  assert.equal(inSide(nodeById(m, "clarify"), "request"), "left");
  // 边变体、语义颜色、线宽/虚线
  const branchEdge = edgeById(m, "e-route-ready-implement");
  assert.equal(branchEdge.variant, "branch");
  assert.equal(branchEdge.condition, 'contract_doc !== ""');
  assert.match(branchEdge.label, /^ready: contract_doc !== ""/);
  assert.equal(branchEdge.colorKey, "control");
  assert.equal(branchEdge.dash, "6 4");
  assert.equal(branchEdge.fromPortIndex, 0);
  const passEdge = edgeById(m, "e-route-accept-pass");
  assert.equal(passEdge.variant, "branch");
  assert.equal(passEdge.condition, "accepted === true");
  const missingEdge = edgeById(m, "e-route-contract-missing-join");
  assert.equal(missingEdge.from.side, "bottom");
  assert.equal(missingEdge.to.side, "top");
  const joinEdge = edgeById(m, "e-merge-join");
  assert.equal(joinEdge.variant, "join");
  assert.equal(joinEdge.label, "quorum(1)");
  const dataEdge = edgeById(m, "e-start-clarify");
  assert.equal(dataEdge.variant, "data");
  assert.equal(dataEdge.label, null);
  assert.equal(dataEdge.colorKey, "string");
  assert.equal(dataEdge.color, "#16a34a");
  assert.equal(dataEdge.dash, null);
  // 每条边都有正交路由（连续点共享 x 或 y），分支边有标签锚点。
  for (const e of m.edges) {
    assert.ok(Array.isArray(e.route) && e.route.length >= 2, e.id + " 应有路由");
    for (let i = 1; i < e.route.length; i += 1) {
      const a = e.route[i - 1], b = e.route[i];
      assert.ok(Math.abs(a.x - b.x) < 0.01 || Math.abs(a.y - b.y) < 0.01, e.id + " 路由应为正交");
    }
    assert.ok(e.routeLength > 0);
  }
  assert.ok(branchEdge.labelPoint && Number.isFinite(branchEdge.labelPoint.x));
  assert.equal(dataEdge.labelPoint, null);
  // 回归：六边形侧边引脚内缩 34px，stub 必须越过外接矩形 + 10px 安全边距再进入通道；
  // 否则路由退化成穿过节点的兜底折线（旧渲染里看起来「乱绕」的根因）。
  const rcNode = nodeById(m, "route_contract");
  assert.ok(branchEdge.route[1].x >= rcNode.x + rcNode.width + 10, "分支右引脚 stub 必须先走出六边形障碍盒");
  assert.ok(branchEdge.route.slice(1, -1).every((p) => !(p.x > rcNode.x && p.x < rcNode.x + rcNode.width && p.y > rcNode.y && p.y < rcNode.y + rcNode.height)), "中间路径点不得穿过节点内部（起止引脚在轮廓上除外）");
  assert.ok(m.bounds.width > 0 && m.bounds.height > 0);
  assert.ok(m.bounds.minX < 0 && m.bounds.minY < 0, "bounds 含 padding");
  assert.equal(m.savedLayoutUsed, false);
  // 模型不修改原 IR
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
  assert.equal(ask.shape, "octagon");
  assert.ok(ask.badges.some((b) => b.id === "human"));
  assert.equal(nodeById(repair, "merge_join").category, "join");
  assert.equal(nodeById(repair, "merge_join").shape, "circle");
  assert.equal(nodeById(repair, "route_need_info").shape, "hex");
  assert.equal(edgeById(repair, "e-route-need-ask").variant, "branch");
  assert.equal(edgeById(repair, "e-route-need-ask").from.side, "right");
  assert.equal(edgeById(repair, "e-route-need-join").from.side, "bottom");
  assert.equal(edgeById(repair, "e-route-need-join").to.side, "top");
  assert.equal(nodeById(repair, "info_join").shape, "circle");
  assert.ok(repair.validation.ok);

  const loop = buildCanvasModel(readJson("fixtures/valid-loop.json"));
  assert.equal(loop.stats.loops, 1);
  assert.equal(loop.loops[0].controller, "loop_main");
  assert.equal(loop.loops[0].id, "loop.revise");
  assert.equal(loop.loops[0].maxIterations, 10);
  assert.equal(loop.loops[0].termination.expression, "feedback.approved === true");
  assert.equal(nodeById(loop, "loop_main").category, "loop");
  assert.equal(nodeById(loop, "loop_main").shape, "ring");
  const back = loop.edges.find((e) => e.variant === "loop");
  assert.ok(back);
  assert.equal(back.kind, "back-edge");
  assert.match(back.label, /^↺ loop\.revise$/);
  assert.ok(Array.isArray(back.route) && back.route.length >= 2);
  assert.ok(back.labelPoint && Number.isFinite(back.labelPoint.x));
  assert.equal(back.colorKey, "loop");
  assert.equal(back.dash, "9 5");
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
    const initialStartX = r.body.canvas.nodes.find((n) => n.id === "start").x;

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
    assert.equal(r3.body.canvas.nodes.find((n) => n.id === "start").x, initialStartX);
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
  assert.ok(src.includes("cvRouteAllEdges") && src.includes("sp-cv-minimap") && src.includes("sp-cv-leg-btn"));
  assert.ok(src.includes("单轴") && src.includes("整理"));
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

test("P5c 连线草稿：add-edge / remove-edge / set-edges 撤销 / reset 与损坏回退", () => {
  const dir = tmpDir();
  try {
    const templateBefore = fs.readFileSync(path.join(root, "templates", "feature-slice.json"), "utf8");
    const api = createSpinnerApi({
      preferencesFile: path.join(dir, "preferences.json"),
      layoutsFile: path.join(dir, "canvas-layouts.json"),
      draftsFile: path.join(dir, "canvas-drafts.json")
    });
    const first = api.canvas({ template: "feature-slice" });
    assert.equal(first.draftMeta.exists, false);
    assert.equal(first.canvas.edges.length, 25);
    assert.equal(api.canvas({ template: "feature-slice", op: {} }).canvas.edges.length, 25);

    const added = api.editCanvas({ template: "feature-slice", op: { type: "add-edge", from: { node: "clarify", port: "open_questions" }, to: { node: "implement", port: "requirements" } } });
    assert.equal(added.ok, true);
    assert.equal(added.edit.edgeId, "e-ui-1");
    assert.equal(added.canvas.edges.length, 26);
    assert.equal(added.draftMeta.exists, true);
    const newEdge = added.canvas.edges.find((e) => e.id === "e-ui-1");
    assert.equal(newEdge.kind, "data");
    assert.equal(newEdge.raw.data.type, "array");
    assert.equal(newEdge.from.node, "clarify");
    assert.equal(newEdge.from.port, "open_questions");
    const reread = api.canvas({ template: "feature-slice" });
    assert.equal(reread.draftMeta.exists, true);
    assert.equal(reread.canvas.edges.length, 26);
    assert.equal(fs.readFileSync(path.join(root, "templates", "feature-slice.json"), "utf8"), templateBefore, "模板文件不得被修改");
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "canvas-drafts.json"), "utf8")).drafts["feature-slice"].ir.edges.length, 26);
    assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith(".tmp")).length, 0);

    // 分支输出 → control 边；重复、自连、坏端口、坏节点都被拒绝。
    const ctrl = api.editCanvas({ template: "feature-slice", op: { type: "add-edge", from: { node: "route_contract", port: "ready" }, to: { node: "verify_none", port: "x" } } });
    assert.equal(ctrl.ok, false);
    assert.equal(ctrl.errors[0].code, "SPINNER_E_EDIT");
    const dup = api.editCanvas({ template: "feature-slice", op: { type: "add-edge", from: { node: "start", port: "request" }, to: { node: "clarify", port: "request" } } });
    assert.equal(dup.ok, false);
    assert.match(dup.errors[0].message, /已存在相同连线/);
    assert.equal(api.editCanvas({ template: "feature-slice", op: { type: "add-edge", from: { node: "start", port: "request" }, to: { node: "start", port: "request" } } }).ok, false);
    assert.equal(api.editCanvas({ template: "feature-slice", op: { type: "add-edge", from: { node: "start", port: "nope" }, to: { node: "clarify", port: "request" } } }).ok, false);
    assert.equal(api.editCanvas({ template: "feature-slice", op: { type: "add-edge", from: { node: "start", port: "request" }, to: { node: "clarify", port: "nope" } } }).ok, false);
    assert.equal(api.editCanvas({ template: "feature-slice", op: { type: "bogus" } }).ok, false);
    assert.equal(api.editCanvas({ template: "nope", op: { type: "reset" } }).ok, false);

    const beforeRemove = added.canvas.edges.map((e) => e.raw);
    const removed = api.editCanvas({ template: "feature-slice", op: { type: "remove-edge", edgeId: "e-start-clarify" } });
    assert.equal(removed.ok, true);
    assert.equal(removed.canvas.edges.length, 25);
    assert.equal(removed.canvas.edges.some((e) => e.id === "e-start-clarify"), false);
    assert.equal(api.editCanvas({ template: "feature-slice", op: { type: "remove-edge", edgeId: "nope" } }).ok, false);
    // 撤销：set-edges 恢复完整快照（含视图重建）
    const undone = api.editCanvas({ template: "feature-slice", op: { type: "set-edges", edges: beforeRemove } });
    assert.equal(undone.ok, true);
    assert.equal(undone.canvas.edges.length, 26);
    assert.ok(undone.canvas.edges.some((e) => e.id === "e-start-clarify"));
    assert.equal(api.editCanvas({ template: "feature-slice", op: { type: "set-edges", edges: [{ id: "bad" }] } }).ok, false);
    // 恢复模板：清空草稿，回到 25 条原始边
    const reset = api.editCanvas({ template: "feature-slice", op: { type: "reset" } });
    assert.equal(reset.ok, true);
    assert.equal(reset.draftMeta.exists, false);
    assert.equal(reset.canvas.edges.length, 25);
    assert.equal(api.canvas({ template: "feature-slice" }).draftMeta.exists, false);

    // 存储：路径、原子写、损坏回退
    const env = { DSH_HOME: path.join("C:", "custom-dsh") };
    assert.equal(canvasDraftsFile(env), path.join("C:", "custom-dsh", "storages", "dsh-spinner", "canvas-drafts.json"));
    const df = path.join(dir, "x", "canvas-drafts.json");
    const empty = readCanvasDrafts(df);
    assert.deepEqual({ exists: empty.exists, error: empty.error, drafts: empty.drafts }, { exists: false, error: null, drafts: {} });
    writeCanvasDrafts(df, { "feature-slice": { ir: { nodes: [], edges: [] }, updatedAt: "2026-12-19T00:00:00.000Z" } });
    assert.equal(readCanvasDrafts(df).drafts["feature-slice"].updatedAt, "2026-12-19T00:00:00.000Z");
    assert.deepEqual(fs.readdirSync(path.dirname(df)), ["canvas-drafts.json"]);
    fs.writeFileSync(df, "{broken", "utf8");
    const corrupt = readCanvasDrafts(df);
    assert.deepEqual(corrupt.drafts, {});
    assert.match(corrupt.error, /连线草稿文件已损坏/);
    assert.equal(readCanvasDrafts(path.join(dir, "x", "canvas-drafts.json")).exists, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("P5c-2 手动转折点：只存视图元数据 set/remove/clear，随画布返回 bends", () => {
  const dir = tmpDir();
  try {
    const api = createSpinnerApi({
      preferencesFile: path.join(dir, "preferences.json"),
      layoutsFile: path.join(dir, "canvas-layouts.json"),
      draftsFile: path.join(dir, "canvas-drafts.json"),
      bendsFile: path.join(dir, "canvas-bends.json")
    });
    const before = api.canvas({ template: "feature-slice" });
    assert.deepEqual(before.bends, {});
    const set = api.updateCanvasBends({ template: "feature-slice", op: "set", edgeId: "e-start-implement", points: [{ x: 300.005, y: 100.444 }, { x: 500, y: 100 }] });
    assert.equal(set.ok, true);
    assert.equal(set.bends["e-start-implement"].length, 2);
    assert.equal(set.bends["e-start-implement"][0].x, 300.01);
    const after = api.canvas({ template: "feature-slice" });
    assert.equal(after.bends["e-start-implement"].length, 2);
    assert.equal(after.canvas.edges.length, 25, "转折点不改 IR/边数量");
    assert.equal(fs.readFileSync(path.join(root, "templates", "feature-slice.json"), "utf8").includes("canvas-bends"), false);
    // 其它模板互不影响
    assert.deepEqual(api.canvas({ template: "research-brief" }).bends, {});
    // 删除某条边的转折点
    const removed = api.updateCanvasBends({ template: "feature-slice", op: "remove", edgeId: "e-start-implement" });
    assert.equal(removed.ok, true);
    assert.deepEqual(removed.bends, {});
    // 再设后 clear
    api.updateCanvasBends({ template: "feature-slice", op: "set", edgeId: "e-start-clarify", points: [{ x: 10, y: 20 }] });
    const cleared = api.updateCanvasBends({ template: "feature-slice", op: "clear" });
    assert.equal(cleared.ok, true);
    assert.deepEqual(cleared.bends, {});
    assert.equal(api.updateCanvasBends({ template: "feature-slice", op: "bogus" }).ok, false);
    assert.equal(api.updateCanvasBends({ template: "nope", op: "clear" }).ok, false);
    assert.equal(api.updateCanvasBends({ template: "feature-slice", op: "set", edgeId: "e-x", points: [{ x: "a", y: 1 }] }).ok, false);
    const json = JSON.parse(fs.readFileSync(path.join(dir, "canvas-bends.json"), "utf8"));
    assert.equal(json.version, 1);
    assert.deepEqual(json.bends, {});
    fs.writeFileSync(path.join(dir, "canvas-bends.json"), "{broken", "utf8");
    const cur = api.canvas({ template: "feature-slice" });
    assert.deepEqual(cur.bends, {});
    assert.match(cur.bendsMeta.error, /连线转折点文件已损坏/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
