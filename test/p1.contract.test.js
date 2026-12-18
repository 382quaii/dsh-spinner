// P1 · 契约核心、canonical JSON 与契约哈希（Q3）。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { canonicalJson, contractCore, contractHash, verifyContractHash, CONTRACT_HASH_PREFIX } from "../packages/forge-authoring/contract.js";
import { compile } from "../packages/forge-authoring/compiler.js";
import { ERROR_CODES } from "../packages/core-contracts/errors.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const load = (rel) => read(rel);
const fixture = (name) => read(`fixtures/${name}.json`);
const template = (name) => read(`templates/${name}.json`);
const NOW = "2026-12-18T00:00:00.000Z";

test("canonicalJson：键序无关、NFC、-0 归一、数组保持顺序、undefined 省略", () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 } }), '{"a":{"c":3,"d":2},"b":1}');
  assert.equal(canonicalJson({ k: "e\u0301" }), canonicalJson({ k: "\u00e9" }));
  assert.equal(canonicalJson({ n: -0 }), '{"n":0}');
  assert.equal(canonicalJson([2, 1, 3]), "[2,1,3]");
  assert.equal(canonicalJson({ a: 1, b: undefined }), '{"a":1}');
  assert.equal(canonicalJson({ z: [true, null, "x"] }), '{"z":[true,null,"x"]}');
  assert.equal(canonicalJson({ a: 1, b: 2 }), canonicalJson({ b: 2, a: 1 }));
});

test("canonicalJson：拒绝非有限数字与无法稳定表达的值", () => {
  for (const bad of [NaN, Infinity, -Infinity]) assert.throws(() => canonicalJson({ bad }), /非有限数字/);
  assert.throws(() => canonicalJson({ big: 10n }), /不支持的值类型/);
  assert.throws(() => canonicalJson({ fn: () => 1 }), /不支持的值类型/);
  assert.throws(() => canonicalJson(new Date()), /只接受纯对象/);
});

test("contractCore：contract 全量（去掉 contractTests）+ 节点边界字段，不含 label / intent / 方言", () => {
  const ir = fixture("valid-minimal");
  ir.contract.contractTests = [{ id: "t", assert: { type: "ir-field", path: "contract.minTests", equals: 1 } }];
  ir.nodes[1].intent = { goal: "写一个回复" };
  ir.nodes[1].label = "换个界面名";
  ir.contract.targetModel = "gpt";
  const core = contractCore(ir);
  assert.equal(Object.hasOwn(core.contract, "contractTests"), false, "contractTests 是验证配置，不进契约核心");
  assert.equal(Object.hasOwn(core.contract, "targetModel"), false, "方言相关键不进契约核心");
  assert.equal(Object.hasOwn(core.contract, "inputs"), true);
  assert.equal(Object.hasOwn(core.contract, "failure"), false);
  assert.deepEqual(core.boundaries.map((b) => b.id), ["answer", "draft", "user_input"], "边界按 id 升序");
  const draft = core.boundaries.find((b) => b.id === "draft");
  assert.equal(draft.impl, "subagent");
  assert.equal(Object.hasOwn(draft, "label"), false);
  assert.equal(Object.hasOwn(draft, "intent"), false);
  assert.deepEqual(draft.bounds, { timeoutMs: 30000, retries: 1 });
  assert.equal(draft.isolation, "none");
  assert.equal(draft.onError, "fail");
  assert.equal(Object.hasOwn(draft, "inputMapping"), false, "inputMapping 是接线，不是边界");
});

test("契约哈希：黄金值固定（valid-minimal / valid-loop / 三个模板）", () => {
  const goldens = {
    "fixtures/valid-minimal.json": "sha256:6594f33acc66d034db1969a4832380b217365a1bc423ea4e0e4a5967ee894884",
    "fixtures/valid-loop.json": "sha256:8b860fa7118ac0a575f9b7fb0c626e5af9444c24936b835755ada8ebcf0d4af5",
    "templates/feature-slice.json": "sha256:ef2f77e891bad4e2fd4d63c7ec4883923f839a40ee63571b8a3625621b36cf7d",
    "templates/repair-review-merge.json": "sha256:2ebb9d2e78c41a302168fe20c214bd8d953456e0755ce810ada88e29175f7e0a",
    "templates/research-brief.json": "sha256:59a1f864f7d902beab1e2798d0bab6feaf70d2286a7134e5d24a90fe8ba27c19"
  };
  for (const [rel, expected] of Object.entries(goldens)) {
    const h = contractHash(load(rel));
    assert.equal(h, expected, rel);
    assert.ok(h.startsWith(CONTRACT_HASH_PREFIX));
    assert.match(h, /^sha256:[0-9a-f]{64}$/);
  }
});

test("契约哈希：与 label / intent / 节点顺序 / 键序 / contractTests 无关", () => {
  const base = contractHash(fixture("valid-minimal"));
  const a = fixture("valid-minimal");
  a.nodes[1].label = "另一个界面名";
  a.nodes[1].intent = { goal: "新的目标", constraints: ["约束一"] };
  a.manifest.name = "改个名字";
  a.meta.author = "someone-else";
  assert.equal(contractHash(a), base, "label / intent / 展示名不影响契约哈希");

  const reordered = fixture("valid-minimal");
  reordered.nodes.reverse();
  assert.equal(contractHash(reordered), base, "节点顺序不影响契约哈希");

  const keyShuffled = fixture("valid-minimal");
  const c = keyShuffled.contract;
  keyShuffled.contract = { forbid: c.forbid, budget: c.budget, acceptance: c.acceptance, outputs: c.outputs, inputs: c.inputs, weaknesses: c.weaknesses };
  assert.equal(contractHash(keyShuffled), base, "对象键序不影响契约哈希");

  const testsAdded = fixture("valid-minimal");
  testsAdded.contract.contractTests = [
    { id: "t1", description: "x", assert: { type: "node-exists", match: { kind: "atom" } } },
    { id: "t2", description: "y", assert: { type: "node-exists", match: { kind: "atom" } } },
    { id: "t3", description: "z", assert: { type: "node-exists", match: { kind: "atom" } } }
  ];
  assert.equal(contractHash(testsAdded), base, "contractTests 不影响契约哈希");
});

test("契约哈希：契约内容或节点边界字段变化必变", () => {
  const base = contractHash(fixture("valid-minimal"));
  const cases = {
    "acceptance 改动": (ir) => ir.contract.acceptance.push("新增验收"),
    "budget 改动": (ir) => { ir.contract.budget.tokens += 1; },
    "weaknesses 改动": (ir) => { ir.contract.weaknesses = []; },
    "failure 改动": (ir) => { ir.contract.failure = { on: ["失败"], fallback: "回退" }; },
    "minTests 改动": (ir) => { ir.contract.minTests = 3; },
    "node bounds 改动": (ir) => { ir.nodes[1].bounds.timeoutMs = 30001; },
    "node isolation 改动": (ir) => { ir.nodes[1].isolation = "worktree"; },
    "node onError 改动": (ir) => { ir.nodes[1].onError = "default"; },
    "node schema 改动": (ir) => { ir.nodes[1].schema.input.properties.extra = { type: "string" }; },
    "human_gate maxAsks 改动": (ir) => { ir.nodes[1].maxAsks = 2; }
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const ir = fixture("valid-minimal");
    mutate(ir);
    assert.notEqual(contractHash(ir), base, name);
  }
  const jd = fixture("join-default");
  const jdBase = contractHash(jd);
  jd.nodes.find((n) => n.id === "merge").join = { strategy: "any" };
  assert.notEqual(contractHash(jd), jdBase, "join 策略属于边界");
});

test("verifyContractHash：产物自洽时通过；哈希被改、快照被改、缺快照都报 CONTRACT_HASH_MISMATCH", () => {
  const ir = fixture("valid-minimal");
  const res = compile(ir, "deepseek", { now: NOW });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  const artifact = res.artifact;
  const ok = verifyContractHash(artifact);
  assert.equal(ok.ok, true);
  assert.equal(ok.expected, contractHash(ir));
  assert.equal(ok.actual, ok.expected);
  assert.equal(artifact.contractHash, contractHash(ir));
  assert.deepEqual(artifact.contractSnapshot, contractCore(ir));

  const wrongHash = structuredClone(artifact);
  wrongHash.contractHash = `sha256:${"0".repeat(64)}`;
  const r1 = verifyContractHash(wrongHash);
  assert.equal(r1.ok, false);
  assert.equal(r1.errors[0].code, "FORGE_E_CONTRACT_HASH_MISMATCH");

  const tamperedSnapshot = structuredClone(artifact);
  tamperedSnapshot.contractSnapshot.contract.acceptance.push("偷偷加一条");
  const r2 = verifyContractHash(tamperedSnapshot);
  assert.equal(r2.ok, false);
  assert.ok(r2.errors.every((e) => e.code === "FORGE_E_CONTRACT_HASH_MISMATCH"));

  const noSnapshot = structuredClone(artifact);
  delete noSnapshot.contractSnapshot;
  assert.equal(verifyContractHash(noSnapshot).ok, false);
  assert.equal(verifyContractHash(noSnapshot).errors[0].code, "FORGE_E_CONTRACT_HASH_MISMATCH");

  assert.equal(ERROR_CODES.FORGE_E_CONTRACT_HASH_MISMATCH.producedBy, "verifyContractHash");
});

test("verifyContractHash：产物副本里重排 JSON 键仍通过（canonical 归一）", () => {
  const res = compile(fixture("valid-minimal"), "gpt", { now: NOW });
  assert.equal(res.ok, true);
  const reverseKeys = (v) => {
    if (Array.isArray(v)) return v.map(reverseKeys);
    if (v && typeof v === "object") {
      const out = {};
      for (const k of Object.keys(v).sort().reverse()) out[k] = reverseKeys(v[k]);
      return out;
    }
    return v;
  };
  const copy = structuredClone(res.artifact);
  copy.contractSnapshot = reverseKeys(copy.contractSnapshot);
  copy.contractCore = reverseKeys(copy.contractCore);
  assert.equal(verifyContractHash(copy).ok, true);
});
