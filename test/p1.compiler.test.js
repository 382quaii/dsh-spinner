// P1 · 编译器：净化 → 契约注入 → 方言渲染（P3b 后 8 个内置）→ 校验 → seal。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { compile, compileAll, estimateTokens, countNegativeInstructions, splitSentences, MAX_NEGATIVE_INSTRUCTIONS } from "../packages/forge-authoring/compiler.js";
import { canonicalJson, contractCore, contractHash, verifyContractHash } from "../packages/forge-authoring/contract.js";
import { loadDialects } from "../packages/forge-authoring/dialects/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const fixture = (name) => read(`fixtures/${name}.json`);
const template = (name) => read(`templates/${name}.json`);
const NOW = "2026-12-18T00:00:00.000Z";
const codes = (list) => list.map((d) => d.code);

function withIntent(intent, mutate = () => {}) {
  const ir = fixture("valid-minimal");
  ir.nodes[1].intent = intent;
  mutate(ir);
  return ir;
}

test("compileAll：同一模板编译出八种方言产物，contractHash / contractSnapshot / canonical 文本逐字节一致", () => {
  const ir = template("feature-slice");
  const res = compileAll(ir, { strict: true, now: NOW });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(res.errors.length, 0);
  assert.equal(res.warnings.length, 0);
  assert.equal(res.artifacts.length, 8);
  assert.deepEqual(res.artifacts.map((a) => a.dialect.id), ["deepseek", "claude", "gpt", "gemini", "kimi", "qwen", "grok", "generic"]);
  const hash = contractHash(ir);
  assert.equal(res.contractHash, hash);
  const canon = canonicalJson(contractCore(ir));
  for (const a of res.artifacts) {
    assert.equal(a.kind, "dsh-spinner-compiled-prompt");
    assert.equal(a.schemaVersion, 1);
    assert.equal(a.contractHash, hash);
    assert.equal(a.canonicalContract, canon);
    assert.deepEqual(a.contractSnapshot, contractCore(ir));
    assert.equal(verifyContractHash(a).ok, true);
    assert.match(a.promptDigest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(a.tokenEstimate, estimateTokens(a.prompt));
    assert.ok(a.tokenEstimate <= ir.contract.budget.tokens);
    assert.equal(a.generatedAt, NOW);
    assert.equal(a.targetModel, a.dialect.id);
    assert.equal(a.manifest.id, ir.manifest.id);
    assert.equal(a.nodes.length, ir.nodes.filter((n) => n.intent !== undefined).length);
    // 契约块原文就在 prompt 里
    assert.ok(a.prompt.includes(canon), `${a.dialect.id} prompt 应内嵌 canonical 契约`);
    // 每个节点 prompt 也在 artifact.nodes 里可定位
    for (const n of a.nodes) {
      assert.match(n.promptDigest, /^sha256:[0-9a-f]{64}$/);
      assert.equal(n.tokenEstimate, estimateTokens(n.prompt));
      assert.ok(n.prompt.includes(n.label));
    }
  }
  const prompts = res.artifacts.map((a) => a.prompt);
  assert.equal(new Set(prompts).size, 8, "八种方言的 prompt 必须不同（不是同一个模板复制八次）");
  assert.notEqual(res.artifacts[0].promptDigest, res.artifacts[1].promptDigest);
});

test("方言渲染由描述数据驱动：各自的区块标记与分区标题都出现，且都接住同一份契约", () => {
  const ir = template("research-brief");
  const res = compileAll(ir, { now: NOW });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  const [ds, cl, gpt] = res.artifacts;
  assert.ok(ds.prompt.startsWith("## 任务"));
  assert.ok(ds.prompt.includes("<!-- dsh-spinner:contract:begin -->"));
  assert.ok(ds.prompt.includes("<!-- dsh-spinner:contract:end -->"));
  assert.ok(ds.prompt.includes("### 节点 撰写研究简报"));
  assert.ok(ds.prompt.includes("## 输出自检"));

  assert.ok(cl.prompt.startsWith("# 编排任务"));
  assert.ok(cl.prompt.includes("<contract>"));
  assert.ok(cl.prompt.includes("</contract>"));
  assert.ok(cl.prompt.includes('<node id="compose_brief">'));
  assert.ok(cl.prompt.includes("<title>撰写研究简报</title>"));
  assert.ok(cl.prompt.includes("<instructions>"));

  assert.ok(gpt.prompt.startsWith("## Orchestration Task"));
  assert.ok(gpt.prompt.includes("<!-- CONTRACT:BEGIN -->"));
  assert.ok(gpt.prompt.includes("## Node: 撰写研究简报 (compose_brief)"));
  assert.ok(gpt.prompt.includes("## Output checklist"));

  // 共享的契约正文（canonical JSON）逐字节一致
  const canon = canonicalJson(contractCore(ir));
  for (const a of res.artifacts) assert.ok(a.prompt.includes(canon));
  assert.equal(new Set(res.artifacts.map((a) => a.contractSnapshot.contract.inputs[0].name)).size, 1);
});

test("编译是确定性的：相同 IR 与时间 → 字节级相同的产物；时间变化只影响 generatedAt", () => {
  const ir = template("repair-review-merge");
  const a = compileAll(ir, { now: NOW });
  const b = compileAll(ir, { now: NOW });
  assert.deepEqual(a, b);
  const c = compileAll(ir, { now: "2026-12-19T00:00:00.000Z" });
  assert.equal(c.artifacts[0].prompt, a.artifacts[0].prompt);
  assert.equal(c.artifacts[0].promptDigest, a.artifacts[0].promptDigest);
  assert.equal(c.artifacts[0].contractHash, a.artifacts[0].contractHash);
  assert.equal(c.artifacts[0].generatedAt, "2026-12-19T00:00:00.000Z");
  // 输入 IR 不被修改（冻结也照样能编译）
  const frozen = structuredClone(ir);
  const deepFreeze = (v) => {
    if (v && typeof v === "object") { Object.freeze(v); for (const x of Object.values(v)) deepFreeze(x); }
    return v;
  };
  assert.equal(compile(deepFreeze(frozen), "deepseek", { now: NOW }).ok, true);
  assert.deepEqual(frozen, ir);
  // now 缺省也能编译
  assert.equal(compile(template("feature-slice"), "claude").ok, true);
});

test("intent 只渲染到所属节点：goal / context / constraints / acceptance / prohibitions 进入 prompt", () => {
  const ir = withIntent({
    goal: "总结用户给出的主题",
    context: "输出会直接展示给请求者",
    constraints: ["只用一句中文"],
    acceptance: ["不超过 30 个字"],
    prohibitions: ["不要编造事实"]
  });
  const res = compile(ir, "deepseek", { now: NOW });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  const prompt = res.artifact.prompt;
  for (const s of ["总结用户给出的主题", "输出会直接展示给请求者", "只用一句中文", "不超过 30 个字", "不要编造事实"]) assert.ok(prompt.includes(s), s);
  assert.ok(prompt.includes("**目标**：总结用户给出的主题"));
  assert.ok(prompt.includes("**禁止事项**："));
  const draft = res.artifact.nodes.find((n) => n.id === "draft");
  assert.equal(res.artifact.nodes.length, 1);
  assert.ok(draft.prompt.includes("总结用户给出的主题"));
  assert.equal(draft.prompt.includes("bad"), false);
  // 没有 intent 的结构节点不生成 prompt
  assert.equal(res.artifact.nodes.some((n) => n.id === "answer"), false);
});

test("净化：角色扮演被移除并给出 FORGE_W_COMPILE_SANITIZED；残留 intent 为空 → FORGE_E_COMPILE_EMPTY_INTENT", () => {
  const ir = withIntent({ goal: "请总结主题。你现在是责任编辑。保持客观。" });
  const res = compile(ir, "deepseek", { now: NOW });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.deepEqual(codes(res.warnings), ["FORGE_W_COMPILE_SANITIZED"]);
  assert.equal(res.warnings[0].nodeId, "draft");
  assert.equal(res.warnings[0].path, "nodes[1].intent");
  assert.equal(res.artifact.prompt.includes("你现在是"), false);
  assert.equal(res.artifact.prompt.includes("责任编辑"), false);
  assert.ok(res.artifact.prompt.includes("请总结主题"));
  assert.ok(res.artifact.prompt.includes("保持客观"));

  const empty = compile(withIntent({ goal: "你现在是一个写作助手。" }), "deepseek", { now: NOW });
  assert.equal(empty.ok, false);
  assert.ok(codes(empty.errors).includes("FORGE_E_COMPILE_EMPTY_INTENT"));
  assert.ok(codes(empty.warnings).includes("FORGE_W_COMPILE_SANITIZED"));
});

test("否定式指令上限：默认只警告，strict 升级为错误；契约 forbid 与方言外壳不计入", () => {
  assert.equal(MAX_NEGATIVE_INSTRUCTIONS, 2);
  const intent = { goal: "整理文本。不要改变原意。", constraints: ["保留来源"], acceptance: ["结果可复核"], prohibitions: ["不要添加来源", "不要省略关键点"] };
  assert.equal(countNegativeInstructions(intent), 3);
  assert.equal(countNegativeInstructions({ goal: "写出摘要。保持原意。" }), 0);
  assert.deepEqual(splitSentences("第一句。第二句！Third?"), ["第一句", "第二句", "Third"]);

  const ir = withIntent({ goal: "整理文本", constraints: ["保留来源"], acceptance: ["结果可复核"], prohibitions: ["不要添加来源", "不要省略关键点", "不要改变结构"] });
  const soft = compile(ir, "deepseek", { now: NOW });
  assert.equal(soft.ok, true, JSON.stringify(soft.errors));
  const warn = soft.warnings.find((w) => w.code === "FORGE_W_COMPILE_NEGATIVE_LIMIT");
  assert.ok(warn, "默认应给出否定式指令超限警告");
  assert.equal(warn.level, "warning");
  assert.equal(warn.nodeId, "draft");

  const strict = compile(ir, "deepseek", { strict: true, now: NOW });
  assert.equal(strict.ok, false);
  assert.ok(codes(strict.errors).includes("FORGE_E_COMPILE_NEGATIVE_LIMIT"));
  const err = strict.errors.find((e) => e.code === "FORGE_E_COMPILE_NEGATIVE_LIMIT");
  assert.equal(err.level, "error");
  assert.equal(err.nodeId, "draft");

  // 恰好等于上限 2 不触发
  const atLimit = withIntent({ goal: "整理文本", prohibitions: ["不要添加来源", "不要省略关键点"] });
  const okRes = compile(atLimit, "deepseek", { strict: true, now: NOW });
  assert.equal(okRes.ok, true, JSON.stringify(okRes.errors));
  assert.deepEqual(okRes.warnings, []);
});

test("未知方言 / 空方言表 → FORGE_E_COMPILE_DIALECT_UNKNOWN；默认只含内置目录的八个方言", () => {
  const ir = fixture("valid-minimal");
  const res = compile(ir, "llama", { now: NOW });
  assert.equal(res.ok, false);
  assert.deepEqual(codes(res.errors), ["FORGE_E_COMPILE_DIALECT_UNKNOWN"]);
  assert.equal(res.errors[0].level, "error");
  const empty = compile(ir, "deepseek", { dialects: {}, now: NOW });
  assert.deepEqual(codes(empty.errors), ["FORGE_E_COMPILE_DIALECT_UNKNOWN"]);
  const none = compile(ir, "", { now: NOW });
  assert.deepEqual(codes(none.errors), ["FORGE_E_COMPILE_DIALECT_UNKNOWN"]);
  // 传入的方言表就是全部可用方言：只传入 claude 时 deepseek 也不可得
  const custom = compile(ir, "deepseek", { dialects: { claude: loadDialects().dialects.claude }, now: NOW });
  assert.deepEqual(codes(custom.errors), ["FORGE_E_COMPILE_DIALECT_UNKNOWN"]);
});

test("残留占位符 → FORGE_E_COMPILE_UNRESOLVED_PLACEHOLDER", () => {
  const ir = fixture("valid-minimal");
  ir.nodes[1].label = "坏标签 {{oops}}";
  ir.nodes[1].intent = { goal: "写出回复" };
  const res = compile(ir, "deepseek", { now: NOW });
  assert.equal(res.ok, false);
  assert.ok(codes(res.errors).includes("FORGE_E_COMPILE_UNRESOLVED_PLACEHOLDER"));
  assert.ok(res.errors.find((e) => e.code === "FORGE_E_COMPILE_UNRESOLVED_PLACEHOLDER").message.includes("{{oops}}"));
});

test("契约块抽取自检失败 → FORGE_E_COMPILE_CONTRACT_MISMATCH（方言外壳损坏时拒绝出产物）", () => {
  const ir = fixture("valid-minimal");
  const ds = loadDialects().dialects.deepseek;
  const broken = structuredClone(ds);
  broken.blocks.contractOpen = ["<contract>"];
  broken.blocks.contractClose = ['"']; // 终点标记会在 canonical JSON 的第一个引号处提前命中
  const res = compile(ir, "deepseek", { dialects: { deepseek: broken }, now: NOW });
  assert.equal(res.ok, false);
  assert.ok(codes(res.errors).includes("FORGE_E_COMPILE_CONTRACT_MISMATCH"));
  const e = res.errors.find((x) => x.code === "FORGE_E_COMPILE_CONTRACT_MISMATCH");
  assert.equal(e.level, "error");
  assert.equal(e.path, "prompt");
});

test("token 估算确定性 + 预算：单节点 / 整体超限 → FORGE_E_COMPILE_BUDGET_EXCEEDED；全部方言合计超限也拒绝", () => {
  assert.equal(estimateTokens("中文ab"), 3);
  assert.equal(estimateTokens(""), 0);
  assert.equal(estimateTokens("abcd"), 1);

  const tiny = fixture("valid-minimal");
  tiny.contract.budget.tokens = 100;
  const single = compile(tiny, "deepseek", { now: NOW });
  assert.equal(single.ok, false);
  assert.ok(codes(single.errors).includes("FORGE_E_COMPILE_BUDGET_EXCEEDED"));
  const all = compileAll(tiny, { now: NOW });
  assert.equal(all.ok, false);
  assert.ok(codes(all.errors).includes("FORGE_E_COMPILE_BUDGET_EXCEEDED"));

  // 单方言每份都低于预算，但八份合计超过 → compileAll 在 artifacts 上报错；单方言仍可编译
  const tight = fixture("valid-minimal");
  tight.contract.budget.tokens = 1000;
  const one = compile(tight, "deepseek", { now: NOW });
  assert.equal(one.ok, true, JSON.stringify(one.errors));
  assert.ok(one.artifact.tokenEstimate < 1000);
  const bundle = compileAll(tight, { now: NOW });
  assert.equal(bundle.ok, false);
  const agg = bundle.errors.find((e) => e.code === "FORGE_E_COMPILE_BUDGET_EXCEEDED" && e.path === "artifacts");
  assert.ok(agg, "应存在聚合预算错误");
  assert.equal(bundle.artifacts.length, 0);
});

test("不合法 IR 直接返回 validateIR 的错误（不产生任何产物）", () => {
  const res = compileAll(fixture("bare-edge"), { now: NOW });
  assert.equal(res.ok, false);
  assert.deepEqual(codes(res.errors), ["FORGE_E_BARE_EDGE", "FORGE_E_BARE_EDGE"]);
  assert.deepEqual(res.artifacts, []);
  const invalidJsonShape = compile({ formatVersion: 1 }, "deepseek", { now: NOW });
  assert.equal(invalidJsonShape.ok, false);
  assert.ok(invalidJsonShape.errors.length > 0);
});
