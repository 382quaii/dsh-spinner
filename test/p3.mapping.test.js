// P3 · join 输出映射对齐：outputMapping 求值器、契约归属、真实模板 gap 路径 e2e。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { evaluateOutputMapping, evaluateExpression, stableKey, MappingError } from "../packages/forge-runtime/mapping.js";
import { createRuntime, createSubagentAdapter } from "../packages/forge-runtime/index.js";
import { contractCore, contractHash } from "../packages/forge-authoring/contract.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const template = (name) => read(`templates/${name}.json`);
const fixture = (name) => read(`fixtures/${name}.json`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(predicate, { timeout = 3000, interval = 2, label = "condition" } = {}) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error(`waitFor 超时：${label}`);
    await sleep(interval);
  }
}
const expectMappingError = (fn) => assert.throws(fn, (e) => e instanceof MappingError && e.code === "JOIN_MAPPING_INVALID");

test("evaluateExpression：from / const / 字面量 / coalesce / concat(unique) / length，全部返回克隆", () => {
  const inputs = { left: "A", right: "B", arr: [1, 2], dup: [2, 3], obj: { k: 1 }, flag: false, zero: 0, empty: [], maybe: undefined };
  assert.equal(evaluateExpression({ from: "left" }, inputs), "A");
  assert.equal(evaluateExpression({ from: "missing" }, inputs), undefined);
  assert.deepEqual(evaluateExpression({ const: { a: [1] } }, inputs), { a: [1] });
  assert.deepEqual(evaluateExpression([1, "x"], inputs), [1, "x"]);
  assert.equal(evaluateExpression("literal", inputs), "literal");
  assert.equal(evaluateExpression(7, inputs), 7);
  // from 返回的是克隆：改动结果不影响 inputs
  const arr = evaluateExpression({ from: "arr" }, inputs);
  arr.push(99);
  assert.deepEqual(inputs.arr, [1, 2]);

  // coalesce：false / 0 / 空数组 都算“有值”；undefined / null 跳过
  assert.equal(evaluateExpression({ coalesce: ["maybe", "zero", "left"] }, inputs), 0);
  assert.equal(evaluateExpression({ coalesce: ["maybe", "missing"], default: "fallback" }, inputs), "fallback");
  assert.equal(evaluateExpression({ coalesce: [{ from: "maybe" }, { const: "C" }] }, inputs), "C");
  assert.equal(evaluateExpression({ coalesce: ["maybe"] }, inputs), undefined);

  // concat：扁平化、跳过 undefined/null、unique 稳定去重且保留首次出现
  assert.deepEqual(evaluateExpression({ concat: ["arr", "dup"] }, inputs), [1, 2, 2, 3]);
  assert.deepEqual(evaluateExpression({ concat: ["arr", "dup"], unique: true }, inputs), [1, 2, 3]);
  assert.deepEqual(evaluateExpression({ concat: ["left", "missing", { const: "X" }] }, inputs), ["A", "X"]);
  assert.deepEqual(evaluateExpression({ concat: ["empty", "arr"] }, inputs), [1, 2]);
  // 去重对对象按稳定键（键序无关）
  assert.deepEqual(evaluateExpression({ concat: [{ const: [{ a: 1, b: 2 }] }, { const: [{ b: 2, a: 1 }, { a: 3 }] }], unique: true }, inputs), [{ a: 1, b: 2 }, { a: 3 }]);
  assert.equal(stableKey({ b: 1, a: 2 }), stableKey({ a: 2, b: 1 }));

  // length：数组 / 字符串 / 对象 / 空 / 嵌套表达式
  assert.equal(evaluateExpression({ length: "arr" }, inputs), 2);
  assert.equal(evaluateExpression({ length: "empty" }, inputs), 0);
  assert.equal(evaluateExpression({ length: "missing" }, inputs), 0);
  assert.equal(evaluateExpression({ length: "left" }, inputs), 1);
  assert.equal(evaluateExpression({ length: "obj" }, inputs), 1);
  assert.equal(evaluateExpression({ length: { concat: ["arr", "dup"], unique: true } }, inputs), 3);
});

test("evaluateOutputMapping：端口→表达式；非法表达式 / 非法形状一律 JOIN_MAPPING_INVALID 并带路径", () => {
  const out = evaluateOutputMapping({ merged: { concat: ["docs", "web"], unique: true }, source_count: { length: { concat: ["docs", "web"], unique: true } } }, { docs: ["a"], web: ["a", "b"] });
  assert.deepEqual(out, { merged: ["a", "b"], source_count: 2 });
  assert.deepEqual(evaluateOutputMapping({ text: { coalesce: ["x"], default: "D" } }, {}), { text: "D" });
  expectMappingError(() => evaluateOutputMapping({ bad: { mystery: 1 } }, {}));
  expectMappingError(() => evaluateOutputMapping({ bad: { from: 123 } }, {}));
  expectMappingError(() => evaluateOutputMapping({ bad: { coalesce: [] } }, {}));
  expectMappingError(() => evaluateOutputMapping({ bad: { concat: "docs" } }, {}));
  expectMappingError(() => evaluateOutputMapping({ "": { const: 1 } }, {}));
  expectMappingError(() => evaluateOutputMapping("not-an-object", {}));
  try {
    evaluateOutputMapping({ bad: { nope: 1 } }, {});
    assert.fail("should throw");
  } catch (e) {
    assert.equal(e.code, "JOIN_MAPPING_INVALID");
    assert.equal(e.path, "bad");
  }
});

test("契约归属：outputMapping 进入 contractCore 边界字段，改映射即改 contractHash", () => {
  const ir = template("feature-slice");
  const core = contractCore(ir);
  const finalJoin = core.boundaries.find((b) => b.id === "final_join");
  assert.ok(finalJoin.outputMapping, "join 的 outputMapping 应在 contractCore 中");
  assert.deepEqual(finalJoin.outputMapping, { final_text: { coalesce: ["merged"], default: "未交付：契约缺失或验收未通过" } });
  const h = contractHash(ir);
  const changed = template("feature-slice");
  changed.nodes.find((n) => n.id === "final_join").outputMapping.final_text.default = "换一句原因";
  assert.notEqual(contractHash(changed), h, "改输出映射必须改变契约哈希");
  const untouchedLabel = template("feature-slice");
  untouchedLabel.nodes.find((n) => n.id === "final_join").label = "换一个界面名";
  assert.equal(contractHash(untouchedLabel), h, "label 仍不影响契约哈希");
  // 三个模板的每个 join 都有显式映射，且键恰好覆盖输出 schema 声明的端口
  for (const name of ["feature-slice", "repair-review-merge", "research-brief"]) {
    const t = template(name);
    const joins = t.nodes.filter((n) => n.kind === "join");
    assert.ok(joins.length >= 1);
    for (const j of joins) {
      assert.ok(j.outputMapping && typeof j.outputMapping === "object", `${name}.${j.id} 缺少 outputMapping`);
      assert.deepEqual(Object.keys(j.outputMapping).sort(), Object.keys(j.schema.output.properties).sort(), `${name}.${j.id}`);
    }
  }
});

test("运行时：无 outputMapping 的旧 IR 继续走兜底；有 outputMapping 时按映射产出（concat/unique）", async () => {
  const ir = fixture("join-default");
  ir.nodes.find((n) => n.id === "merge").outputMapping = { merged: { concat: ["left", "right"], unique: true } };
  const rt = createRuntime();
  const adapter = createSubagentAdapter({
    run: async (node) => {
      if (node.id === "start") return { task: "T" };
      return { result: node.id === "worker_a" ? "A" : "B" };
    }
  });
  const id = rt.start(ir, { adapters: [adapter], lease: { concurrency: 4 } });
  await waitFor(() => rt.state(id).status !== "running", { label: "mapping run" });
  const s = rt.state(id);
  assert.equal(s.status, "completed", JSON.stringify(s.error));
  assert.deepEqual(s.nodes.merge.output, { merged: ["A", "B"] });
  assert.deepEqual(s.nodes.answer.output.text, ["A", "B"]);
});

test("运行时：映射缺输出端口 / 含未声明端口 / 表达式非法 → 节点失败 JOIN_MAPPING_INVALID，整体 failed", async () => {
  for (const [label, mapping] of [
    ["缺端口", { wrong: { from: "left" } }],
    ["表达式非法", { merged: { mystery: 1 } }]
  ]) {
    const ir = fixture("join-default");
    ir.nodes.find((n) => n.id === "merge").outputMapping = mapping;
    const rt = createRuntime();
    const adapter = createSubagentAdapter({ run: async (node) => (node.id === "start" ? { task: "T" } : { result: node.id }) });
    const id = rt.start(ir, { adapters: [adapter], lease: { concurrency: 4 } });
    await waitFor(() => rt.state(id).status !== "running", { label });
    const s = rt.state(id);
    assert.equal(s.status, "failed", label);
    assert.equal(s.error.code, "JOIN_MAPPING_INVALID", label);
    assert.equal(s.nodes.merge.state, "failed", label);
    assert.equal(s.nodes.merge.output, undefined, label);
  }
});

test("research-brief gap 路径：followup_merge 去重合并 → evidence_join rounds=2 → report（映射全程可用）", async () => {
  const ir = template("research-brief");
  const outputs = {
    plan_queries: { search_queries: ["q1"] },
    search_docs: { sources: ["doc-a"] },
    search_web: { sources: ["web-a"] },
    assess_gaps: { has_gap: true, gap_notes: "缺少 X 的实测数据" },
    followup_queries: { followup_queries: ["q2"] },
    followup_search: { extra_sources: ["web-a", "extra-c"] },
    extract_claims: { claims: [] },
    cross_check: { verified_claims: [], conflicts: [], conflict_count: 0 },
    compose_brief: { brief: "BRIEF-GAP" }
  };
  const adapter = createSubagentAdapter({ run: async (node) => structuredClone(outputs[node.id] ?? {}) });
  const rt = createRuntime();
  const id = rt.start(ir, { adapters: [adapter], input: { question: "Q" }, lease: { concurrency: 4 } });
  await waitFor(() => rt.state(id).status !== "running", { label: "research gap" });
  const s = rt.state(id);
  assert.equal(s.status, "completed", JSON.stringify(s.error));
  assert.equal(s.nodes.route_coverage.selectedPort, "gap");
  assert.deepEqual(s.nodes.merge_sources.output, { merged: ["doc-a", "web-a"], source_count: 2 });
  assert.deepEqual(s.nodes.followup_merge.output, { combined: ["doc-a", "web-a", "extra-c"], rounds: 2 });
  assert.deepEqual(s.nodes.evidence_join.output, { combined: ["doc-a", "web-a", "extra-c"], rounds: 2 });
  assert.equal(s.nodes.evidence_join.inputs.followup_rounds, 2);
  assert.equal(s.nodes.extract_claims.inputs.rounds, 2);
  assert.equal(s.nodes.clean_gate.state, "skipped");
  assert.deepEqual(s.nodes.review_join.output, { review_note: "无冲突：无需人工裁决" });
  assert.equal(s.nodes.report.output.text, "BRIEF-GAP");
});
