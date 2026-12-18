// P1 · 方言注册表、净化器与方言污染扫描。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BUILTIN_DIALECT_IDS, DIALECT_DIR, loadDialect, loadDialects, validateDialectDescriptor } from "../packages/forge-authoring/dialects/index.js";
import { sanitizeIntentText, scanText } from "../packages/forge-authoring/sanitize.js";
import { collectIntentTexts, scanDialectPollution, validateIntentShape } from "../packages/forge-authoring/lint.js";
import { ERROR_CODES } from "../packages/core-contracts/errors.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));

test("方言注册表：注册八个内置方言（deepseek / claude / gpt / gemini / kimi / qwen / grok / generic），描述全部合法", () => {
  assert.deepEqual([...BUILTIN_DIALECT_IDS], ["deepseek", "claude", "gpt", "gemini", "kimi", "qwen", "grok", "generic"]);
  const res = loadDialects();
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.deepEqual(Object.keys(res.dialects).sort(), ["claude", "deepseek", "gemini", "generic", "gpt", "grok", "kimi", "qwen"]);
  for (const id of BUILTIN_DIALECT_IDS) {
    const one = loadDialect(id);
    assert.equal(one.ok, true);
    assert.equal(one.dialect.id, id);
    assert.equal(one.dialect.targetModelFamily, id);
    for (const key of ["contractOpen", "contractClose", "nodeOpen", "nodeClose", "promptOpen", "promptClose"]) {
      assert.ok(Array.isArray(one.dialect.blocks[key]), `${id}.blocks.${key}`);
    }
    assert.ok(one.dialect.rules.length >= 1);
    assert.ok(one.dialect.outputContract.length >= 1);
  }
  assert.equal(DIALECT_DIR, path.join(root, "packages", "forge-authoring", "dialects"));
  assert.equal(fs.existsSync(path.join(DIALECT_DIR, "custom.json")), false, "内置目录不含自定义方言（自定义方言由 loadCustomDialects 从独立目录加载）");
});

test("方言描述校验：结构不合法 → FORGE_E_DIALECT_INVALID", () => {
  const bad = validateDialectDescriptor({ schemaVersion: 2, id: "Bad ID", blocks: {} }, "dialects/bad.json");
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.length >= 5);
  assert.ok(bad.errors.every((e) => e.code === "FORGE_E_DIALECT_INVALID" && e.level === "error"));
  assert.equal(ERROR_CODES.FORGE_E_DIALECT_INVALID.producedBy, "validateDialectDescriptor");
  // 契约块起止标记不能相同
  const ds = read("packages/forge-authoring/dialects/deepseek.json");
  ds.blocks.contractClose = ds.blocks.contractOpen;
  assert.equal(validateDialectDescriptor(ds).ok, false);
  // 未知方言 id / 损坏的方言目录也归为同一码
  assert.equal(loadDialect("../etc/passwd").errors[0].code, "FORGE_E_DIALECT_INVALID");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-spinner-dialects-"));
  try {
    fs.writeFileSync(path.join(dir, "broken.json"), "{ not json", "utf8");
    fs.writeFileSync(path.join(dir, "okay.json"), JSON.stringify({ schemaVersion: 1, id: "other" }), "utf8");
    const loaded = loadDialects(dir);
    assert.equal(loaded.ok, false);
    assert.ok(loaded.errors.length >= 1);
    assert.ok(loaded.errors.every((e) => e.code === "FORGE_E_DIALECT_INVALID"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("sanitizeIntentText：移除角色扮演、模型名、思维链 / 格式技巧与方言标记，并保留其余内容", () => {
  const samples = [
    ["你现在是一个资深审稿人。请总结这段文字。", /你现在是|资深审稿人/, "请总结这段文字。"],
    ["请扮演医生回答我的问题。保持客观。", /扮演/, "保持客观。"],
    ["Act as a pirate and answer. Keep it short.", /Act as/, "Keep it short."],
    ["用 DeepSeek 来回答下面的问题。给出简短回复。", /DeepSeek/, "给出简短回复。"],
    ["请开启深度思考模式来评估这个方案。", /深度思考/, ""],
    ["请在回答中输出你的推理过程。直接给结论。", /推理过程/, "直接给结论。"],
    ["<think>hidden scratchpad</think>结论在这里。", /think/, "结论在这里。"],
    ["用 JSON 模式输出结果。", /JSON/, ""],
    ["### 节点 {{title}}\n真正的任务说明", /\{\{title\}\}/, "真正的任务说明"]
  ];
  for (const [input, removedPattern, kept] of samples) {
    const res = sanitizeIntentText(input);
    assert.equal(removedPattern.test(res.text), false, `残留: ${JSON.stringify(res.text)}（输入 ${input}）`);
    assert.ok(res.removed.length >= 1, `应记录 removed：${input}`);
    assert.ok(res.removed.every((r) => typeof r.kind === "string" && typeof r.matched === "string"));
    assert.equal(res.text.includes(kept), true, `应保留 ${JSON.stringify(kept)}，实际 ${JSON.stringify(res.text)}`);
  }
  // 纯意图文本不被改动
  const clean = "把故障报告按严重程度分成三类，给出每类的判定依据。";
  const unchanged = sanitizeIntentText(clean);
  assert.equal(unchanged.text, clean);
  assert.deepEqual(unchanged.removed, []);
  assert.equal(sanitizeIntentText("").text, "");
});

test("scanText / scanDialectPollution：扫描只读、按节点定位、五类污染都能命中", () => {
  const ir = read("fixtures/valid-minimal.json");
  ir.nodes[1].intent = {
    goal: "你现在是代码评审专家。写出回复。",
    constraints: ["用 Claude 的风格回答"],
    prohibitions: ["输出你的思维链"]
  };
  const scan = scanDialectPollution(ir);
  assert.equal(scan.ok, false);
  const kinds = new Set(scan.hits.map((h) => h.kind));
  assert.deepEqual([...kinds].sort(), ["model-name", "role-play", "vendor-trick"]);
  assert.ok(scan.hits.every((h) => h.nodeId === "draft"));
  assert.ok(scan.hits.some((h) => h.field === "constraints" && h.index === 0));
  // 扫描不改动 IR
  const snapshot = JSON.stringify(ir);
  scanDialectPollution(ir);
  assert.equal(JSON.stringify(ir), snapshot);
  // 干净模板 0 命中
  for (const name of ["feature-slice", "repair-review-merge", "research-brief"]) {
    const t = scanDialectPollution(read(`templates/${name}.json`));
    assert.equal(t.ok, true, `${name}: ${JSON.stringify(t.hits)}`);
  }
  // 方言标记
  const marker = scanText("<!-- dsh-spinner:contract:begin -->\n正文");
  assert.ok(marker.some((h) => h.kind === "dialect-marker"));
  // collectIntentTexts 覆盖全部字段
  const texts = collectIntentTexts({
    nodes: [{ id: "n", intent: { goal: "g", context: "c", constraints: ["a"], acceptance: ["b"], prohibitions: ["p"] } }]
  });
  assert.deepEqual(texts.map((t) => t.field), ["goal", "context", "constraints", "acceptance", "prohibitions"]);
});

test("validateIntentShape：goal 必填、数组字段必须是非空字符串数组、未知字段拒绝", () => {
  assert.equal(validateIntentShape({}).ok, true);
  assert.equal(validateIntentShape({ intent: { goal: "x" } }).ok, true);
  assert.equal(validateIntentShape({ intent: { goal: "   " } }).ok, false);
  assert.equal(validateIntentShape({ intent: { goal: "x", constraints: [""] } }).ok, false);
  assert.equal(validateIntentShape({ intent: { goal: "x", constraint: ["错拼字段"] } }).ok, false);
  assert.equal(validateIntentShape({ intent: { goal: "x", prohibitions: ["p"] } }).ok, true);
});
