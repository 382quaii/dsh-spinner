#!/usr/bin/env node
// forge-project —— dsh-spinner P1 投影 CLI（只读）：IR → 表单 JSON / 文本 DAG / Mermaid。
// 用法：forge-project <file> --format form|dag|mermaid [--json]
// 退出码：0 成功；1 IR 校验未通过或 JSON 不合法；2 用法或环境错误。
// 投影绝不写回 IR；用户可见文本只用 label（中文默认），机器名只作 internalName 附带。

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateIR } from "../../core-contracts/validate.js";
import { projectForm, projectTextDag, toMermaid } from "../../forge-authoring/projection.js";

export const FORMATS = Object.freeze(["form", "dag", "mermaid"]);
export const USAGE = [
  "用法: forge-project <file> --format form|dag|mermaid [--json]",
  "",
  "  <file>             要投影的 IR JSON 文件（只读，不会修改文件）",
  "  --format form      表单投影（纯 JSON 数据）",
  "  --format dag       只读文本 DAG（分层面板，给人/终端/模型读）",
  "  --format mermaid   只读 Mermaid flowchart 文本",
  "  --json             以 JSON 输出：form 为表单对象；dag / mermaid 为 { format, text }",
  "  -h, --help         显示本帮助",
  "",
  "退出码: 0 成功 | 1 IR 校验未通过 | 2 用法或环境错误"
].join("\n");

export function parseArgs(argv) {
  const opts = { file: null, format: null, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const need = () => {
      const v = argv[i + 1];
      if (v === undefined) throw new Error(`${arg} 缺少参数值`);
      i += 1;
      return v;
    };
    if (arg === "--format") opts.format = need();
    else if (arg.startsWith("--format=")) opts.format = arg.slice("--format=".length);
    else if (arg === "--json") opts.json = true;
    else if (arg === "-h" || arg === "--help") opts.help = true;
    else if (arg.startsWith("-")) throw new Error(`未知选项: ${arg}`);
    else if (opts.file === null) opts.file = arg;
    else throw new Error(`多余的参数: ${arg}`);
  }
  return opts;
}

const defaultIo = { stdout: (s) => process.stdout.write(s), stderr: (s) => process.stderr.write(s) };

/** @returns {0 | 1 | 2} */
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
  if (!opts.file) {
    err(`缺少要投影的 IR 文件\n${USAGE}\n`);
    return 2;
  }
  if (!opts.format) opts.format = "form";
  if (!FORMATS.includes(opts.format)) {
    err(`未知的投影格式: ${opts.format}（只支持 ${FORMATS.join(" / ")}）\n`);
    return 2;
  }
  let text;
  try {
    text = readFileSync(opts.file, "utf8");
  } catch (e) {
    err(`无法读取文件 ${opts.file}: ${e.code ?? e.message}\n`);
    return 2;
  }
  let ir;
  try {
    ir = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (e) {
    err(`✘ ${opts.file} 不是合法的 JSON：${e.message}\n`);
    return 1;
  }
  try {
    const validation = validateIR(ir);
    if (!validation.ok) {
      if (opts.json) out(`${JSON.stringify({ ok: false, errors: validation.errors }, null, 2)}\n`);
      else {
        err(`✘ IR 校验未通过，无法投影：${validation.errors.length} 个错误\n`);
        for (const d of validation.errors) err(`  [${d.code}] ${d.path || "(根)"}: ${d.message}\n`);
      }
      return 1;
    }
    if (opts.format === "form") {
      const form = projectForm(ir);
      out(`${JSON.stringify(form, null, 2)}\n`);
      return 0;
    }
    const rendered = opts.format === "dag" ? projectTextDag(ir) : toMermaid(ir);
    if (opts.json) out(`${JSON.stringify({ format: opts.format, text: rendered }, null, 2)}\n`);
    else out(rendered.endsWith("\n") ? rendered : `${rendered}\n`);
    return 0;
  } catch (e) {
    err(`内部错误: ${e && e.stack ? e.stack : e}\n`);
    return 2;
  }
}

const invokedDirectly = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return path.resolve(entry).toLowerCase() === path.resolve(fileURLToPath(import.meta.url)).toLowerCase();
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
