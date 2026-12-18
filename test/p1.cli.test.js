// P1 · CLI：forge-compile 与 forge-project（进程内 runCli 校验退出码与输出）。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

import { runCli as runCompile, parseArgs as parseCompileArgs, USAGE as COMPILE_USAGE } from "../packages/forge-cli/bin/forge-compile.js";
import { runCli as runProject, parseArgs as parseProjectArgs, USAGE as PROJECT_USAGE } from "../packages/forge-cli/bin/forge-project.js";
import { verifyContractHash } from "../packages/forge-authoring/contract.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRel = (name) => `fixtures/${name}.json`;
const templateRel = (name) => `templates/${name}.json`;

function call(fn, argv) {
  const stdout = [];
  const stderr = [];
  const code = fn(argv, { stdout: (s) => stdout.push(s), stderr: (s) => stderr.push(s) });
  return { code, stdout: stdout.join(""), stderr: stderr.join("") };
}
const compileRun = (argv) => call(runCompile, argv);
const projectRun = (argv) => call(runProject, argv);

function tempFile(name, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-spinner-cli-"));
  const file = path.join(dir, name);
  fs.writeFileSync(file, content, "utf8");
  return { dir, file };
}

// ---------------------------------------------------------------------------
// forge-compile
// ---------------------------------------------------------------------------

test("forge-compile --json（全部内置方言）：三份产物同 contractHash，自洽，退出码 0", () => {
  const r = compileRun(["--ir", templateRel("feature-slice"), "--json"]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stderr, "");
  const data = JSON.parse(r.stdout);
  assert.equal(data.ok, true);
  assert.deepEqual(data.warnings, []);
  assert.match(data.contractHash, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(data.artifacts.map((a) => a.dialect.id), ["deepseek", "claude", "gpt", "gemini", "kimi", "qwen", "grok", "generic"]);
  for (const a of data.artifacts) {
    assert.equal(a.contractHash, data.contractHash);
    assert.equal(verifyContractHash(a).ok, true);
  }
});

test("forge-compile --dialect 单选：--json 直接输出单个产物；多选按列出顺序输出", () => {
  const one = compileRun(["--ir", fixtureRel("valid-minimal"), "--dialect", "deepseek", "--json"]);
  assert.equal(one.code, 0, one.stderr);
  const artifact = JSON.parse(one.stdout);
  assert.equal(artifact.kind, "dsh-spinner-compiled-prompt");
  assert.equal(artifact.dialect.id, "deepseek");
  assert.equal(verifyContractHash(artifact).ok, true);

  const two = compileRun(["--ir", fixtureRel("valid-minimal"), "--dialect", "claude,gpt", "--json"]);
  assert.equal(two.code, 0, two.stderr);
  const data = JSON.parse(two.stdout);
  assert.deepEqual(data.artifacts.map((a) => a.dialect.id), ["claude", "gpt"]);
  assert.equal(data.artifacts[0].contractHash, data.artifacts[1].contractHash);
});

test("forge-compile 人类可读输出：摘要 + contractHash + token 估算；--template 通过时退出码 0", () => {
  const r = compileRun(["--ir", templateRel("research-brief"), "--template"]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stderr, "");
  assert.match(r.stdout, /✔ 编译通过：tpl\.research-brief（证据研究简报）→ deepseek, claude, gpt/);
  assert.match(r.stdout, /contractHash sha256:[0-9a-f]{64}/);
  assert.match(r.stdout, /deepseek:\d+t · claude:\d+t · gpt:\d+t/);
  // 位置参数写法与 --ir 等价
  const viaPositional = compileRun([templateRel("feature-slice"), "--json"]);
  assert.equal(viaPositional.code, 0);
  assert.equal(JSON.parse(viaPositional.stdout).ok, true);
});

test("forge-compile --out：写出 8 个方言 prompt 与 manifest.json，内容与摘要可复算", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-spinner-out-"));
  try {
    const r = compileRun(["--ir", templateRel("feature-slice"), "--out", outDir]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /已写出 9 个文件/);
    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, "manifest.json"), "utf8"));
    assert.equal(manifest.kind, "dsh-spinner-compiled-bundle");
    assert.equal(manifest.manifest.id, "tpl.feature-slice");
    assert.match(manifest.contractHash, /^sha256:[0-9a-f]{64}$/);
    assert.equal(manifest.artifacts.length, 8);
    for (const a of manifest.artifacts) {
      const file = path.join(outDir, a.file);
      assert.equal(fs.existsSync(file), true, a.file);
      const content = fs.readFileSync(file, "utf8");
      const digest = `sha256:${createHash("sha256").update(content, "utf8").digest("hex")}`;
      assert.equal(digest, a.promptDigest, `${a.file} 摘要可复算`);
      assert.ok(content.includes('"contract"') || content.includes("契约"), `${a.file} 应内嵌契约正文`);
      assert.ok(content.length > 500);
    }
    assert.equal(new Set(manifest.artifacts.map((a) => a.file)).size, 8);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test("forge-compile 失败路径：非法 IR / 模板门禁 / 未知方言 → 退出码 1 且给出对应错误码", () => {
  const badIr = compileRun(["--ir", fixtureRel("bare-edge")]);
  assert.equal(badIr.code, 1);
  assert.equal(badIr.stdout, "");
  assert.ok(badIr.stderr.includes("[FORGE_E_BARE_EDGE]"));
  const badJson = compileRun(["--ir", fixtureRel("bare-edge"), "--json"]);
  assert.equal(badJson.code, 1);
  assert.deepEqual(JSON.parse(badJson.stdout).errors.map((e) => e.code), ["FORGE_E_BARE_EDGE", "FORGE_E_BARE_EDGE"]);
  assert.deepEqual(JSON.parse(badJson.stdout).artifacts, []);

  const gate = compileRun(["--ir", fixtureRel("valid-minimal"), "--template"]);
  assert.equal(gate.code, 1);
  assert.equal(gate.stdout, "");
  assert.match(gate.stderr, /模板门禁未通过/);
  assert.ok(gate.stderr.includes("[FORGE_E_TEMPLATE_GATE]"));
  const gateJson = compileRun(["--ir", fixtureRel("valid-minimal"), "--template", "--json"]);
  assert.equal(gateJson.code, 1);
  assert.ok(JSON.parse(gateJson.stdout).errors.some((e) => e.code === "FORGE_E_TEMPLATE_GATE"));

  const unknown = compileRun(["--ir", fixtureRel("valid-minimal"), "--dialect", "llama"]);
  assert.equal(unknown.code, 1);
  assert.ok(unknown.stderr.includes("[FORGE_E_COMPILE_DIALECT_UNKNOWN]"));
});

test("forge-compile --strict：否定式指令超限由警告升级为错误；不加 --strict 退出码 0 带警告", () => {
  const ir = JSON.parse(fs.readFileSync(path.join(root, fixtureRel("valid-minimal")), "utf8"));
  ir.nodes[1].intent = { goal: "写回复", prohibitions: ["不要用比喻", "不要编造", "不要超过两句"] };
  const tmp = tempFile("neg.json", JSON.stringify(ir));
  try {
    const soft = compileRun(["--ir", tmp.file, "--dialect", "deepseek"]);
    assert.equal(soft.code, 0, soft.stderr);
    assert.ok(soft.stdout.includes("FORGE_W_COMPILE_NEGATIVE_LIMIT"));
    const strict = compileRun(["--ir", tmp.file, "--dialect", "deepseek", "--strict"]);
    assert.equal(strict.code, 1);
    assert.ok(strict.stderr.includes("[FORGE_E_COMPILE_NEGATIVE_LIMIT]"));
    const strictJson = compileRun(["--ir", tmp.file, "--dialect", "deepseek", "--strict", "--json"]);
    assert.equal(strictJson.code, 1);
    assert.ok(JSON.parse(strictJson.stdout).errors.some((e) => e.code === "FORGE_E_COMPILE_NEGATIVE_LIMIT"));
  } finally {
    fs.rmSync(tmp.dir, { recursive: true, force: true });
  }
});

test("forge-compile 用法与环境错误：退出码 2", () => {
  assert.equal(compileRun([]).code, 2);
  assert.match(compileRun([]).stderr, /缺少 --ir/);
  assert.equal(compileRun(["--nope"]).code, 2);
  assert.match(compileRun(["--nope"]).stderr, /未知选项/);
  assert.equal(compileRun(["--ir"]).code, 2);
  assert.match(compileRun(["--ir"]).stderr, /缺少参数值/);
  assert.equal(compileRun(["--ir", "fixtures/not-there.json"]).code, 2);
  assert.match(compileRun(["--ir", "fixtures/not-there.json"]).stderr, /无法读取文件/);
  const help = compileRun(["--help"]);
  assert.equal(help.code, 0);
  assert.ok(help.stdout.includes(COMPILE_USAGE));
  assert.match(COMPILE_USAGE, /forge-compile --ir/);
});

test("forge-compile 非法 JSON 文件：退出码 1，FORGE_E_STRUCTURE", () => {
  const tmp = tempFile("broken.json", "{ not json");
  try {
    const r = compileRun(["--ir", tmp.file]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /不是合法的 JSON/);
    const j = compileRun(["--ir", tmp.file, "--json"]);
    assert.equal(j.code, 1);
    assert.equal(JSON.parse(j.stdout).errors[0].code, "FORGE_E_STRUCTURE");
  } finally {
    fs.rmSync(tmp.dir, { recursive: true, force: true });
  }
});

test("forge-compile parseArgs：--dialect 可重复、逗号分隔、去重前保序；未知选项抛错", () => {
  const o = parseCompileArgs(["a.json", "--dialect", "deepseek,claude", "--dialect", "gpt", "--strict", "--json"]);
  assert.equal(o.ir, "a.json");
  assert.deepEqual(o.dialects, ["deepseek", "claude", "gpt"]);
  assert.equal(o.strict, true);
  assert.equal(o.json, true);
  assert.throws(() => parseCompileArgs(["--unknown"]), /未知选项/);
});

// ---------------------------------------------------------------------------
// forge-project
// ---------------------------------------------------------------------------

test("forge-project --format form：输出可解析的表单 JSON，只读且不改动文件", () => {
  const file = path.join(root, templateRel("feature-slice"));
  const before = fs.readFileSync(file);
  const r = projectRun([templateRel("feature-slice"), "--format", "form", "--json"]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stderr, "");
  const form = JSON.parse(r.stdout);
  assert.equal(form.readonly, true);
  assert.equal(form.title, "功能切片交付");
  assert.equal(form.nodes.length, JSON.parse(fs.readFileSync(file, "utf8")).nodes.length);
  assert.equal(fs.readFileSync(file).equals(before), true, "投影不得修改 IR 文件");
  // 不带 --json 的 form 同样是纯 JSON 数据
  const plain = projectRun([templateRel("feature-slice"), "--format", "form"]);
  assert.equal(plain.code, 0);
  assert.deepEqual(JSON.parse(plain.stdout), form);
});

test("forge-project --format dag / mermaid：文本输出；--json 包装为 { format, text }", () => {
  const dag = projectRun([templateRel("research-brief"), "--format", "dag"]);
  assert.equal(dag.code, 0, dag.stderr);
  assert.match(dag.stdout, /^# 文本 DAG · 证据研究简报/);
  assert.ok(dag.stdout.includes("人工确认："));
  assert.ok(dag.stdout.endsWith("\n"));
  const dagJson = JSON.parse(projectRun([templateRel("research-brief"), "--format", "dag", "--json"]).stdout);
  assert.equal(dagJson.format, "dag");
  assert.equal(dagJson.text, dag.stdout);

  const mmd = projectRun([templateRel("research-brief"), "--format=mermaid"]);
  assert.equal(mmd.code, 0, mmd.stderr);
  assert.ok(mmd.stdout.startsWith("flowchart TD\n"));
  const mmdJson = JSON.parse(projectRun([templateRel("research-brief"), "--format", "mermaid", "--json"]).stdout);
  assert.equal(mmdJson.format, "mermaid");
  assert.equal(mmdJson.text, mmd.stdout);
});

test("forge-project：非法 IR → 退出码 1，带错误码；用法/读文件失败 → 退出码 2", () => {
  const bad = projectRun([fixtureRel("bare-edge"), "--format", "dag"]);
  assert.equal(bad.code, 1);
  assert.equal(bad.stdout, "");
  assert.ok(bad.stderr.includes("[FORGE_E_BARE_EDGE]"));
  const badJson = projectRun([fixtureRel("bare-edge"), "--format", "dag", "--json"]);
  assert.equal(badJson.code, 1);
  assert.equal(JSON.parse(badJson.stdout).ok, false);
  assert.equal(JSON.parse(badJson.stdout).errors[0].code, "FORGE_E_BARE_EDGE");

  assert.equal(projectRun([]).code, 2);
  assert.match(projectRun([]).stderr, /缺少要投影的 IR 文件/);
  assert.equal(projectRun([fixtureRel("valid-minimal"), "--format", "pie"]).code, 2);
  assert.match(projectRun([fixtureRel("valid-minimal"), "--format", "pie"]).stderr, /未知的投影格式/);
  assert.equal(projectRun([fixtureRel("valid-minimal"), "--bogus"]).code, 2);
  assert.equal(projectRun(["fixtures/not-there.json"]).code, 2);
  assert.match(projectRun(["fixtures/not-there.json"]).stderr, /无法读取文件/);
  const help = projectRun(["--help"]);
  assert.equal(help.code, 0);
  assert.ok(help.stdout.includes(PROJECT_USAGE));
  assert.match(PROJECT_USAGE, /forge-project <file> --format/);
});

test("forge-project：默认格式 form；非法 JSON → 退出码 1；parseArgs 支持 --format=x", () => {
  const def = projectRun([fixtureRel("valid-minimal")]);
  assert.equal(def.code, 0);
  assert.equal(JSON.parse(def.stdout).title, "最小示例");
  const tmp = tempFile("bad.json", "not json at all");
  try {
    const r = projectRun([tmp.file]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /不是合法的 JSON/);
  } finally {
    fs.rmSync(tmp.dir, { recursive: true, force: true });
  }
  const opts = parseProjectArgs(["file.json", "--format=dag", "--json"]);
  assert.deepEqual(opts, { file: "file.json", format: "dag", json: true, help: false });
  assert.throws(() => parseProjectArgs(["--format"]), /缺少参数值/);
});
