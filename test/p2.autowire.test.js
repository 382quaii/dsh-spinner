// P2 · auto-wire：wiringPlan（推荐适配器、未接线清单、候选匹配、冲突）与 autoWire 不修改原 IR。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { planWiring, autoWire, createSubagentAdapter, createRuntime, recommendedAdapterKind } from "../packages/forge-runtime/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const fixture = (name) => read(`fixtures/${name}.json`);
const template = (name) => read(`templates/${name}.json`);

test("planWiring：没有 subagent 适配器时 draft 未接线、canRun=false；提供后 canRun=true 且系统节点归 runtime", () => {
  const ir = fixture("valid-minimal");
  const bare = planWiring(ir, { adapters: [] });
  assert.equal(bare.canRun, false);
  assert.deepEqual(bare.unwired.map((u) => u.nodeId), ["draft"]);
  assert.match(bare.unwired[0].reason, /subagent/);
  const draft = bare.nodes.find((n) => n.nodeId === "draft");
  assert.equal(draft.adapter, "subagent");
  assert.equal(draft.wired, false);
  assert.deepEqual(bare.runtimeNodes, ["answer", "user_input"]);
  assert.equal(bare.summary.executableCount, 0);

  const adapter = createSubagentAdapter({ run: async () => ({}) });
  const wired = planWiring(ir, { adapters: [adapter] });
  assert.equal(wired.canRun, true);
  assert.deepEqual(wired.unwired, []);
  assert.equal(wired.nodes.find((n) => n.nodeId === "draft").wired, true);
  assert.equal(wired.summary.executableCount, 1);
});

test("runtime.start 在 requireWired 默认下拒绝未接线 IR（UNWIRED_NODES 携带 wiringPlan），requireWired=false 可跳过检查", () => {
  const rt = createRuntime();
  assert.throws(() => rt.start(fixture("valid-minimal"), { input: { topic: "x" } }), (e) => e.code === "UNWIRED_NODES" && e.wiringPlan && e.wiringPlan.unwired[0].nodeId === "draft");
  // 跳过接线检查后启动，运行到 draft 时没有适配器 → ADAPTER_NOT_FOUND 失败（不静默成功）
  const id = rt.start(fixture("valid-minimal"), { input: { topic: "x" }, requireWired: false });
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const s = rt.state(id);
      if (s.status !== "running") {
        clearInterval(timer);
        try {
          assert.equal(s.status, "failed");
          assert.equal(s.error.code, "ADAPTER_NOT_FOUND");
          resolve();
        } catch (e) {
          reject(e);
        }
      } else if (Date.now() - started > 2000) {
        clearInterval(timer);
        reject(new Error("timeout"));
      }
    }, 2);
  });
});

test("autoWire：填充 llm kind 缺失的 impl（audit 记录），不改原 IR、不自动加边", () => {
  const original = fixture("valid-minimal");
  original.nodes[1].kind = "llm";
  delete original.nodes[1].impl;
  // IL note: valid-minimal draft 原本是 atom/subagent，这里换成 kind=llm 测 auto-wire 的推荐填充（该 IR 不用于 validateIR）
  const before = JSON.stringify(original);
  const adapter = createSubagentAdapter({ run: async () => ({}) });
  const result = autoWire(original, { adapters: [adapter] });
  assert.equal(JSON.stringify(original), before, "autoWire 不修改入参");
  assert.equal(result.ir.nodes[1].impl, "subagent");
  assert.equal(result.audit.length, 1);
  assert.deepEqual({ action: result.audit[0].action, nodeId: result.audit[0].nodeId, after: result.audit[0].after, source: result.audit[0].source }, { action: "fill-impl", nodeId: "draft", after: "subagent", source: "auto-wire" });
  assert.equal(result.ir.edges.length, original.edges.length, "autoWire 不自动添加边");
  assert.equal(result.wiringPlan.canRun, true);
  assert.equal(result.wiringPlan.audit.length, 1);
});

test("planWiring：缺失输入端口按输出端口名做候选匹配——唯一候选给 suggested，多候选报 conflict，不自动改线", () => {
  const mkIr = (withSecondProducer) => ({
    nodes: [
      { id: "a", kind: "atom", impl: "subagent", schema: { input: { type: "object", properties: {} }, output: { type: "object", properties: { topic: { type: "string" } } } } },
      ...(withSecondProducer
        ? [{ id: "b", kind: "atom", impl: "subagent", schema: { input: { type: "object", properties: {} }, output: { type: "object", properties: { topic: { type: "string" } } } } }]
        : []),
      { id: "c", kind: "atom", impl: "subagent", schema: { input: { type: "object", properties: { topic: { type: "string" } } }, output: { type: "object", properties: {} } } }
    ],
    edges: []
  });
  const adapter = createSubagentAdapter({ run: async () => ({}) });
  const one = planWiring(mkIr(false), { adapters: [adapter] });
  const c1 = one.candidates.find((c) => c.nodeId === "c" && c.port === "topic");
  assert.equal(c1.status, "single-candidate");
  assert.equal(c1.suggested, "a.topic");
  assert.equal(one.conflicts.length, 0);
  // 有入边缺失端口的节点仍标 wired：但 candidates 给出提示（运行时会传 undefined；不擅自阻断）
  assert.equal(one.candidates.length, 1);

  const two = planWiring(mkIr(true), { adapters: [adapter] });
  const c2 = two.candidates.find((c) => c.nodeId === "c" && c.port === "topic");
  assert.equal(c2.status, "conflict");
  assert.deepEqual(c2.candidates, ["a.topic", "b.topic"]);
  assert.equal(two.conflicts.length, 1);
  assert.equal(two.conflicts[0].nodeId, "c");
  assert.equal(two.conflicts[0].reason.includes("人工选择"), true);
});

test("三个模板在提供 subagent 适配器时接线计划可运行；recommendAdapterKind 覆盖 kind/impl 映射", () => {
  const adapter = createSubagentAdapter({ run: async () => ({}) });
  for (const name of ["feature-slice", "repair-review-merge", "research-brief"]) {
    const plan = planWiring(template(name), { adapters: [adapter] });
    assert.equal(plan.canRun, true, `${name}: ${JSON.stringify(plan.unwired)}`);
    assert.equal(plan.unwired.length, 0);
    assert.equal(plan.nodes.some((n) => n.adapter === "human_gate"), name === "repair-review-merge" || name === "research-brief");
    assert.ok(plan.summary.executableCount >= 1);
  }
  assert.equal(recommendedAdapterKind({ kind: "atom", impl: "user_input" }), "runtime");
  assert.equal(recommendedAdapterKind({ kind: "atom", impl: "output" }), "runtime");
  assert.equal(recommendedAdapterKind({ kind: "branch" }), null);
  assert.equal(recommendedAdapterKind({ kind: "llm" }), "subagent");
  assert.equal(recommendedAdapterKind({ kind: "human_gate" }), "human_gate");
  assert.equal(recommendedAdapterKind({ kind: "atom", impl: "subagent" }), "subagent");
  assert.equal(recommendedAdapterKind({ kind: "atom", impl: "tool" }), "tool");
  assert.equal(recommendedAdapterKind({ kind: "atom", impl: "http" }), "http");
});
