// forge-cli 单元测试：进程内调用 runCli 校验退出码与输出；另有一条真实子进程冒烟测试
// （在禁止子进程管道的受限沙箱里会自动 skip，正常机器上会真实执行）。
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { runCli, parseArgs, USAGE } from "../packages/forge-cli/bin/forge-validate.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const cliPath = path.join(root, "packages", "forge-cli", "bin", "forge-validate.js");
const fixturePath = (name) => path.join(root, "fixtures", `${name}.json`);
const fixtureRel = (name) => `fixtures/${name}.json`;

function run(argv) {
  const stdout = [];
  const stderr = [];
  const code = runCli(argv, { stdout: (s) => stdout.push(s), stderr: (s) => stderr.push(s) });
  return { code, stdout: stdout.join(""), stderr: stderr.join("") };
}

// ---------------------------------------------------------------------------
// 1. 退出码 0：合法文件
// ---------------------------------------------------------------------------

test("CLI: valid-minimal → 退出码 0，stdout 提示校验通过，stderr 为空", () => {
  const r = run([fixtureRel("valid-minimal")]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /校验通过/);
  assert.match(r.stdout, /0 个错误/);
  assert.equal(r.stderr, "");
});

test("CLI: valid-loop / valid-with-bindings → 退出码 0", () => {
  for (const name of ["valid-loop", "valid-with-bindings"]) {
    const r = run([fixturePath(name)]);
    assert.equal(r.code, 0, `${name}: ${r.stderr}`);
    assert.equal(r.stderr, "");
  }
});

test("CLI: 带警告但合法的 join-default → 退出码 0，警告出现在 stdout", () => {
  const r = run([fixtureRel("join-default")]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /校验通过/);
  assert.match(r.stdout, /FORGE_W_JOIN_DEFAULTED/);
  assert.equal(r.stderr, "");
});

// ---------------------------------------------------------------------------
// 2. 退出码 1：每个非法 fixture → 对应错误码出现在 stderr
// ---------------------------------------------------------------------------

const INVALID = [
  ["bare-edge", "FORGE_E_BARE_EDGE"],
  ["schema-missing", "FORGE_E_SCHEMA_MISSING"],
  ["var-undeclared", "FORGE_E_VAR_UNDECLARED"],
  ["depth-4", "FORGE_E_DEPTH_EXCEEDED"],
  ["loop-no-controller", "FORGE_E_UNGUARDED_CYCLE"],
  ["loop-no-termination", "FORGE_E_UNGUARDED_CYCLE"],
  ["ai-loop-no-max", "FORGE_E_UNGUARDED_CYCLE"],
  ["two-userinput", "FORGE_E_USERINPUT_MULTIPLE"],
  ["missing-bindings", "FORGE_E_BINDING_MISSING"],
  ["deadlock", "FORGE_E_DEADLOCK"],
  ["orphan-node", "FORGE_E_ORPHAN"],
  ["name-collision", "FORGE_E_NAME_COLLISION"],
  ["budget-missing", "FORGE_E_BUDGET_MISSING"]
];

for (const [name, code] of INVALID) {
  test(`CLI: ${name} → 退出码 1，stderr 含 ${code}`, () => {
    const r = run([fixtureRel(name)]);
    assert.equal(r.code, 1);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /校验未通过/);
    assert.ok(r.stderr.includes(`[${code}]`), `stderr 应包含 [${code}]，实际：\n${r.stderr}`);
    assert.equal(r.stderr.includes("undefined"), false);
  });
}

// ---------------------------------------------------------------------------
// 3. --json
// ---------------------------------------------------------------------------

test("CLI --json: 合法文件 → 退出码 0，stdout 是 {file, ok, errors, warnings}，stderr 为空", () => {
  const r = run([fixtureRel("valid-minimal"), "--json"]);
  assert.equal(r.code, 0);
  assert.equal(r.stderr, "");
  const data = JSON.parse(r.stdout);
  assert.equal(data.file, fixtureRel("valid-minimal"));
  assert.equal(data.ok, true);
  assert.deepEqual(data.errors, []);
  assert.deepEqual(data.warnings, []);
});

test("CLI --json: 非法文件 → 退出码 1，stdout JSON 中带匹配的错误码与路径", () => {
  const r = run([fixtureRel("bare-edge"), "--json"]);
  assert.equal(r.code, 1);
  assert.equal(r.stderr, "");
  const data = JSON.parse(r.stdout);
  assert.equal(data.ok, false);
  assert.equal(data.file, fixtureRel("bare-edge"));
  assert.deepEqual(data.errors.map((e) => e.code), ["FORGE_E_BARE_EDGE", "FORGE_E_BARE_EDGE"]);
  for (const e of data.errors) {
    assert.equal(typeof e.message, "string");
    assert.equal(typeof e.path, "string");
    assert.equal(e.level, "error");
  }
});

test("CLI --json: join-default 的警告结构完整", () => {
  const r = run([fixtureRel("join-default"), "--json"]);
  assert.equal(r.code, 0);
  const data = JSON.parse(r.stdout);
  assert.equal(data.ok, true);
  assert.equal(data.warnings.length, 1);
  assert.equal(data.warnings[0].code, "FORGE_W_JOIN_DEFAULTED");
  assert.equal(data.warnings[0].level, "warning");
  assert.equal(data.warnings[0].nodeId, "merge");
});

test("CLI --json --strict: valid-minimal 通过但带 contractTests 警告；不加 --strict 则无警告", () => {
  const strict = JSON.parse(run([fixtureRel("valid-minimal"), "--json", "--strict"]).stdout);
  assert.equal(strict.ok, true);
  assert.ok(strict.warnings.some((w) => w.code === "FORGE_W_TEMPLATE_CONTRACT_TESTS_MISSING"));
  const plain = JSON.parse(run([fixtureRel("valid-minimal"), "--json"]).stdout);
  assert.deepEqual(plain.warnings, []);
});

test("CLI 多文件 + --json：{ ok:false, files:[...] }，退出码 1", () => {
  const r = run([fixtureRel("valid-minimal"), fixtureRel("bare-edge"), "--json"]);
  assert.equal(r.code, 1);
  const data = JSON.parse(r.stdout);
  assert.equal(data.ok, false);
  assert.equal(data.files.length, 2);
  assert.equal(data.files[0].ok, true);
  assert.equal(data.files[1].ok, false);
  assert.ok(data.files[1].errors.some((e) => e.code === "FORGE_E_BARE_EDGE"));
});

test("CLI 多文件（人类可读）：合法的打印到 stdout，非法的打印到 stderr，退出码 1", () => {
  const r = run([fixtureRel("valid-minimal"), fixtureRel("deadlock")]);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /valid-minimal\.json 校验通过/);
  assert.match(r.stderr, /deadlock\.json 校验未通过/);
  assert.ok(r.stderr.includes("[FORGE_E_DEADLOCK]"));
  assert.ok(/提示:/.test(r.stderr), "死锁诊断应带 hint 提示");
});

// ---------------------------------------------------------------------------
// 4. 退出码 2：用法 / 环境错误
// ---------------------------------------------------------------------------

test("CLI: 没有参数 → 退出码 2，stderr 给出用法", () => {
  const r = run([]);
  assert.equal(r.code, 2);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /缺少要校验的文件/);
  assert.ok(r.stderr.includes("用法: forge-validate"));
});

test("CLI: 未知选项 → 退出码 2", () => {
  const r = run(["--bogus", fixtureRel("valid-minimal")]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /未知选项: --bogus/);
  const r2 = run(["-x"]);
  assert.equal(r2.code, 2);
  assert.match(r2.stderr, /未知选项: -x/);
});

test("CLI: 文件不存在 → 退出码 2，stderr 指明读不到", () => {
  const r = run(["fixtures/definitely-not-here.json"]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /无法读取文件/);
  assert.match(r.stderr, /ENOENT/);
});

test("CLI: --help / -h → 退出码 0，打印用法", () => {
  for (const flag of ["--help", "-h"]) {
    const r = run([flag]);
    assert.equal(r.code, 0);
    assert.ok(r.stdout.includes(USAGE));
    assert.equal(r.stderr, "");
  }
});

test("CLI: 非法 JSON 文件 → 退出码 1，FORGE_E_STRUCTURE（JSON 模式亦可解析）", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dsh-spinner-cli-"));
  try {
    const bad = path.join(dir, "broken.json");
    writeFileSync(bad, "{ not valid json", "utf8");
    const human = run([bad]);
    assert.equal(human.code, 1);
    assert.match(human.stderr, /\[FORGE_E_STRUCTURE\]/);
    assert.match(human.stderr, /不是合法的 JSON/);
    const json = run([bad, "--json"]);
    assert.equal(json.code, 1);
    const data = JSON.parse(json.stdout);
    assert.equal(data.ok, false);
    assert.equal(data.errors[0].code, "FORGE_E_STRUCTURE");
    assert.equal(data.errors[0].path, "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI: 带 UTF-8 BOM 的合法 IR 文件 → 正常解析并通过", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dsh-spinner-cli-bom-"));
  try {
    const bomFile = path.join(dir, "bom.json");
    const text = readFileSync(fixturePath("valid-minimal"), "utf8");
    writeFileSync(bomFile, "\uFEFF" + text, "utf8");
    const r = run([bomFile, "--json"]);
    assert.equal(r.code, 0);
    assert.equal(JSON.parse(r.stdout).ok, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("parseArgs: 选项与文件可以任意顺序混排，-- 被忽略", () => {
  const opts = parseArgs(["a.json", "--strict", "b.json", "--json"]);
  assert.deepEqual(opts, { json: true, strict: true, help: false, files: ["a.json", "b.json"] });
});

// ---------------------------------------------------------------------------
// 5. 真实子进程冒烟测试（受限沙箱无法 spawn 管道时 skip）
// ---------------------------------------------------------------------------

test("真实子进程：CLI 退出码 0 / 1 / 2 与 stdout / stderr 行为", (t) => {
  const runProc = (args) => spawnSync(process.execPath, [cliPath, ...args], { cwd: root, encoding: "utf8" });
  const probe = runProc([fixtureRel("valid-minimal"), "--json"]);
  if (probe.error && probe.error.code === "EPERM") {
    t.skip("当前受限沙箱禁止子进程管道（EPERM）；已由 runCli 进程内用例覆盖，正常机器上会真实执行");
    return;
  }
  assert.equal(probe.error, undefined);
  assert.equal(probe.status, 0, probe.stderr);
  assert.equal(JSON.parse(probe.stdout).ok, true);

  const bad = runProc([fixtureRel("bare-edge"), "--json"]);
  assert.equal(bad.status, 1);
  assert.equal(JSON.parse(bad.stdout).errors[0].code, "FORGE_E_BARE_EDGE");

  const human = runProc([fixtureRel("bare-edge")]);
  assert.equal(human.status, 1);
  assert.equal(human.stdout, "");
  assert.match(human.stderr, /FORGE_E_BARE_EDGE/);

  const warn = runProc([fixtureRel("join-default")]);
  assert.equal(warn.status, 0);
  assert.match(warn.stdout, /FORGE_W_JOIN_DEFAULTED/);

  const missing = runProc(["fixtures/nope.json"]);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /无法读取文件/);

  const help = runProc(["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /用法: forge-validate/);
});
