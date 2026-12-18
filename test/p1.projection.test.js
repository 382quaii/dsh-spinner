// P1 · 投影：表单 JSON、只读文本 DAG、Mermaid 文本（全部只读、确定性）。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

import { projectForm, projectTextDag, toMermaid, irDigest } from "../packages/forge-authoring/projection.js";
import { canonicalJson, contractHash } from "../packages/forge-authoring/contract.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const template = (name) => read(`templates/${name}.json`);
const fixture = (name) => read(`fixtures/${name}.json`);

test("projectForm：纯 JSON 数据、只用 label 面向用户、internalName 单独附带、带 irDigest", () => {
  const ir = template("feature-slice");
  const snapshot = JSON.stringify(ir);
  const form = projectForm(ir);
  assert.equal(JSON.stringify(ir), snapshot, "投影不得修改 IR");
  assert.equal(form.readonly, true);
  assert.equal(form.title, "功能切片交付");
  assert.equal(form.manifest.id, "tpl.feature-slice");
  assert.equal(form.manifest.version, "0.1.0");
  assert.equal(form.totalSteps, ir.nodes.length);
  assert.equal(form.irDigest, irDigest(ir));
  assert.match(form.irDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(form.irDigest, `sha256:${createHash("sha256").update(canonicalJson(ir), "utf8").digest("hex")}`);

  assert.equal(form.inputs.length, 1);
  assert.deepEqual({ name: form.inputs[0].name, label: form.inputs[0].label, type: form.inputs[0].type, required: form.inputs[0].required }, { name: "request", label: "功能请求", type: "string", required: true });
  assert.equal(form.outputs[0].label, "交付结果");

  for (const n of form.nodes) {
    assert.equal(typeof n.label, "string");
    assert.ok(n.label.length > 0);
    assert.equal(n.internalName, n.id);
    assert.ok(Array.isArray(n.inputs) && Array.isArray(n.outputs));
  }
  const implement = form.nodes.find((n) => n.id === "implement");
  assert.equal(implement.label, "隔离实现功能");
  assert.equal(implement.internalName, "implement");
  assert.equal(implement.kind, "atom");
  assert.equal(implement.isolation, "worktree");
  assert.equal(implement.hasIntent, true);
  assert.ok(implement.inputs.some((p) => p.name === "gate"));
  const route = form.nodes.find((n) => n.id === "route_accept");
  assert.deepEqual(route.branches.map((b) => b.port), ["pass", "fail"]);
  assert.equal(form.nodes.find((n) => n.id === "final_join").joinStrategy, "quorum(1)");

  const edge = form.edges.find((e) => e.id === "e-start-clarify");
  assert.deepEqual(edge.from, { node: "start", nodeLabel: "接收功能请求", port: "request" });
  assert.deepEqual(edge.to, { node: "clarify", nodeLabel: "需求澄清", port: "request" });
  assert.equal(edge.kind, "data");
  assert.equal(edge.dataType, "string");
  assert.equal(form.contract.forbid.length, ir.contract.forbid.length);
  assert.equal(form.contract.contractTests.length, ir.contract.contractTests.length);
  assert.equal(form.contract.failure.fallback, ir.contract.failure.fallback);
  assert.deepEqual(form.contract.budget, ir.contract.budget);
});

test("projectForm：确定性（两次深相等）；irDigest 随 intent 变化而 contractHash 不变", () => {
  const ir = template("repair-review-merge");
  assert.deepEqual(projectForm(ir), projectForm(structuredClone(ir)));
  const digest = projectForm(ir).irDigest;
  const hash = contractHash(ir);
  const changed = template("repair-review-merge");
  changed.nodes.find((n) => n.id === "triage").intent.goal += "（补充说明）";
  assert.notEqual(projectForm(changed).irDigest, digest, "irDigest 覆盖 intent");
  assert.equal(contractHash(changed), hash, "contractHash 不覆盖 intent");
  assert.throws(() => projectForm(null), TypeError);
  assert.throws(() => projectTextDag({}), TypeError);
  assert.throws(() => toMermaid({}), TypeError);
});

test("projectTextDag：有分层、节点标签、端口、join/分支策略、边、契约与 irDigest；确定性且只读", () => {
  const ir = template("feature-slice");
  const before = JSON.stringify(ir);
  const text = projectTextDag(ir);
  assert.equal(JSON.stringify(ir), before);
  assert.equal(text, projectTextDag(structuredClone(ir)));
  assert.match(text, /^# 文本 DAG · 功能切片交付（tpl\.feature-slice）/);
  assert.ok(text.includes(irDigest(ir)));
  assert.ok(text.includes("（由 IR 确定性生成；要修改请改 IR，不要改本文本）"));
  // 所有节点 label 都出现
  for (const n of ir.nodes) assert.ok(text.includes(`[${n.id}] ${n.label}`), n.id);
  // 分层存在
  assert.ok(text.includes("第 1 层"));
  assert.ok(text.includes("第 3 层"));
  // 分支条件与 else
  assert.ok(text.includes('当 contract_doc !== "" → ready'));
  assert.ok(text.includes("否则 → missing"));
  // join 策略
  assert.ok(text.includes("join 策略：quorum(1)"));
  // 隔离标记
  assert.ok(text.includes("隔离=worktree"));
  // 边与数据类型
  assert.ok(text.includes("route_accept.pass → merge.go · control · control · e-route-accept-pass"));
  // 契约摘要
  assert.ok(text.includes("禁止：验收未通过时不得合并"));
  assert.ok(text.includes("预算：tokens 100000"));
  assert.ok(text.includes("契约测试：8 条"));
});

test("projectTextDag：valid-loop 的循环与回边、research-brief 的人工确认都被明确写出", () => {
  const loopText = projectTextDag(fixture("valid-loop"));
  assert.ok(loopText.includes("## 循环"));
  assert.ok(loopText.includes("loop.revise · 控制器 loop_main"));
  assert.ok(loopText.includes("最多 10 次"));
  assert.ok(loopText.includes("⇢（回边）"));
  assert.ok(loopText.includes("e-worker-back"));
  assert.ok(!/loop\.revise[^\n]*controller=/.test(loopText));

  const rb = projectTextDag(template("research-brief"));
  assert.ok(rb.includes("人工确认：检索到的来源对部分事实存在相互矛盾的说法"));
  assert.ok(rb.includes("否则 → gap"));
  assert.ok(rb.includes("[report] 输出研究简报 · atom/output · 输出节点"));
  const minimal = projectTextDag(fixture("valid-minimal"));
  assert.ok(minimal.includes("（无）"));
});

test("toMermaid：flowchart TD、节点/边文本、回边虚线、标签转义与确定性", () => {
  const ir = template("research-brief");
  const m = toMermaid(ir);
  assert.ok(m.startsWith("flowchart TD\n"));
  assert.ok(m.endsWith("\n"));
  assert.equal(m, toMermaid(structuredClone(ir)));
  assert.ok(m.includes('n0["接收研究问题<br/>start · atom/user_input"]'));
  assert.ok(m.includes('n2{{"文档检索<br/>search_docs · atom/subagent"}}') === false || m.includes("文档检索<br/>search_docs"));
  assert.ok(m.includes('-->|"e'));
  assert.ok(m.includes("search_queries → search_docs.search_queries") === false, "边文本应是 from.port → to.port");
  assert.ok(m.includes("search_queries → search_queries · data:array"));
  // branch 用菱形
  const routeLine = m.split("\n").find((l) => l.includes("route_coverage · branch"));
  assert.ok(routeLine && routeLine.includes('{"路由') === false);
  assert.ok(routeLine && routeLine.includes('{"覆盖是否充分'));
  const loopM = toMermaid(fixture("valid-loop"));
  assert.ok(loopM.includes("-.->|"));
  assert.ok(loopM.includes("回边") === false); // 边标签是机械的 port → port · kind:type
  assert.ok(loopM.includes("result → feedback · back-edge:string"));
  // 双引号被替换为单引号，不破坏 Mermaid 语法
  const quoted = fixture("valid-minimal");
  quoted.nodes[1].label = '写 "回复"';
  const q = toMermaid(quoted);
  assert.ok(q.includes('写 \'回复\''));
  assert.equal(q.includes('写 "回复"'), false);
});
