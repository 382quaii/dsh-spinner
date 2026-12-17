#!/usr/bin/env node
// forge-validate —— dsh-spinner P0 校验 CLI。
// 用法：node packages/forge-cli/bin/forge-validate.js <file> [--json] [--strict]
// 退出码：0 通过；1 校验未通过（IR 不合法 / 文件不是合法 JSON）；2 用法或环境错误（参数错误、文件读不到、内部异常）。
//
// 可测试性：核心逻辑导出为 runCli(argv, io) → 退出码（不直接写 process.exitCode），
// 文件末尾仅在作为入口脚本执行时才把返回值写入 process.exitCode。

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateIR } from "../../core-contracts/validate.js";

export const USAGE = [
  "用法: forge-validate <file> [--json] [--strict]",
  "",
  "  <file>     要校验的 IR JSON 文件（可以给多个）",
  "  --json     把结果以 JSON 输出到 stdout（单文件: { file, ok, errors, warnings }；多文件: { ok, files: [...] }）",
  "  --strict   额外输出模板契约门禁警告（weaknesses / forbid / contractTests ≥ 3）",
  "  -h, --help 显示本帮助",
  "",
  "退出码: 0 通过 | 1 校验未通过 | 2 用法或环境错误"
].join("\n");

export function parseArgs(argv) {
  const opts = { json: false, strict: false, help: false, files: [] };
  for (const arg of argv) {
    if (arg === "--json") opts.json = true;
    else if (arg === "--strict") opts.strict = true;
    else if (arg === "-h" || arg === "--help") opts.help = true;
    else if (arg === "--") continue;
    else if (arg.startsWith("--")) throw new Error(`未知选项: ${arg}`);
    else if (arg.startsWith("-") && arg !== "-") throw new Error(`未知选项: ${arg}`);
    else opts.files.push(arg);
  }
  return opts;
}

function formatDiagnostic(diag) {
  const loc = diag.path === "" ? "(根)" : diag.path;
  const hint = diag.hint ? `\n      提示: ${diag.hint}` : "";
  return `  [${diag.code}] ${loc}${diag.nodeId ? ` (nodeId=${diag.nodeId})` : ""}${diag.edgeId ? ` (edgeId=${diag.edgeId})` : ""}: ${diag.message}${hint}`;
}

const defaultIo = {
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s)
};

/**
 * CLI 主逻辑（纯函数式：只通过 io 写输出、通过返回值给退出码）。
 * @param {string[]} argv 不含 node 与脚本路径
 * @param {{stdout: (s: string) => void, stderr: (s: string) => void}} [io]
 * @returns {0 | 1 | 2} 退出码
 */
export function runCli(argv, io = defaultIo) {
  const out = typeof io.stdout === "function" ? io.stdout : defaultIo.stdout;
  const err = typeof io.stderr === "function" ? io.stderr : defaultIo.stderr;

  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    err(`${e.message}\n${USAGE}\n`);
    return 2;
  }
  if (opts.help) {
    out(`${USAGE}\n`);
    return 0;
  }
  if (opts.files.length === 0) {
    err(`缺少要校验的文件\n${USAGE}\n`);
    return 2;
  }

  const results = [];
  for (const file of opts.files) {
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch (e) {
      err(`无法读取文件 ${file}: ${e.code ?? e.message}\n`);
      return 2;
    }
    let ir;
    try {
      // 去掉 UTF-8 BOM（Windows 记事本常见），再解析；
      ir = JSON.parse(text.replace(/^\uFEFF/, ""));
    } catch (e) {
      results.push({
        file,
        ok: false,
        errors: [{ code: "FORGE_E_STRUCTURE", level: "error", path: "", message: `文件不是合法的 JSON：${e.message}` }],
        warnings: []
      });
      continue;
    }
    let res;
    try {
      res = validateIR(ir, { strict: opts.strict });
    } catch (e) {
      err(`内部错误（校验 ${file} 时）: ${e && e.stack ? e.stack : e}\n`);
      return 2;
    }
    results.push({ file, ok: res.ok, errors: res.errors, warnings: res.warnings });
  }

  const anyInvalid = results.some((r) => !r.ok);

  if (opts.json) {
    const payload = results.length === 1 ? results[0] : { ok: !anyInvalid, files: results };
    out(`${JSON.stringify(payload, null, 2)}\n`);
    return anyInvalid ? 1 : 0;
  }

  for (const r of results) {
    if (r.ok) {
      const lines = [`✔ ${r.file} 校验通过（0 个错误，${r.warnings.length} 个警告）`];
      for (const w of r.warnings) lines.push(`  ⚠ [${w.code}] ${w.path || "(根)"}: ${w.message}`);
      out(`${lines.join("\n")}\n`);
    } else {
      const head = `✘ ${r.file} 校验未通过：${r.errors.length} 个错误，${r.warnings.length} 个警告`;
      const lines = [head, ...r.errors.map(formatDiagnostic), ...r.warnings.map((w) => `  ⚠ ${formatDiagnostic(w).trimStart()}`)];
      err(`${lines.join("\n")}\n`);
    }
  }
  return anyInvalid ? 1 : 0;
}

const invokedDirectly = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return resolve(entry).toLowerCase() === resolve(fileURLToPath(import.meta.url)).toLowerCase();
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  try {
    process.exitCode = runCli(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`内部错误: ${e && e.stack ? e.stack : e}\n`);
    process.exitCode = 2;
  }
}
