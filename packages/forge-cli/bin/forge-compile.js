#!/usr/bin/env node
// forge-compile —— dsh-spinner P1 编译 CLI（IR → 三方言 prompt 产物）。
// 用法：forge-compile --ir <file> [--dialect deepseek,claude,gpt] [--out <dir>] [--template] [--strict] [--json]
// 退出码：0 成功；1 校验/模板门禁/编译失败；2 用法或环境错误。
// 只做离线编译：不联网、不调模型、不执行 IR。

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compile, compileAll } from "../../forge-authoring/compiler.js";
import { verifyContractHash } from "../../forge-authoring/contract.js";
import { validateTemplate } from "../../forge-authoring/validate-template.js";
import { loadDialects } from "../../forge-authoring/dialects/index.js";
import { defaultCustomDialectDir, loadCustomDialects } from "../../forge-authoring/dialect-loader.js";

export const USAGE = [
  "用法: forge-compile --ir <file> [--dialect <id[,id]>] [--out <dir>] [--template] [--strict] [--json]",
  "",
  "  --ir <file>       要编译的 IR JSON 文件（也可以把路径直接写在第一个位置参数）",
  "  --dialect <ids>   只编译指定方言（逗号分隔）；缺省编译全部已注册方言（内置 8 个：deepseek,claude,gpt,gemini,kimi,qwen,grok,generic）",
  "  --custom-dialects 额外加载自定义方言目录（默认 <DSH_HOME 或 ~/.dsh>/forge/dialects）；不合格的方言拒绝加载",
  "  --dialects-dir <dir>  自定义方言目录（隐含 --custom-dialects）",
  "  --out <dir>       把产物写成文件：<out>/<manifest.id>.<dialect>.prompt.md 与 <out>/manifest.json",
  "  --template        先跑模板门禁 validateTemplate；不通过则退出码 1",
  "  --strict          把否定式指令超限升级为错误（FORGE_E_COMPILE_NEGATIVE_LIMIT）",
  "  --json            结果以 JSON 打印到 stdout",
  "  -h, --help        显示本帮助",
  "",
  "退出码: 0 成功 | 1 校验/门禁/编译失败 | 2 用法或环境错误"
].join("\n");

export function parseArgs(argv) {
  const opts = { ir: null, dialects: [], out: null, template: false, strict: false, json: false, help: false, custom: false, dialectsDir: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const need = () => {
      const v = argv[i + 1];
      if (v === undefined) throw new Error(`${arg} 缺少参数值`);
      i += 1;
      return v;
    };
    if (arg === "--ir") opts.ir = need();
    else if (arg === "--dialect") opts.dialects.push(...need().split(",").map((s) => s.trim()).filter(Boolean));
    else if (arg === "--out") opts.out = need();
    else if (arg === "--custom-dialects") opts.custom = true;
    else if (arg === "--dialects-dir") {
      opts.dialectsDir = need();
      opts.custom = true;
    }
    else if (arg === "--template") opts.template = true;
    else if (arg === "--strict") opts.strict = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "-h" || arg === "--help") opts.help = true;
    else if (arg.startsWith("-")) throw new Error(`未知选项: ${arg}`);
    else if (opts.ir === null) opts.ir = arg;
    else throw new Error(`多余的参数: ${arg}`);
  }
  return opts;
}

const fmt = (d) => `  [${d.code}] ${d.path || "(根)"}: ${d.message}`;
const defaultIo = { stdout: (s) => process.stdout.write(s), stderr: (s) => process.stderr.write(s) };

/**
 * @returns {0 | 1 | 2}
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
  if (!opts.ir) {
    err(`缺少 --ir <file>\n${USAGE}\n`);
    return 2;
  }
  let text;
  try {
    text = readFileSync(opts.ir, "utf8");
  } catch (e) {
    err(`无法读取文件 ${opts.ir}: ${e.code ?? e.message}\n`);
    return 2;
  }
  let ir;
  try {
    ir = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (e) {
    const diag = { code: "FORGE_E_STRUCTURE", level: "error", path: "", message: `文件不是合法的 JSON：${e.message}` };
    if (opts.json) out(`${JSON.stringify({ ok: false, errors: [diag], warnings: [], artifacts: [] }, null, 2)}\n`);
    else err(`✘ ${opts.ir} 不是合法的 JSON：${e.message}\n`);
    return 1;
  }

  const errors = [];
  const warnings = [];
  try {
    // 自定义方言（P3b）：只有显式要求才加载；任何不合格的自定义方言都被拒绝并导致本次编译失败
    let registry;
    if (opts.custom) {
      const builtin = loadDialects();
      const custom = loadCustomDialects({ dir: opts.dialectsDir ?? defaultCustomDialectDir() });
      const loadErrors = [...builtin.errors, ...custom.errors];
      if (loadErrors.length > 0) {
        if (opts.json) out(`${JSON.stringify({ ok: false, errors: loadErrors, warnings: [], artifacts: [] }, null, 2)}\n`);
        else {
          err(`✘ 方言加载失败：${loadErrors.length} 个错误\n`);
          for (const d of loadErrors) err(`${fmt(d)}\n`);
        }
        return 1;
      }
      registry = { ...builtin.dialects, ...custom.dialects };
    }
    // 模板门禁（可选）
    if (opts.template) {
      const t = validateTemplate(ir);
      warnings.push(...t.warnings);
      if (!t.ok) {
        if (opts.json) out(`${JSON.stringify({ ok: false, errors: t.errors, warnings: t.warnings, artifacts: [] }, null, 2)}\n`);
        else {
          err(`✘ 模板门禁未通过：${t.errors.length} 个错误，${t.warnings.length} 个警告\n`);
          for (const d of t.errors) err(`${fmt(d)}\n`);
        }
        return 1;
      }
    }

    const artifacts = [];
    let commonHash = null;
    if (opts.dialects.length > 0) {
      for (const id of opts.dialects) {
        const res = compile(ir, id, { strict: opts.strict, ...(registry ? { dialects: registry } : {}) });
        errors.push(...res.errors);
        warnings.push(...res.warnings);
        if (res.ok) {
          artifacts.push(res.artifact);
          if (commonHash === null) commonHash = res.artifact.contractHash;
        }
      }
    } else {
      const res = compileAll(ir, { strict: opts.strict, ...(registry ? { dialects: registry } : {}) });
      errors.push(...res.errors);
      warnings.push(...res.warnings);
      artifacts.push(...res.artifacts);
      commonHash = res.contractHash;
    }
    if (errors.length === 0) {
      for (const a of artifacts) {
        const v = verifyContractHash(a);
        if (!v.ok) errors.push(...v.errors);
      }
    }
    if (errors.length > 0) {
      if (opts.json) out(`${JSON.stringify({ ok: false, errors, warnings, artifacts: [] }, null, 2)}\n`);
      else {
        err(`✘ 编译失败：${errors.length} 个错误，${warnings.length} 个警告\n`);
        for (const d of errors) err(`${fmt(d)}\n`);
        for (const d of warnings) err(`  ⚠ ${fmt(d).trimStart()}\n`);
      }
      return 1;
    }

    // 写出产物
    let files = [];
    if (opts.out) {
      const dir = path.resolve(opts.out);
      mkdirSync(dir, { recursive: true });
      for (const a of artifacts) {
        const fileName = `${ir.manifest.id}.${a.dialect.id}.prompt.md`;
        writeFileSync(path.join(dir, fileName), a.prompt, "utf8");
        files.push(fileName);
      }
      const manifestOut = {
        schemaVersion: 1,
        kind: "dsh-spinner-compiled-bundle",
        generator: artifacts[0]?.generator ?? { name: "dsh-spinner" },
        manifest: artifacts[0]?.manifest ?? null,
        contractHash: commonHash,
        generatedAt: artifacts[0]?.generatedAt ?? null,
        artifacts: artifacts.map((a, i) => ({
          dialect: a.dialect,
          file: files[i],
          promptDigest: a.promptDigest,
          tokenEstimate: a.tokenEstimate,
          nodeCount: a.nodes.length
        }))
      };
      writeFileSync(path.join(dir, "manifest.json"), `${JSON.stringify(manifestOut, null, 2)}\n`, "utf8");
      files.push("manifest.json");
    }

    if (opts.json) {
      const payload =
        artifacts.length === 1 && opts.out === null
          ? artifacts[0]
          : { ok: true, contractHash: commonHash, warnings, artifacts, ...(opts.out ? { files } : {}) };
      out(`${JSON.stringify(payload, null, 2)}\n`);
      return 0;
    }
    out(`✔ 编译通过：${ir.manifest.id}（${ir.manifest.name}）→ ${artifacts.map((a) => a.dialect.id).join(", ")}\n`);
    out(`  contractHash ${commonHash}\n`);
    out(`  产物 ${artifacts.map((a) => `${a.dialect.id}:${a.tokenEstimate}t`).join(" · ")}\n`);
    if (opts.out) out(`  已写出 ${files.length} 个文件到 ${path.resolve(opts.out)}\n`);
    for (const w of warnings) out(`  ⚠ ${fmt(w).trimStart()}\n`);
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
