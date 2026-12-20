// P1 · 三个启动模板 + 模板门禁 validateTemplate。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { validateIR } from "../packages/core-contracts/validate.js";
import { validateTemplate, evaluateAssertion } from "../packages/forge-authoring/validate-template.js";
import { scanDialectPollution } from "../packages/forge-authoring/lint.js";
import { compileAll } from "../packages/forge-authoring/compiler.js";
import { contractHash, verifyContractHash, canonicalJson, contractCore } from "../packages/forge-authoring/contract.js";
import { ERROR_CODES } from "../packages/core-contracts/errors.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const template = (name) => read(`templates/${name}.json`);
const fixture = (name) => read(`fixtures/${name}.json`);
const NOW = "2026-12-18T00:00:00.000Z";
const TEMPLATES = ["feature-slice", "repair-review-merge", "research-brief", "bug-fix", "code-review", "docs-refresh", "api-design", "release-notes"];
const GOLDEN = {
  "feature-slice": "sha256:edbf853d46a7ac5d6acfce4c7b42a3fae9f17dd56589b64195ad09f81e544d73",
  "repair-review-merge": "sha256:5a965f27926efc55743a673a6269b5010d2f05f34b40481d6202390ec7d152b3",
  "research-brief": "sha256:4a99f1ef5d51cf170253273cd985cb7ce9af990003a168f78f0d022783602ca4"
  ,"bug-fix": "sha256:3f0994edd94241e623d2dcd4abc1d07f02ecfcae727a4f405749361cf3d2abd4"
  ,"code-review": "sha256:0e04c93c554d0f0fd19a7caed907bb5a82e012497d5f4fa614655dbd844c9442"
  ,"docs-refresh": "sha256:0c0267e25411f1a40840c9787cd76c5e56e481c2b9f9ee7f9dd4cb8dae120acf"
  ,"api-design": "sha256:8bd890a457feee9a9471965dba956a5e8719020a5fe6ad14c9d18933b33f8366"
  ,"release-notes": "sha256:ad6e8c3a32e74fac6f5ed729778d14a22893a85ff21e8c99c489d6fa69ab73b7"
};
const gateCodes = (errors) => errors.map((e) => e.code);

test("模板清单：只有三个可运行的 starter 模板，都是 coarse 层、非 reserved", () => {
  const files = fs.readdirSync(path.join(root, "templates")).filter((f) => f.endsWith(".json")).sort();
  assert.deepEqual(files, ["api-design.json", "bug-fix.json", "code-review.json", "docs-refresh.json", "feature-slice.json", "release-notes.json", "repair-review-merge.json", "research-brief.json"]);
  for (const name of TEMPLATES) {
    const ir = template(name);
    assert.equal(ir.manifest.layer, "coarse", name);
    assert.notEqual(ir.manifest.reserved, true, name);
    assert.equal(ir.manifest.id, `tpl.${name}`);
  }
});

for (const name of TEMPLATES) {
  test(`模板 ${name}：validateIR 0 错 0 警、validateTemplate 通过、零污染、零否定超限`, () => {
    const ir = template(name);
    const v = validateIR(ir);
    assert.equal(v.ok, true, JSON.stringify(v.errors));
    assert.deepEqual(v.errors, []);
    assert.deepEqual(v.warnings, []);
    const t = validateTemplate(ir);
    assert.equal(t.ok, true, JSON.stringify(t.errors));
    assert.deepEqual(t.errors, []);
    assert.deepEqual(t.warnings, []);
    assert.equal(scanDialectPollution(ir).ok, true);
    assert.ok(ir.contract.contractTests.length >= 3);
    assert.ok(ir.contract.weaknesses.some((s) => s.trim()));
    assert.ok(ir.contract.forbid.some((s) => s.trim()));
    assert.ok(ir.contract.failure.on.length >= 1 && ir.contract.failure.fallback.trim());
    assert.ok(ir.nodes.some((n) => n.intent));
  });

  test(`模板 ${name}：八方言 compileAll(strict) 通过，哈希与黄金值一致，八份产物自洽`, () => {
    const ir = template(name);
    const res = compileAll(ir, { strict: true, now: NOW });
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.deepEqual(res.warnings, []);
    assert.equal(res.contractHash, GOLDEN[name]);
    assert.equal(contractHash(ir), GOLDEN[name]);
    assert.deepEqual(res.artifacts.map((a) => a.dialect.id), ["deepseek", "claude", "gpt", "gemini", "kimi", "qwen", "grok", "generic"]);
    for (const a of res.artifacts) {
      assert.equal(a.contractHash, GOLDEN[name]);
      assert.equal(verifyContractHash(a).ok, true);
      assert.ok(a.tokenEstimate <= ir.contract.budget.tokens);
      assert.ok(a.prompt.includes(canonicalJson(contractCore(ir))));
    }
    assert.equal(new Set(res.artifacts.map((a) => a.promptDigest)).size, 8);
  });
}

test("三个模板的契约哈希互不相同；都包含失败回退语义与硬边界", () => {
  const hashes = TEMPLATES.map((n) => contractHash(template(n)));
  assert.equal(new Set(hashes).size, TEMPLATES.length);
  for (const name of TEMPLATES) {
    const ir = template(name);
    assert.ok(ir.contract.failure.on.length >= 1, name);
    assert.ok(ir.contract.forbid.length >= 1, name);
    assert.ok(ir.contract.budget.tokens >= 50000, name);
    // 失败回退必须进入契约核心（contractCore 含 contract 全量）
    const core = contractCore(ir);
    assert.ok(Array.isArray(core.contract.failure.on));
    assert.ok(core.contract.failure.fallback.length > 0);
  }
});

test("模板内容：feature-slice 的硬边界（minTests=3、worktree、验收失败不可达 merge）落在可执行断言上", () => {
  const ir = template("feature-slice");
  assert.equal(ir.contract.minTests, 3);
  const implement = ir.nodes.find((n) => n.id === "implement");
  const merge = ir.nodes.find((n) => n.id === "merge");
  assert.equal(implement.isolation, "worktree");
  assert.equal(merge.isolation, "worktree");
  const ids = ir.contract.contractTests.map((t) => t.id);
  assert.ok(ids.includes("fs-acceptance-fail-port-no-merge"));
  const a = evaluateAssertion(ir, { type: "port-no-path", from: { node: "route_accept", port: "fail" }, to: "merge" });
  assert.equal(a.ok, true, a.reason);
  const b = evaluateAssertion(ir, { type: "port-no-path", from: { node: "route_accept", port: "pass" }, to: "merge" });
  assert.equal(b.ok, false, "通过分支应能到达 merge，port-no-path 断言应失败");
  assert.ok(ir.nodes.some((n) => n.kind === "join" && n.join?.strategy === "quorum(1)"));
});

test("模板内容：research-brief 并行检索、冲突人工裁决、网络降级；repair-review-merge 合并前必须人工确认", () => {
  const rb = template("research-brief");
  assert.equal(rb.nodes.find((n) => n.id === "merge_sources").join.strategy, "all");
  assert.equal(rb.nodes.find((n) => n.id === "search_web").onError, "default");
  assert.deepEqual(rb.nodes.find((n) => n.id === "search_web").defaultOutput, { sources: [] });
  const human = rb.nodes.find((n) => n.kind === "human_gate");
  assert.ok(human && human.id === "human_review" && human.maxAsks <= 3);
  assert.ok(rb.nodes.filter((n) => n.kind === "branch").length >= 2);
  // 冲突端口→人工；clean 端口不可达人工
  assert.equal(evaluateAssertion(rb, { type: "port-no-path", from: { node: "route_conflict", port: "clean" }, to: "human_review" }).ok, true);
  assert.equal(evaluateAssertion(rb, { type: "path-exists", from: "route_conflict", to: "human_review" }).ok, true);
  assert.equal(evaluateAssertion(rb, { type: "node-field", node: "search_web", path: "onError", equals: "default" }).ok, true);

  const rr = template("repair-review-merge");
  const confirm = rr.nodes.find((n) => n.id === "human_confirm");
  assert.equal(confirm.kind, "human_gate");
  assert.equal(evaluateAssertion(rr, { type: "edge-exists", from: { node: "human_confirm", port: "merge_approved" }, to: { node: "merge", port: "merge_approved" } }).ok, true);
  assert.equal(evaluateAssertion(rr, { type: "port-no-path", from: { node: "route_verified", port: "unverified" }, to: "merge" }).ok, true);
  assert.equal(evaluateAssertion(rr, { type: "node-schema-required", node: "merge", direction: "input", fields: ["merge_approved", "change_summary", "test_report"] }).ok, true);
});

test("evaluateAssertion 的其他断言：loop-guarded / no-path / path-exists / 失败原因", () => {
  const loop = fixture("valid-loop");
  assert.equal(evaluateAssertion(loop, { type: "loop-guarded", controller: "loop_main" }).ok, true);
  assert.equal(evaluateAssertion(fixture("ai-loop-no-max"), { type: "loop-guarded", controller: "loop_main" }).ok, false);
  const fs1 = template("feature-slice");
  assert.equal(evaluateAssertion(fs1, { type: "no-path", from: "report", to: "merge" }).ok, true);
  assert.equal(evaluateAssertion(fs1, { type: "no-path", from: "route_accept", to: "merge" }).ok, false);
  const unknown = evaluateAssertion(fs1, { type: "made-up" });
  assert.equal(unknown.ok, false);
  assert.match(unknown.reason, /未知断言类型/);
  const missingNode = evaluateAssertion(fs1, { type: "node-field", node: "nope", path: "isolation", equals: "worktree" });
  assert.equal(missingNode.ok, false);
  assert.equal(evaluateAssertion(fs1, { type: "edge-exists", from: { node: "route_accept", port: "fail" }, to: { node: "route_contract", port: "ready" } }).ok, false);
});

test("模板门禁：非 coarse / reserved / 缺 weaknesses 或 forbid / 缺 failure → FORGE_E_TEMPLATE_GATE", () => {
  assert.equal(ERROR_CODES.FORGE_E_TEMPLATE_GATE.producedBy, "validateTemplate");
  const bad = [
    [(ir) => { ir.manifest.layer = "atom"; }, "manifest.layer"],
    [(ir) => { ir.manifest.reserved = true; }, "manifest.reserved"],
    [(ir) => { ir.contract.weaknesses = []; }, "contract.weaknesses"],
    [(ir) => { ir.contract.weaknesses = ["  "]; }, "contract.weaknesses"],
    [(ir) => { ir.contract.forbid = []; }, "contract.forbid"],
    [(ir) => { ir.contract.acceptance = []; }, "contract.acceptance"],
    [(ir) => { delete ir.contract.failure; }, "contract.failure"],
    [(ir) => { ir.contract.failure = { on: [], fallback: "x" }; }, "contract.failure"],
    [(ir) => { delete ir.contract.contractTests; }, "contract.contractTests"],
    [(ir) => { ir.contract.contractTests = ir.contract.contractTests.slice(0, 2); }, "contract.contractTests"]
  ];
  for (const [mutate, pathExpected] of bad) {
    const ir = template("feature-slice");
    mutate(ir);
    const res = validateTemplate(ir);
    assert.equal(res.ok, false, pathExpected);
    const gates = res.errors.filter((e) => e.code === "FORGE_E_TEMPLATE_GATE");
    assert.ok(gates.some((e) => e.path === pathExpected), `${pathExpected}: ${JSON.stringify(gates.map((g) => g.path))}`);
    assert.ok(gates.every((e) => e.level === "error"));
  }
});

test("模板门禁：contractTests 声明断言求值失败 / 重复 id / 非对象条目都拒绝", () => {
  const failing = template("feature-slice");
  const idx = failing.contract.contractTests.findIndex((t) => t.id === "fs-min-tests-is-three");
  failing.contract.contractTests[idx].assert.equals = 999;
  const r1 = validateTemplate(failing);
  assert.equal(r1.ok, false);
  const e1 = r1.errors.find((e) => e.code === "FORGE_E_TEMPLATE_GATE" && e.path === `contract.contractTests[${idx}].assert`);
  assert.ok(e1);
  assert.match(e1.message, /未通过/);

  const dup = template("feature-slice");
  dup.contract.contractTests[1].id = dup.contract.contractTests[0].id;
  const r2 = validateTemplate(dup);
  assert.ok(r2.errors.some((e) => e.code === "FORGE_E_TEMPLATE_GATE" && /重复/.test(e.message)));

  const nonObj = template("feature-slice");
  nonObj.contract.contractTests[0] = "not-an-object";
  const r3 = validateTemplate(nonObj);
  assert.ok(r3.errors.some((e) => e.code === "FORGE_E_TEMPLATE_GATE" && /必须是对象/.test(e.message)));

  const unknownType = template("feature-slice");
  unknownType.contract.contractTests[0].assert = { type: "teleport" };
  assert.ok(validateTemplate(unknownType).errors.some((e) => e.code === "FORGE_E_TEMPLATE_GATE" && /未通过/.test(e.message)));
});

test("模板门禁：intent 里的方言污染被阻断（角色扮演 / 模型名 / 供应商技巧），路径定位到具体节点字段", () => {
  const cases = [
    ["你现在是一名资深架构师。设计接口并写清边界。", "role-play"],
    ["请用 DeepSeek 来完成这个任务。", "model-name"],
    ["请开启深度思考模式再回答。", "vendor-trick"]
  ];
  for (const [prefix, kind] of cases) {
    const ir = template("feature-slice");
    const i = ir.nodes.findIndex((n) => n.id === "clarify");
    ir.nodes[i].intent.goal = `${prefix}${ir.nodes[i].intent.goal}`;
    const res = validateTemplate(ir);
    assert.equal(res.ok, false, kind);
    const gate = res.errors.find((e) => e.code === "FORGE_E_TEMPLATE_GATE" && e.path === `nodes[${i}].intent.goal`);
    assert.ok(gate, `${kind}: ${JSON.stringify(res.errors.filter((e) => e.code === "FORGE_E_TEMPLATE_GATE").map((e) => e.path))}`);
    assert.match(gate.message, new RegExp(kind));
  }
  // 通用 validateIR 仍不阻断污染（P0 行为不变）；门禁才阻断
  const polluted = template("feature-slice");
  polluted.nodes.find((n) => n.id === "clarify").intent.goal = "你现在是一名资深架构师。设计接口并写清边界。";
  assert.equal(validateIR(polluted).ok, true);
  assert.equal(validateTemplate(polluted).ok, false);
});

test("模板门禁：合法但不是模板的 IR（valid-minimal）被门禁拒绝，错误定位到缺失项", () => {
  const res = validateTemplate(fixture("valid-minimal"));
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.code === "FORGE_E_TEMPLATE_GATE" && e.path === "contract.failure"));
  assert.ok(res.errors.some((e) => e.code === "FORGE_E_TEMPLATE_GATE" && e.path === "contract.contractTests"));
  assert.ok(res.errors.some((e) => e.code === "FORGE_E_TEMPLATE_GATE" && e.path === "nodes"));
  const notObject = validateTemplate(null);
  assert.equal(notObject.ok, false);
  assert.equal(notObject.errors[0].code, "FORGE_E_TEMPLATE_GATE");
  // 结构化非法也由 validateIR 先报出来
  const broken = template("research-brief");
  broken.nodes.find((n) => n.id === "merge_sources").join.strategy = "weird";
  const bad = validateTemplate(broken);
  assert.equal(bad.ok, false);
  assert.ok(gateCodes(bad.errors).includes("FORGE_E_JOIN_STRATEGY_INVALID"));
});
