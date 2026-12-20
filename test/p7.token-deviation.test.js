import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  normalizeTokenDeviationOptions,
  resolveTokenEstimates,
  buildTokenDeviationReport,
  aggregateTokenDeviation,
  TOKEN_DEVIATION_TARGET,
  createRuntime,
  createSubagentAdapter
} from "../packages/forge-runtime/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(root, "fixtures", `${name}.json`), "utf8"));
const template = (name) => JSON.parse(fs.readFileSync(path.join(root, "templates", `${name}.json`), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, { timeout = 2000, label = "condition" } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return;
    await sleep(5);
  }
  throw new Error(`waitFor timeout: ${label}`);
}

test("A2 选项归一：默认 enabled/deepseek/0.2；false 禁用；非法值抛 TypeError", () => {
  const d = normalizeTokenDeviationOptions(undefined);
  assert.equal(d.enabled, true);
  assert.equal(d.dialect, "deepseek");
  assert.equal(d.target, TOKEN_DEVIATION_TARGET);
  assert.equal(d.target, 0.2);
  assert.equal(d.estimates, null);
  assert.equal(normalizeTokenDeviationOptions(true).enabled, true);
  assert.equal(normalizeTokenDeviationOptions(false).enabled, false);
  const o = normalizeTokenDeviationOptions({ enabled: false, dialect: "claude", target: 0.1, estimates: { clarify: 100 }, total: 300 });
  assert.deepEqual({ enabled: o.enabled, dialect: o.dialect, target: o.target, estimates: o.estimates, total: o.total }, { enabled: false, dialect: "claude", target: 0.1, estimates: { clarify: 100 }, total: 300 });
  assert.equal(normalizeTokenDeviationOptions({ dialect: "gpt" }).dialect, "gpt");
  assert.throws(() => normalizeTokenDeviationOptions("x"), TypeError);
  assert.throws(() => normalizeTokenDeviationOptions({ dialect: "" }), TypeError);
  assert.throws(() => normalizeTokenDeviationOptions({ target: -0.1 }), TypeError);
  assert.throws(() => normalizeTokenDeviationOptions({ target: NaN }), TypeError);
  assert.throws(() => normalizeTokenDeviationOptions({ estimates: { clarify: -1 } }), TypeError);
  assert.throws(() => normalizeTokenDeviationOptions({ estimates: { clarify: "100" } }), TypeError);
  assert.throws(() => normalizeTokenDeviationOptions({ estimates: [] }), TypeError);
  assert.throws(() => normalizeTokenDeviationOptions({ total: 0 }), TypeError);
});

test("A2 估算来源：编译器节点估算（deepseek / 换方言）与显式 estimates 覆盖", () => {
  const ir = template("feature-slice");
  const ds = resolveTokenEstimates(ir, normalizeTokenDeviationOptions({ dialect: "deepseek" }));
  assert.equal(ds.ok, true);
  assert.equal(ds.source, "compiler");
  assert.equal(ds.dialect, "deepseek");
  assert.equal(ds.total, 2503);
  assert.equal(ds.nodes.clarify, 160);
  assert.equal(ds.nodes.write_contract, 180);
  assert.equal(ds.nodes.implement, 161);
  assert.ok(ds.estimator && typeof ds.estimator.id === "string");
  const claude = resolveTokenEstimates(ir, normalizeTokenDeviationOptions({ dialect: "claude" }));
  assert.equal(claude.ok, true);
  assert.equal(claude.dialect, "claude");
  assert.ok(claude.total > 0);
  const ex = resolveTokenEstimates(ir, normalizeTokenDeviationOptions({ estimates: { clarify: 100, implement: 200 } }));
  assert.equal(ex.ok, true);
  assert.equal(ex.source, "provided");
  assert.equal(ex.total, 300);
  assert.deepEqual(ex.nodes, { clarify: 100, implement: 200 });
  assert.equal(resolveTokenEstimates(ir, normalizeTokenDeviationOptions({ estimates: { clarify: 100 }, total: 999 })).total, 999);
  const bad = resolveTokenEstimates(ir, normalizeTokenDeviationOptions({ dialect: "nope-no-such-dialect" }));
  assert.equal(bad.ok, false);
  assert.ok(bad.error.code === "TOKEN_ESTIMATE_COMPILE_FAILED" || bad.error.code === "TOKEN_ESTIMATE_COMPILER_ERROR");
  assert.equal(resolveTokenEstimates(ir, normalizeTokenDeviationOptions(false)).ok, false);
});

test("A2 偏差口径：promptTokens 优先、无 promptTokens 退回 tokens(basis=total)、20% 边界", () => {
  const estimates = { ok: true, source: "provided", dialect: "deepseek", total: 300, nodes: { clarify: 100, implement: 200 }, estimator: { id: "test" } };
  const usage = {
    clarify: { tokens: 150, promptTokens: 120, completionTokens: 30, calls: 1, hasPromptTokens: true },
    implement: { tokens: 300, calls: 1, hasPromptTokens: false }
  };
  const r = buildTokenDeviationReport({ estimates, dialect: "deepseek", templateId: "feature-slice", targetTolerance: 0.2, usageNodes: usage });
  assert.equal(r.status, "measured");
  assert.equal(r.enabled, true);
  assert.equal(r.templateId, "feature-slice");
  assert.equal(r.dialect, "deepseek");
  assert.equal(r.targetTolerance, 0.2);
  assert.equal(r.totals.comparableNodes, 2);
  assert.equal(r.totals.estimatedTokens, 300);
  assert.equal(r.totals.actualTokens, 420);
  assert.equal(r.totals.basis, "mixed");
  assert.ok(Math.abs(r.totals.deviation - 0.4) < 1e-9);
  assert.equal(r.totals.withinTarget, false);
  const c = r.nodes.find((n) => n.id === "clarify");
  assert.equal(c.basis, "prompt");
  assert.equal(c.actualComparedTokens, 120);
  assert.equal(c.actualPromptTokens, 120);
  assert.equal(c.actualTotalTokens, 150);
  assert.ok(Math.abs(c.deviation - 0.2) < 1e-9);
  assert.equal(c.withinTarget, true, "恰好 20% 算在目标内（<=）");
  const i = r.nodes.find((n) => n.id === "implement");
  assert.equal(i.basis, "total");
  assert.equal(i.actualComparedTokens, 300);
  assert.ok(Math.abs(i.deviation - 0.5) < 1e-9);
  assert.equal(i.withinTarget, false);
  assert.ok(r.byTemplate["feature-slice"]);
  assert.ok(r.byDialect.deepseek);
  assert.equal(r.byTemplate["feature-slice"].deviation, r.totals.deviation);

  const justOut = buildTokenDeviationReport({ estimates: { ok: true, nodes: { n: 100 }, total: 100 }, usageNodes: { n: { tokens: 121, promptTokens: 121, hasPromptTokens: true } } });
  assert.equal(justOut.nodes[0].withinTarget, false);
  assert.ok(Math.abs(justOut.nodes[0].absDeviation - 0.21) < 1e-9);
  const justIn = buildTokenDeviationReport({ estimates: { ok: true, nodes: { n: 100 }, total: 100 }, usageNodes: { n: { tokens: 80, promptTokens: 80, hasPromptTokens: true } } });
  assert.equal(justIn.nodes[0].withinTarget, true);
  assert.ok(Math.abs(justIn.nodes[0].deviation + 0.2) < 1e-9);
});

test("A2 不可比 / 无 usage / 未声明估算 / 编译器不可用 状态", () => {
  const est = { ok: true, source: "provided", nodes: { a: 100, b: 200 }, total: 300 };
  const r = buildTokenDeviationReport({ estimates: est, usageNodes: { a: { tokens: 0, calls: 0 }, b: { tokens: 100, promptTokens: 0, hasPromptTokens: true }, zz: { tokens: 50 } } });
  assert.equal(r.status, "no-usage");
  assert.equal(r.totals.comparableNodes, 0);
  assert.equal(r.totals.deviation, null);
  assert.equal(r.totals.withinTarget, null);
  assert.equal(r.totals.basis, null);
  const a = r.nodes.find((n) => n.id === "a");
  assert.equal(a.hasEstimate, true);
  assert.equal(a.hasUsage, false);
  assert.equal(a.comparable, false);
  assert.equal(a.deviation, null);
  const b = r.nodes.find((n) => n.id === "b");
  assert.equal(b.hasUsage, true);
  assert.equal(b.basis, "prompt");
  assert.equal(b.comparable, false, "实际为 0 不做相对偏差");
  const zz = r.nodes.find((n) => n.id === "zz");
  assert.equal(zz.hasEstimate, false);
  assert.equal(zz.hasUsage, true);
  assert.equal(zz.comparable, false);
  assert.equal(zz.deviation, null);
  assert.equal(r.totals.nodesWithEstimate, 2);
  assert.equal(r.totals.nodesWithUsage, 2);
  assert.equal(r.estimatedTotalTokens, 300);

  const unavailable = buildTokenDeviationReport({ estimates: { ok: false, error: { code: "TOKEN_ESTIMATE_COMPILE_FAILED", message: "boom" } }, templateId: "t" });
  assert.equal(unavailable.status, "unavailable");
  assert.equal(unavailable.error.code, "TOKEN_ESTIMATE_COMPILE_FAILED");
  const disabled = buildTokenDeviationReport({ enabled: false });
  assert.equal(disabled.status, "disabled");
  assert.equal(disabled.enabled, false);
});

test("A2 跨 run 汇总：按模板 / 方言 / 节点聚合，忽略未实测报告", () => {
  const est = (nodes) => ({ ok: true, source: "provided", nodes, total: Object.values(nodes).reduce((a, b) => a + b, 0) });
  const r1 = buildTokenDeviationReport({ templateId: "feature-slice", dialect: "deepseek", targetTolerance: 0.2, estimates: est({ clarify: 100, implement: 200 }), usageNodes: { clarify: { tokens: 110, promptTokens: 110, hasPromptTokens: true }, implement: { tokens: 180, promptTokens: 180, hasPromptTokens: true } } });
  const r2 = buildTokenDeviationReport({ templateId: "research-brief", dialect: "deepseek", targetTolerance: 0.2, estimates: est({ clarify: 100, research: 300 }), usageNodes: { clarify: { tokens: 90, promptTokens: 90, hasPromptTokens: true }, research: { tokens: 330, promptTokens: 330, hasPromptTokens: true } } });
  const r3 = buildTokenDeviationReport({ templateId: "repair-review-merge", dialect: "claude", estimates: est({ diagnose: 50 }), usageNodes: { diagnose: { tokens: 60, promptTokens: 60, hasPromptTokens: true } } });
  const noUsage = buildTokenDeviationReport({ templateId: "x", estimates: est({ a: 10 }), usageNodes: {} });
  const agg = aggregateTokenDeviation([r1, r2, r3, noUsage, { status: "disabled", enabled: false }, null]);
  assert.equal(agg.runs, 3);
  assert.equal(agg.targetTolerance, 0.2);
  assert.equal(agg.totals.comparableNodes, 5);
  assert.equal(agg.totals.estimatedTokens, 100 + 200 + 100 + 300 + 50);
  assert.equal(agg.totals.actualTokens, 110 + 180 + 90 + 330 + 60);
  assert.ok(Math.abs(agg.totals.deviation - (770 - 750) / 750) < 1e-9);
  assert.deepEqual(Object.keys(agg.byTemplate).sort(), ["feature-slice", "repair-review-merge", "research-brief"]);
  assert.equal(agg.byTemplate["feature-slice"].estimatedTokens, 300);
  assert.equal(agg.byTemplate["feature-slice"].actualTokens, 290);
  assert.equal(agg.byTemplate["feature-slice"].withinTarget, true);
  assert.equal(agg.byTemplate["research-brief"].withinTarget, true);
  assert.equal(agg.byDialect.deepseek.comparableNodes, 4);
  assert.equal(agg.byDialect.deepseek.estimatedTokens, 700);
  assert.equal(agg.byDialect.claude.comparableNodes, 1);
  assert.equal(agg.nodes.clarify.comparableNodes, 2, "同名节点跨 run 合并");
  assert.equal(agg.nodes.clarify.estimatedTokens, 200);
  assert.equal(agg.nodes.clarify.actualTokens, 200);
  assert.equal(agg.nodes.clarify.deviation, 0);
  assert.equal(aggregateTokenDeviation([]).totals.comparableNodes, 0);
  assert.equal(aggregateTokenDeviation([]).totals.deviation, null);
});

test("A2 runtime：适配器 ctx.consume 上报 usage → usage.nodes 按节点聚合 → state.tokenDeviation 偏差报告（promptTokens 口径）", async () => {
  const ir = fixture("valid-minimal");
  const calls = [];
  const adapter = createSubagentAdapter({
    run: async (node, input, ctx) => {
      calls.push(node.id);
      if (node.id === "draft") {
        ctx.consume({ tokens: 200, promptTokens: 120, completionTokens: 80, calls: 1 });
      }
      return { draft: "ok" };
    }
  });
  const rt = createRuntime();
  const id = rt.start(ir, { adapters: [adapter], input: { topic: "hi" }, tokenDeviation: { estimates: { draft: 100 } } });
  await waitFor(() => rt.state(id).status === "completed", { label: "run completed" });
  const s = rt.state(id);
  assert.deepEqual(calls, ["draft"]);
  assert.equal(s.usage.total.tokens, 200);
  assert.equal(s.usage.nodes.draft.tokens, 200);
  assert.equal(s.usage.nodes.draft.promptTokens, 120);
  assert.equal(s.usage.nodes.draft.completionTokens, 80);
  assert.equal(s.usage.nodes.draft.hasPromptTokens, true);
  const td = s.tokenDeviation;
  assert.equal(td.enabled, true);
  assert.equal(td.status, "measured");
  assert.equal(td.dialect, "deepseek");
  assert.equal(td.templateId, "tpl.minimal");
  assert.equal(td.totals.comparableNodes, 1);
  assert.equal(td.totals.estimatedTokens, 100);
  assert.equal(td.totals.actualTokens, 120);
  assert.ok(Math.abs(td.totals.deviation - 0.2) < 1e-9);
  assert.equal(td.totals.withinTarget, true);
  assert.equal(td.totals.basis, "prompt");
  const n = td.nodes.find((x) => x.id === "draft");
  assert.equal(n.estimatedPromptTokens, 100);
  assert.equal(n.actualPromptTokens, 120);
  assert.equal(n.actualTotalTokens, 200);
  assert.equal(n.actualComparedTokens, 120);
  assert.equal(n.basis, "prompt");
  assert.ok(Math.abs(n.deviation - 0.2) < 1e-9);
  assert.equal(n.withinTarget, true);
  assert.deepEqual(td.byTemplate["tpl.minimal"].estimatedTokens, 100);
  assert.ok(td.byDialect.deepseek);
  const snap = rt.getRunSnapshot(id);
  assert.equal(snap.state.tokenDeviation.totals.actualTokens, 120);
});

test("A2 runtime：没上报 promptTokens 时退回 tokens 总量（basis=total）并如实标出超出 20%；多次 consume 累加", async () => {
  const ir = fixture("valid-minimal");
  const adapter = createSubagentAdapter({
    run: async (node, input, ctx) => {
      if (node.id === "draft") {
        ctx.consume({ tokens: 60 });
        ctx.consume({ tokens: 90 });
      }
      return { draft: "ok" };
    }
  });
  const rt = createRuntime();
  const id = rt.start(ir, { adapters: [adapter], input: { topic: "hi" }, tokenDeviation: { estimates: { draft: 100 }, target: 0.2 } });
  await waitFor(() => rt.state(id).status === "completed", { label: "run completed" });
  const s = rt.state(id);
  assert.equal(s.usage.nodes.draft.tokens, 150);
  assert.equal(s.usage.nodes.draft.hasPromptTokens, false);
  const td = s.tokenDeviation;
  assert.equal(td.status, "measured");
  assert.equal(td.totals.basis, "total");
  assert.equal(td.totals.actualTokens, 150);
  assert.ok(Math.abs(td.totals.deviation - 0.5) < 1e-9);
  assert.equal(td.totals.withinTarget, false);
  assert.equal(td.nodes[0].basis, "total");
  assert.equal(td.nodes[0].withinTarget, false);
});

test("A2 runtime：tokenDeviation:false 关闭；模板/方言字段来自 IR 与选项；初始 no-usage 报告", () => {
  const ir = template("feature-slice");
  const rt = createRuntime();
  const id = rt.start(ir, { adapters: [], autoRun: false, requireWired: false, tokenDeviation: { estimates: { clarify: 100 } } });
  const s = rt.state(id);
  assert.equal(s.tokenDeviation.status, "no-usage");
  assert.equal(s.tokenDeviation.templateId, "tpl.feature-slice");
  assert.equal(s.tokenDeviation.dialect, "deepseek");
  assert.ok(s.tokenDeviation.byTemplate["tpl.feature-slice"]);
  assert.equal(s.tokenDeviation.totals.nodesWithEstimate, 1);
  assert.equal(s.tokenDeviation.estimatedTotalTokens, 100);
  const id2 = rt.start(ir, { adapters: [], autoRun: false, requireWired: false, tokenDeviation: { dialect: "claude", estimates: { clarify: 100 } } });
  assert.equal(rt.state(id2).tokenDeviation.dialect, "claude");
  assert.ok(rt.state(id2).tokenDeviation.byDialect.claude);
  const id3 = rt.start(ir, { adapters: [], autoRun: false, requireWired: false, tokenDeviation: false });
  assert.equal(rt.state(id3).tokenDeviation.status, "disabled");
  assert.equal(rt.state(id3).tokenDeviation.enabled, false);
  assert.throws(() => rt.start(ir, { adapters: [], autoRun: false, requireWired: false, tokenDeviation: { target: -1 } }), TypeError);
});

test("A2 runtime：默认选项用编译器估算（模板可解析出节点估算、初始 no-usage）；自定义方言不可用时 status=unavailable", () => {
  const ir = template("feature-slice");
  const rt = createRuntime();
  const id = rt.start(ir, { adapters: [], autoRun: false, requireWired: false });
  const td = rt.state(id).tokenDeviation;
  assert.equal(td.status, "no-usage");
  assert.equal(td.estimateSource, "compiler");
  assert.equal(td.estimatedTotalTokens, 2503);
  assert.equal(td.totals.nodesWithEstimate, 6);
  assert.ok(td.nodes.some((n) => n.id === "clarify" && n.estimatedPromptTokens === 160));
  const bad = rt.start(ir, { adapters: [], autoRun: false, requireWired: false, tokenDeviation: { dialect: "nope" } });
  const td2 = rt.state(bad).tokenDeviation;
  assert.equal(td2.status, "unavailable");
  assert.ok(td2.error && /TOKEN_ESTIMATE_/.test(td2.error.code));
  assert.equal(td2.totals.comparableNodes, 0);
});
