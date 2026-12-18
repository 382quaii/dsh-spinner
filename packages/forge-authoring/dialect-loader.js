// 自定义方言加载器（P3b）：扫描 <DSH_HOME>/forge/dialects/*.json（默认 ~/.dsh/forge/dialects），
// 通过两项检查才载入：
//   ① 字段完整（validateDialectDescriptor：结构 / 分隔标记 / 禁止标记等）
//   ② 契约一致性：用内置方言的同一探针 IR 编译，contractHash 与 contractSnapshot 必须与内置基准完全一致
// 失败的自定义方言被拒绝加载，错误使用 FORGE_E_DIALECT_INVALID 并用 explainDialectErrors() 说明缺什么。

import { existsSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BUILTIN_DIALECT_IDS, DIALECT_DIR, loadDialect, loadDialects } from "./dialects/index.js";
import { compile } from "./compiler.js";
import { contractCore, contractHash } from "./contract.js";
import { deepEqual, isPlainObject } from "../core-contracts/schema-lite.js";

/** 默认自定义方言目录：<DSH_HOME 或 ~/.dsh>/forge/dialects。 */
export function defaultCustomDialectDir() {
  const home = typeof process !== "undefined" && process.env?.DSH_HOME && String(process.env.DSH_HOME).trim().length > 0 ? String(process.env.DSH_HOME) : path.join(os.homedir(), ".dsh");
  return path.join(home, "forge", "dialects");
}

const PROBE_IR = (() => {
  try {
    return JSON.parse(readFileSync(new URL("./probe-ir.json", import.meta.url), "utf8"));
  } catch {
    return null;
  }
})();

/** 把加载错误整理成中文可读列表（拒绝加载时告诉用户缺什么）。 */
export function explainDialectErrors(errors) {
  if (!Array.isArray(errors) || errors.length === 0) return "没有方言加载错误。";
  return ["自定义方言加载失败（已拒绝加载下列方言）：", ...errors.map((e) => `- [${e.code ?? "FORGE_E_DIALECT_INVALID"}] ${e.path || "(根)"}: ${e.message}${e.hint ? `（${e.hint}）` : ""}`)].join("\n");
}

function dialectInvalid(pathValue, message, hint) {
  return { code: "FORGE_E_DIALECT_INVALID", level: "error", path: pathValue, message, ...(hint ? { hint } : {}) };
}

/**
 * 契约一致性检查：custom 方言必须让探针 IR 编出与内置基准完全相同的 contractHash / contractSnapshot。
 * @returns {{ ok: boolean, errors: object[], contractHash?: string }}
 */
export function verifyDialectContract(dialect, options = {}) {
  const probeIr = options.probeIr ?? PROBE_IR;
  if (!isPlainObject(probeIr)) return { ok: false, errors: [dialectInvalid(`dialects/${dialect?.id ?? "?"}.json`, "契约一致性检查失败：缺少探针 IR（probe-ir.json）")] };
  const builtinId = options.builtinId ?? "deepseek";
  const builtin = loadDialect(builtinId);
  if (!builtin.ok) return { ok: false, errors: builtin.errors };
  const expectedHash = contractHash(probeIr);
  const expectedSnapshot = contractCore(probeIr);
  const res = compile(probeIr, dialect.id, { dialects: { [dialect.id]: dialect }, now: "2026-01-01T00:00:00.000Z" });
  if (!res.ok) {
    const first = res.errors[0];
    return {
      ok: false,
      errors: [
        dialectInvalid(`dialects/${dialect.id}.json`, `契约一致性检查失败：方言 ${dialect.id} 无法编译探针 IR（${first?.code ?? "COMPILE_FAILED"}）：${first?.message ?? "未知错误"}`, "自定义方言必须能渲染内置契约块并产出与内置方言一致的 contractHash")
      ]
    };
  }
  if (res.artifact.contractHash !== expectedHash || !deepEqual(res.artifact.contractSnapshot, expectedSnapshot)) {
    return { ok: false, errors: [dialectInvalid(`dialects/${dialect.id}.json`, `契约一致性检查失败：方言 ${dialect.id} 产出的 contractHash/contractSnapshot 与内置基准（${builtinId}）不一致`)] };
  }
  return { ok: true, errors: [], contractHash: expectedHash, tokenEstimate: res.artifact.tokenEstimate };
}

/**
 * 加载目录里的自定义方言（*.json）。目录不存在视为「没有自定义方言」而不是错误。
 * @param {{ dir?: string, probeIr?: object }} options
 * @returns {{ ok: boolean, dir: string, dialects: Record<string, object>, errors: object[], fileCount: number }}
 */
export function loadCustomDialects(options = {}) {
  const dir = options.dir ? String(options.dir) : defaultCustomDialectDir();
  const dialects = {};
  const errors = [];
  if (!existsSync(dir)) {
    return { ok: true, dir, dialects, errors, fileCount: 0 };
  }
  let files = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  } catch (e) {
    return { ok: false, dir, dialects, errors: [dialectInvalid(dir, `无法读取自定义方言目录：${e?.message ?? e}`)], fileCount: 0 };
  }
  for (const f of files) {
    const id = f.slice(0, -".json".length);
    const rel = path.join(dir, f);
    if (!/^[a-z][a-z0-9_-]*$/.test(id)) {
      errors.push(dialectInvalid(rel, `文件名 ${f} 不是合法的方言 id（小写字母开头，只允许 a-z 0-9 _ -）`, "把文件重命名为 <id>.json，id 必须与文件内 id 字段一致"));
      continue;
    }
    if (BUILTIN_DIALECT_IDS.includes(id)) {
      errors.push(dialectInvalid(rel, `自定义方言 id "${id}" 与内置方言冲突，已拒绝加载`, "换一个不与内置 8 方言重名的 id"));
      continue;
    }
    const res = loadDialect(id, dir);
    if (!res.ok) {
      for (const e of res.errors) errors.push({ ...e, path: e.path?.startsWith("dialects/") ? path.join(dir, e.path) : e.path });
      continue;
    }
    const check = verifyDialectContract(res.dialect, { probeIr: options.probeIr });
    if (!check.ok) {
      errors.push(...check.errors);
      continue;
    }
    dialects[id] = res.dialect;
  }
  return { ok: errors.length === 0, dir, dialects, errors, fileCount: files.length };
}

/**
 * 加载内置 8 方言 + 自定义方言，合并成一个方言表供 compile(ir, id, { dialects }) / compileAll(ir, { dialects }) 使用。
 */
export function loadAllDialects(options = {}) {
  const builtinDir = options.builtinDir ?? DIALECT_DIR;
  const builtin = loadDialects(builtinDir);
  const custom = loadCustomDialects(options);
  const dialects = { ...builtin.dialects };
  for (const [id, desc] of Object.entries(custom.dialects)) dialects[id] = desc;
  return {
    ok: builtin.ok && custom.ok,
    dialects,
    builtin: builtin.dialects,
    custom: custom.dialects,
    builtinIds: [...BUILTIN_DIALECT_IDS],
    customIds: Object.keys(custom.dialects),
    errors: [...builtin.errors, ...custom.errors],
    customDir: custom.dir
  };
}
