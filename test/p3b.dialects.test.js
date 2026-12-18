// P3b · 八方言全部内置 + 自定义方言加载器（字段完整 + 契约一致性） + CLI --custom-dialects。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BUILTIN_DIALECT_IDS, DIALECT_DIR, loadDialects } from "../packages/forge-authoring/dialects/index.js";
import { compile, compileAll } from "../packages/forge-authoring/compiler.js";
import { contractCore, contractHash, verifyContractHash, canonicalJson } from "../packages/forge-authoring/contract.js";
import { defaultCustomDialectDir, loadCustomDialects, loadAllDialects, verifyDialectContract, explainDialectErrors } from "../packages/forge-authoring/dialect-loader.js";
import { runCli as runCompile } from "../packages/forge-cli/bin/forge-compile.js";
import { validateIR } from "../packages/core-contracts/validate.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const template = (name) => read(`templates/${name}.json`);
const NOW = "2026-12-18T00:00:00.000Z";

const ALL_IDS = ["deepseek", "claude", "gpt", "gemini", "kimi", "qwen", "grok", "generic"];
const MARKERS = {
  deepseek: "<!-- dsh-spinner:contract:begin -->",
  claude: "<contract>",
  gpt: "<!-- CONTRACT:BEGIN -->",
  gemini: "<!-- GEMINI:CONTRACT:BEGIN -->",
  kimi: "==== CONTRACT BEGIN ====",
  qwen: "========== 契约开始 ==========",
  grok: "----- CONTRACT BEGIN -----",
  generic: "[CONTRACT BEGIN]"
};

const baseDescriptor = () => structuredClone(read("packages/forge-authoring/dialects/deepseek.json"));
const customDescriptor = (id = "team-x", overrides = {}) => {
  const d = baseDescriptor();
  d.id = id;
  d.label = `Team ${id}`;
  d.targetModelFamily = id;
  d.description = "测试用自定义方言";
  d.blocks = { ...d.blocks, contractOpen: ["<<<TEAM CONTRACT>>>"], contractClose: ["<<<END TEAM CONTRACT>>>"], nodeOpen: ["### [Team] {{title}}"] };
  d.contractTitle = "## 团队契约";
  d.taskTitle = "## 团队任务";
  return { ...d, ...overrides };
};
function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-spinner-custom-dialects-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const writeDialect = (dir, id, desc) => fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(desc), "utf8");

test("八个内置方言：描述全部合法、编译产物各有自己的外壳、契约哈希与快照完全一致", () => {
  assert.deepEqual([...BUILTIN_DIALECT_IDS], ALL_IDS);
  const loaded = loadDialects();
  assert.equal(loaded.ok, true, JSON.stringify(loaded.errors));
  assert.deepEqual(Object.keys(loaded.dialects).sort(), [...ALL_IDS].sort());
  const ir = template("feature-slice");
  const res = compileAll(ir, { strict: true, now: NOW });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.deepEqual(res.artifacts.map((a) => a.dialect.id), ALL_IDS);
  const canon = canonicalJson(contractCore(ir));
  const expectedHash = contractHash(ir);
  for (const a of res.artifacts) {
    assert.equal(a.contractHash, expectedHash, a.dialect.id);
    assert.equal(a.targetModel, a.dialect.id);
    assert.ok(a.prompt.includes(MARKERS[a.dialect.id]), `${a.dialect.id} 应使用自己的契约块起止标记`);
    assert.ok(a.prompt.includes(canon), `${a.dialect.id} 应内嵌同一份 canonical 契约`);
    assert.deepEqual(a.contractSnapshot, contractCore(ir));
    assert.equal(verifyContractHash(a).ok, true);
    assert.ok(a.nodes.length >= 1, `${a.dialect.id} 应渲染 intent 节点`);
  }
  assert.equal(new Set(res.artifacts.map((a) => a.promptDigest)).size, 8, "八种方言的 prompt 互不相同");
  // 五种新方言的独有外壳特征
  const byId = Object.fromEntries(res.artifacts.map((a) => [a.dialect.id, a]));
  assert.ok(byId.gemini.prompt.includes("思考层级"));
  assert.ok(byId.kimi.prompt.includes("---- [材料与约束] ----"));
  assert.ok(byId.qwen.prompt.includes("【节点："));
  assert.ok(byId.qwen.prompt.includes("【输出与校验】"));
  assert.ok(byId.grok.prompt.includes("模式声明"));
  assert.ok(byId.generic.prompt.includes("## Contract"));
  assert.ok(byId.generic.prompt.includes("## Output Requirements"));
  // 同一模板用 prompt 中的契约块：所有方言产物都能通过抽取复核（verifyContractHash 已证）
});

test("defaultCustomDialectDir 遵循 DSH_HOME，否则落到 ~/.dsh/forge/dialects", () => {
  const old = process.env.DSH_HOME;
  try {
    process.env.DSH_HOME = path.join(os.tmpdir(), "dsh-home-test-xyz");
    assert.equal(defaultCustomDialectDir(), path.join(os.tmpdir(), "dsh-home-test-xyz", "forge", "dialects"));
    delete process.env.DSH_HOME;
    assert.equal(defaultCustomDialectDir(), path.join(os.homedir(), ".dsh", "forge", "dialects"));
  } finally {
    if (old === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = old;
  }
});

test("自定义方言目录不存在不算错误；空目录加载 0 个；loadAllDialects 仍给 8 个内置", () => {
  const missing = path.join(os.tmpdir(), `no-such-dir-${Date.now()}`);
  const none = loadCustomDialects({ dir: missing });
  assert.equal(none.ok, true);
  assert.deepEqual(none.dialects, {});
  assert.equal(none.errors.length, 0);
  assert.equal(none.fileCount, 0);
  withTempDir((dir) => {
    const empty = loadCustomDialects({ dir });
    assert.equal(empty.ok, true);
    assert.deepEqual(empty.dialects, {});
    const all = loadAllDialects({ dir });
    assert.equal(all.ok, true);
    assert.deepEqual(all.builtinIds, ALL_IDS);
    assert.deepEqual(all.customIds, []);
    assert.deepEqual(Object.keys(all.dialects).sort(), [...ALL_IDS].sort());
  });
});

test("合法自定义方言：通过字段 + 契约一致性检查，可编译，contractHash/snapshot 与内置一致；loadAllDialects 汇总 9 方言", () => {
  withTempDir((dir) => {
    const desc = customDescriptor("team-x");
    writeDialect(dir, "team-x", desc);
    const custom = loadCustomDialects({ dir });
    assert.equal(custom.ok, true, JSON.stringify(custom.errors));
    assert.deepEqual(Object.keys(custom.dialects), ["team-x"]);
    assert.equal(custom.fileCount, 1);

    const ir = template("feature-slice");
    const single = compile(ir, "team-x", { dialects: custom.dialects, now: NOW });
    assert.equal(single.ok, true, JSON.stringify(single.errors));
    assert.equal(single.artifact.dialect.id, "team-x");
    assert.equal(single.artifact.contractHash, contractHash(ir));
    assert.deepEqual(single.artifact.contractSnapshot, contractCore(ir));
    assert.ok(single.artifact.prompt.includes("<<<TEAM CONTRACT>>>"));
    assert.ok(single.artifact.prompt.includes("<<<END TEAM CONTRACT>>>"));
    assert.ok(single.artifact.prompt.includes("### [Team] "));
    assert.ok(single.artifact.prompt.includes("## 团队任务"));
    assert.equal(verifyContractHash(single.artifact).ok, true);

    const all = loadAllDialects({ dir });
    assert.equal(all.ok, true, JSON.stringify(all.errors));
    assert.deepEqual(all.customIds, ["team-x"]);
    assert.deepEqual(Object.keys(all.dialects).sort(), [...ALL_IDS, "team-x"].sort());
    const bundle = compileAll(ir, { dialects: all.dialects, strict: true, now: NOW });
    assert.equal(bundle.ok, true, JSON.stringify(bundle.errors));
    assert.deepEqual(bundle.artifacts.map((a) => a.dialect.id), [...ALL_IDS, "team-x"], "内置按固定顺序在前，自定义方言按 id 排序在后");
    assert.ok(bundle.artifacts.every((a) => a.contractHash === contractHash(ir)));
    // 默认编译不会自动载入自定义方言
    const direct = compile(ir, "team-x", { now: NOW });
    assert.equal(direct.ok, false);
    assert.equal(direct.errors[0].code, "FORGE_E_COMPILE_DIALECT_UNKNOWN");
  });
});

test("字段不完整的自定义方言被拒绝：FORGE_E_DIALECT_INVALID，explainDialectErrors 说明缺什么；坏 JSON / 坏文件名同样拒绝", () => {
  withTempDir((dir) => {
    const missing = baseDescriptor();
    missing.id = "broken-x";
    delete missing.blocks.contractClose;
    delete missing.rules;
    const bad = customDescriptor("broken-x");
    delete bad.blocks.contractClose;
    delete bad.rules;
    writeDialect(dir, "broken-x", bad);
    writeDialect(dir, "good-x", customDescriptor("good-x"));
    fs.writeFileSync(path.join(dir, "notjson.json"), "{ nope", "utf8");
    fs.writeFileSync(path.join(dir, "Bad Name.json"), JSON.stringify(customDescriptor("badname")), "utf8");
    const res = loadCustomDialects({ dir });
    assert.equal(res.ok, false);
    assert.ok(res.errors.length >= 3);
    assert.ok(res.errors.every((e) => e.code === "FORGE_E_DIALECT_INVALID"));
    assert.ok(res.errors.some((e) => /contractClose/.test(e.message)), "应说明缺少 contractClose");
    assert.ok(res.errors.some((e) => /rules/.test(e.message)), "应说明缺少 rules");
    assert.ok(res.errors.some((e) => /不是合法 JSON/.test(e.message)));
    assert.ok(res.errors.some((e) => /不是合法的方言 id/.test(e.message)));
    assert.deepEqual(Object.keys(res.dialects), ["good-x"], "合格的自定义方言仍可加载，不合格的被拒绝");
    const text = explainDialectErrors(res.errors);
    assert.match(text, /自定义方言加载失败/);
    assert.match(text, /FORGE_E_DIALECT_INVALID/);
    assert.match(text, /contractClose/);
    assert.equal(explainDialectErrors([]), "没有方言加载错误。");
  });
});

test("自定义方言 id 与内置冲突 → 拒绝加载（不覆盖 deepseek）", () => {
  withTempDir((dir) => {
    const imposter = customDescriptor("deepseek");
    writeDialect(dir, "deepseek", imposter);
    const res = loadCustomDialects({ dir });
    assert.equal(res.ok, false);
    assert.equal(res.dialects.deepseek, undefined);
    assert.ok(res.errors.some((e) => e.code === "FORGE_E_DIALECT_INVALID" && /冲突/.test(e.message)));
    // 内置 deepseek 仍正常工作
    assert.equal(loadDialects().dialects.deepseek.blocks.contractOpen[0], "<!-- dsh-spinner:contract:begin -->");
  });
});

test("契约一致性检查：能通过字段校验但渲染结果残留非法占位的自定义方言被拒绝（verifyDialectContract）", () => {
  withTempDir((dir) => {
    const d = customDescriptor("bad-shell-x");
    d.blocks.nodeOpen = ["### {{title}} {{not_a_known_token}}"];
    writeDialect(dir, "bad-shell-x", d);
    const res = loadCustomDialects({ dir });
    assert.equal(res.ok, false);
    assert.deepEqual(Object.keys(res.dialects), []);
    const e = res.errors.find((x) => x.code === "FORGE_E_DIALECT_INVALID");
    assert.ok(e);
    assert.match(e.message, /契约一致性检查失败/);
    assert.match(explainDialectErrors(res.errors), /契约一致性检查失败/);
    // 直接调用 verifyDialectContract 得到同样结论
    const direct = verifyDialectContract(d);
    assert.equal(direct.ok, false);
    assert.match(direct.errors[0].message, /契约一致性检查失败/);
  });
});

test("探针 IR 合法，validateIR 通过并带 intent 节点；基准哈希与内置 deepseek 一致", () => {
  const probe = read("packages/forge-authoring/probe-ir.json");
  assert.equal(validateIR(probe).ok, true, JSON.stringify(validateIR(probe).errors));
  assert.ok(probe.nodes.some((n) => n.intent?.goal));
  assert.equal(verifyDialectContract(loadDialects().dialects.deepseek).ok, true);
  assert.equal(verifyDialectContract(loadDialects().dialects.deepseek).contractHash, contractHash(probe));
});

test("CLI forge-compile：--dialects-dir / --custom-dialects 加载自定义方言并参与全量或单方言编译；不合格时退出码 1", () => {
  withTempDir((dir) => {
    writeDialect(dir, "team-x", customDescriptor("team-x"));
    const irFile = path.join(root, "templates", "feature-slice.json");
    // runCompile 返回退出码，JSON 写到 stdout
    const out = [];
    const err = [];
    const code = runCompile(["--ir", irFile, "--dialects-dir", dir, "--json"], { stdout: (s) => out.push(s), stderr: (s) => err.push(s) });
    assert.equal(code, 0, err.join(""));
    const data = JSON.parse(out.join(""));
    assert.equal(data.ok, true);
    assert.deepEqual(data.artifacts.map((a) => a.dialect.id), [...ALL_IDS, "team-x"]);
    assert.ok(data.artifacts.every((a) => a.contractHash === data.contractHash));

    const singleOut = [];
    const singleCode = runCompile(["--ir", irFile, "--dialect", "team-x", "--dialects-dir", dir, "--json"], { stdout: (s) => singleOut.push(s), stderr: () => {} });
    assert.equal(singleCode, 0);
    const artifact = JSON.parse(singleOut.join(""));
    assert.equal(artifact.dialect.id, "team-x");
    assert.equal(verifyContractHash(artifact).ok, true);

    // 不带自定义标志时 team-x 未知
    const noFlag = runCompile(["--ir", irFile, "--dialect", "team-x"], { stdout: () => {}, stderr: () => {} });
    assert.equal(noFlag, 1);
  });
  withTempDir((badDir) => {
    const broken = customDescriptor("broken-y");
    delete broken.blocks.contractOpen;
    writeDialect(badDir, "broken-y", broken);
    const irFile = path.join(root, "templates", "feature-slice.json");
    const errs = [];
    const code = runCompile(["--ir", irFile, "--custom-dialects", "--dialects-dir", badDir], { stdout: () => {}, stderr: (s) => errs.push(s) });
    assert.equal(code, 1);
    const text = errs.join("");
    assert.match(text, /方言加载失败/);
    assert.match(text, /FORGE_E_DIALECT_INVALID/);
    const out = [];
    const jCode = runCompile(["--ir", irFile, "--dialects-dir", badDir, "--json"], { stdout: (s) => out.push(s), stderr: () => {} });
    assert.equal(jCode, 1);
    const payload = JSON.parse(out.join(""));
    assert.equal(payload.ok, false);
    assert.ok(payload.errors.every((e) => e.code === "FORGE_E_DIALECT_INVALID"));
  });
});
