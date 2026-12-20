// 三层抽象可执行：block/coarse 展开（编译器 + runtime）、inject/export 边界、内置组合块。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateIR } from "../packages/core-contracts/validate.js";
import { flattenIR, hasBlockNodes } from "../packages/forge-authoring/flatten.js";
import { withBuiltinBlocks, builtinBlockIds, BUILTIN_BLOCK_DEFINITIONS } from "../packages/forge-authoring/builtin-blocks.js";
import { compileAll } from "../packages/forge-authoring/compiler.js";
import { contractHash } from "../packages/forge-authoring/contract.js";
import { createRuntime, createSubagentAdapter } from "../packages/forge-runtime/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(root, "fixtures", name + ".json"), "utf8"));
const strObj = (props, required = Object.keys(props)) => ({ type: "object", properties: Object.fromEntries(props.map((p) => [p, { type: "string" }])), required });

function composedIR(which = "review") {
  const ir = fixture("valid-minimal");
  const block = which === "review"
    ? { id: "review", label: "通用评审", kind: "block", ref: "block.review", inject: ["subject"], export: ["report", "verdict"], schema: { input: strObj(["subject"]), output: strObj(["report", "verdict"]) } }
    : { id: "test_fix", label: "测试修复", kind: "block", ref: "block.test-fix", inject: ["failure"], export: ["patch", "test_report"], schema: { input: strObj(["failure"]), output: strObj(["patch", "test_report"]) } };
  const inputPort = which === "review" ? "subject" : "failure";
  ir.nodes = [ir.nodes[0], block, ir.nodes[2]];
  ir.edges = [
    { id: "e-input-block", from: { node: "user_input", port: "topic" }, to: { node: block.id, port: inputPort }, kind: "data", data: { type: "string" } },
    { id: "e-block-answer", from: { node: block.id, port: which === "review" ? "report" : "patch" }, to: { node: "answer", port: "text" }, kind: "data", data: { type: "string" } }
  ];
  ir.contract.budget.tokens = 50000;
  return withBuiltinBlocks(ir);
}

test("内置组合块：block.review / block.test-fix 定义完整且 withBuiltinBlocks 不修改入参", () => {
  assert.deepEqual(builtinBlockIds(), ["block.review", "block.test-fix"]);
  for (const def of Object.values(BUILTIN_BLOCK_DEFINITIONS)) {
    assert.equal(def.layer, "block");
    assert.ok(def.nodes.length >= 2 && def.edges.length >= 1);
    for (const n of def.nodes) { assert.equal(n.kind, "atom"); assert.ok(n.schema?.input && n.schema?.output); assert.ok(n.intent?.goal); }
  }
  const raw = fixture("valid-minimal");
  const before = JSON.stringify(raw);
  const merged = withBuiltinBlocks(raw);
  assert.deepEqual(Object.keys(merged.definitions).sort(), ["block.review", "block.test-fix"]);
  assert.equal(raw.definitions, undefined, "withBuiltinBlocks 不修改入参");
  assert.equal(JSON.stringify(raw), before);
  assert.notEqual(merged.definitions, raw.definitions);
  merged.definitions["block.review"].layer = "coarse";
  assert.equal(BUILTIN_BLOCK_DEFINITIONS["block.review"].layer, "block", "定义深拷贝，改副本不污染内置常量");
});

test("flattenIR：block 节点展开为原子子图，inject/export 边界同名映射，嵌套块前缀唯一", () => {
  const ir = composedIR("review");
  const v = validateIR(ir);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(hasBlockNodes(ir), true);
  const flat = flattenIR(ir);
  assert.equal(flat.ok, true, JSON.stringify(flat.errors));
  assert.deepEqual(flat.expanded.map((x) => x.nodeId), ["review"]);
  assert.deepEqual(flat.expanded[0].inputs, ["subject"]);
  assert.deepEqual(flat.expanded[0].outputs, ["report", "verdict"]);
  const ids = flat.ir.nodes.map((n) => n.id).sort();
  assert.deepEqual(ids, ["answer", "review__inspect", "review__summarize", "user_input"]);
  assert.ok(flat.ir.nodes.every((n) => n.kind !== "block" && n.kind !== "coarse"));
  assert.equal(flat.ir.definitions, undefined);
  assert.equal(validateIR(flat.ir).ok, true, JSON.stringify(validateIR(flat.ir).errors));
  // 外部边按 inject/export 同名映射到块内原子
  const inEdge = flat.ir.edges.find((e) => e.id === "e-input-block");
  assert.deepEqual([inEdge.from, inEdge.to], [{ node: "user_input", port: "topic" }, { node: "review__inspect", port: "subject" }]);
  const outEdge = flat.ir.edges.find((e) => e.id === "e-block-answer");
  assert.deepEqual([outEdge.from, outEdge.to], [{ node: "review__summarize", port: "report" }, { node: "answer", port: "text" }]);
  // 内部边加前缀
  assert.ok(flat.ir.edges.some((e) => e.id === "review__e-inspect-summarize-findings" && e.from.node === "review__inspect" && e.to.node === "review__summarize"));
  // 原始 IR 未被修改
  assert.equal(hasBlockNodes(ir), true);
  assert.equal(ir.nodes.length, 3);

  const tf = flattenIR(composedIR("test-fix"));
  assert.equal(tf.ok, true, JSON.stringify(tf.errors));
  assert.deepEqual(tf.ir.nodes.map((n) => n.id).sort(), ["answer", "test_fix__analyze", "test_fix__fix", "test_fix__verify", "user_input"]);
  const patchOut = tf.ir.edges.find((e) => e.id === "e-block-answer");
  assert.deepEqual(patchOut.from, { node: "test_fix__fix", port: "patch" });
  // 内部节点不再参与顶层 isOutput 判定
  assert.ok(tf.ir.nodes.filter((n) => n.id !== "answer").every((n) => n.isOutput !== true));
});

test("flattenIR 错误路径：inject 指向不存在的内部端口 / 缺失定义", () => {
  const ir = composedIR("review");
  ir.nodes[1].inject = ["nope"];
  const r = flattenIR(ir);
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].code, "FORGE_E_FLATTEN_FAILED");
  assert.match(r.errors[0].message, /inject 端口 "nope"/);
  const missing = composedIR("review");
  delete missing.definitions["block.review"];
  const r2 = flattenIR(missing);
  assert.equal(r2.ok, false);
  assert.match(r2.errors[0].message, /不存在或层级不匹配/);
});

test("编译器：含 block 的粗模板展开后八方言编译成功，契约哈希仍等于原始根 IR", () => {
  const ir = composedIR("review");
  const beforeHash = contractHash(ir);
  const res = compileAll(ir, { strict: true, now: "2026-12-21T00:00:00.000Z" });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(res.contractHash, beforeHash);
  assert.equal(res.artifacts.length, 8);
  for (const a of res.artifacts) {
    assert.ok(a.prompt.includes("逐项检查") && a.prompt.includes("汇总评审结论"), "展开后的两个原子 intent 都应进入 prompt");
    assert.equal(a.contractHash, beforeHash);
  }
  assert.equal(contractHash(ir), beforeHash, "编译不修改原始 IR");
  assert.equal(hasBlockNodes(ir), true);
});

test("runtime：含 block 的 IR 展开为原子节点执行（tool adapter）并完成", async () => {
  const ir = composedIR("test-fix");
  const calls = [];
  const adapter = createSubagentAdapter({ run: async (node) => {
    calls.push(node.id);
    if (node.id === "test_fix__analyze") return { root_cause: "rc", test_plan: "tp" };
    if (node.id === "test_fix__fix") return { patch: "diff --git", regression_test: "test_reg" };
    if (node.id === "test_fix__verify") return { test_report: "all pass", verified: "yes" };
    return {};
  } });
  const rt = createRuntime();
  const id = rt.start(ir, { adapters: [adapter], input: { topic: "fix bug" }, autoRun: false });
  const guard = 20;
  for (let i = 0; i < guard && rt.state(id).status === "running"; i += 1) await rt.step(id);
  const s = rt.state(id);
  assert.equal(s.status, "completed", JSON.stringify({ status: s.status, error: s.error, nodes: s.nodes }));
  assert.deepEqual(Object.keys(s.nodes).sort(), ["answer", "test_fix__analyze", "test_fix__fix", "test_fix__verify", "user_input"]);
  assert.equal(s.nodes["test_fix__fix"].state, "completed");
  assert.equal(s.nodes.answer.state, "completed");
  assert.deepEqual(calls, ["test_fix__analyze", "test_fix__fix", "test_fix__verify"]);
  // 原 IR 的 block 节点仍在，不被 runtime 修改
  assert.equal(ir.nodes[1].kind, "block");
  assert.equal(hasBlockNodes(ir), true);
});
