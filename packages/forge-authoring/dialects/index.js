// 方言注册表：数据驱动（dialects/*.json），八个内置方言 deepseek / claude / gpt / gemini / kimi / qwen / grok / generic。
// 校验只做结构（FORGE_E_DIALECT_INVALID）；未知方言在编译时由 compiler 报 FORGE_E_COMPILE_DIALECT_UNKNOWN。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isPlainObject } from "../../core-contracts/schema-lite.js";

export const DIALECT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const BUILTIN_DIALECT_IDS = Object.freeze(["deepseek", "claude", "gpt", "gemini", "kimi", "qwen", "grok", "generic"]);

const BLOCK_KEYS = ["contractOpen", "contractClose", "nodeOpen", "nodeClose", "promptOpen", "promptClose"];
const INTENT_TITLE_KEYS = ["goal", "context", "constraints", "acceptance", "prohibitions"];

function nonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0;
}

function isStringArray(v) {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

/** 结构校验一份方言描述；返回 { ok, errors }。errors 的 code 均为 FORGE_E_DIALECT_INVALID。 */
export function validateDialectDescriptor(desc, source = "dialect") {
  const errors = [];
  const err = (p, message) => errors.push({ code: "FORGE_E_DIALECT_INVALID", level: "error", path: p, message });
  if (!isPlainObject(desc)) {
    err(source, "方言描述必须是 JSON 对象");
    return { ok: false, errors };
  }
  if (desc.schemaVersion !== 1) err(`${source}.schemaVersion`, "schemaVersion 必须是 1");
  for (const key of ["id", "label", "targetModelFamily", "description", "contractTitle", "taskTitle", "outputContractTitle"]) {
    if (!nonEmptyString(desc[key])) err(`${source}.${key}`, `${key} 必须是非空字符串`);
  }
  if (nonEmptyString(desc.id) && !/^[a-z][a-z0-9_-]*$/.test(desc.id)) err(`${source}.id`, "id 只能是小写字母开头的机器名");
  if (!isPlainObject(desc.style)) {
    err(`${source}.style`, "style 必须是对象");
  } else {
    for (const key of ["tone", "languagePolicy", "reasoningPolicy", "outputFormat"]) {
      if (!nonEmptyString(desc.style[key])) err(`${source}.style.${key}`, `style.${key} 必须是非空字符串`);
    }
    if (!Array.isArray(desc.style.roles) || desc.style.roles.length === 0 || !desc.style.roles.every((r) => typeof r === "string")) {
      err(`${source}.style.roles`, "style.roles 必须是非空字符串数组");
    }
  }
  if (!isPlainObject(desc.blocks)) {
    err(`${source}.blocks`, "blocks 必须是对象");
  } else {
    for (const key of BLOCK_KEYS) {
      if (!isStringArray(desc.blocks[key])) err(`${source}.blocks.${key}`, `blocks.${key} 必须是字符串数组`);
    }
    if (Array.isArray(desc.blocks.contractOpen) && desc.blocks.contractOpen.length === 0) err(`${source}.blocks.contractOpen`, "contractOpen 不能为空数组");
    if (Array.isArray(desc.blocks.contractClose) && desc.blocks.contractClose.length === 0) err(`${source}.blocks.contractClose`, "contractClose 不能为空数组");
    if (isStringArray(desc.blocks.contractOpen) && isStringArray(desc.blocks.contractClose)) {
      const open = desc.blocks.contractOpen.join("").trim();
      const close = desc.blocks.contractClose.join("").trim();
      if (open.length < 3 || close.length < 3) err(`${source}.blocks`, "契约块的起止标记至少 3 个字符");
      if (open === close) err(`${source}.blocks`, "契约块的起点与终点标记不能相同");
      if (open.length > 0 && close.length > 0 && close.includes(open)) err(`${source}.blocks.contractClose`, "终点标记不能包含起点标记");
    }
  }
  if (!isPlainObject(desc.intentTitles)) {
    err(`${source}.intentTitles`, "intentTitles 必须是对象");
  } else {
    for (const key of INTENT_TITLE_KEYS) {
      if (!nonEmptyString(desc.intentTitles[key])) err(`${source}.intentTitles.${key}`, `intentTitles.${key} 必须是非空字符串`);
    }
  }
  for (const key of ["rules", "outputContract"]) {
    if (!Array.isArray(desc[key]) || desc[key].length === 0 || !desc[key].every(nonEmptyString)) {
      err(`${source}.${key}`, `${key} 必须是非空字符串数组`);
    }
  }
  return { ok: errors.length === 0, errors };
}

function readDialectFile(file) {
  const text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  return JSON.parse(text);
}

/** 加载单个方言。返回 { ok, dialect?, errors }；文件不存在 / JSON 损坏都归为 FORGE_E_DIALECT_INVALID。 */
export function loadDialect(id, dir = DIALECT_DIR) {
  if (typeof id !== "string" || !/^[a-z][a-z0-9_-]*$/.test(id)) {
    return { ok: false, errors: [{ code: "FORGE_E_DIALECT_INVALID", level: "error", path: String(id), message: "方言 id 不合法" }] };
  }
  const file = path.join(dir, `${id}.json`);
  if (!existsSync(file)) {
    return { ok: false, errors: [{ code: "FORGE_E_DIALECT_INVALID", level: "error", path: `dialects/${id}.json`, message: `未找到方言描述文件 ${id}.json` }] };
  }
  let desc;
  try {
    desc = readDialectFile(file);
  } catch (e) {
    return { ok: false, errors: [{ code: "FORGE_E_DIALECT_INVALID", level: "error", path: `dialects/${id}.json`, message: `方言描述不是合法 JSON：${e.message}` }] };
  }
  const check = validateDialectDescriptor(desc, `dialects/${id}.json`);
  if (check.ok && desc.id !== id) {
    check.ok = false;
    check.errors.push({ code: "FORGE_E_DIALECT_INVALID", level: "error", path: `dialects/${id}.json.id`, message: `文件 id ${desc.id} 与注册表 id ${id} 不一致` });
  }
  return check.ok ? { ok: true, dialect: desc, errors: [] } : { ok: false, errors: check.errors };
}

/** 加载目录内全部方言；返回 { ok, dialects: {id: desc}, errors }。 */
export function loadDialects(dir = DIALECT_DIR) {
  const dialects = {};
  const errors = [];
  if (!existsSync(dir)) {
    return { ok: false, dialects, errors: [{ code: "FORGE_E_DIALECT_INVALID", level: "error", path: dir, message: "方言目录不存在" }] };
  }
  const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  for (const f of files) {
    const id = f.slice(0, -".json".length);
    if (!/^[a-z][a-z0-9_-]*$/.test(id)) {
      errors.push({ code: "FORGE_E_DIALECT_INVALID", level: "error", path: `dialects/${f}`, message: "方言文件名不是合法 id" });
      continue;
    }
    if (Object.hasOwn(dialects, id)) {
      errors.push({ code: "FORGE_E_DIALECT_INVALID", level: "error", path: `dialects/${f}`, message: `方言 id 重复：${id}` });
      continue;
    }
    const res = loadDialect(id, dir);
    if (res.ok) dialects[id] = res.dialect;
    else errors.push(...res.errors);
  }
  return { ok: errors.length === 0, dialects, errors };
}
