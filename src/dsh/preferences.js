// dsh-spinner 设置页的偏好（P4）：纯校验 / 读写，无 DSH 依赖，便于单测。
// 只存 UI 偏好，不存密钥、不存工作区路径、不写用户项目文件。
// 持久化位置：<DSH_HOME 或 ~/.dsh>/storages/dsh-spinner/preferences.json（原子写替换）。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BUILTIN_DIALECT_IDS } from "../../packages/forge-authoring/dialects/index.js";

export const STARTER_TEMPLATE_IDS = Object.freeze(["feature-slice", "repair-review-merge", "research-brief"]);
export const UI_TABS = Object.freeze(["overview", "workbench", "preferences", "dialects", "templates", "org"]);
export const PROJECTION_FORMATS = Object.freeze(["form", "dag", "mermaid"]);

export const DEFAULT_PREFERENCES = Object.freeze({
  defaultTab: "overview",
  defaultTemplate: "feature-slice",
  defaultDialect: "deepseek",
  defaultProjection: "form",
  strictByDefault: false,
  showDiagnostics: false
});

const ENUMS = Object.freeze({
  defaultTab: UI_TABS,
  defaultTemplate: STARTER_TEMPLATE_IDS,
  defaultDialect: BUILTIN_DIALECT_IDS,
  defaultProjection: PROJECTION_FORMATS
});
const BOOLEANS = Object.freeze(["strictByDefault", "showDiagnostics"]);
export const PREFERENCE_KEYS = Object.freeze(Object.keys(DEFAULT_PREFERENCES));

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export function defaultPreferences() {
  return { ...DEFAULT_PREFERENCES };
}

/** 校验一个偏好补丁（只允许已知键 + 合法值）。失败返回 {ok:false, errors:[{code,path,message}]}；成功返回清洗后的 patch。 */
export function validatePreferencesPatch(patch) {
  const errors = [];
  const fail = (path, message) => errors.push({ code: "SPINNER_E_PREF_INVALID", path, message });
  if (!isPlainObject(patch)) {
    return { ok: false, errors: [{ code: "SPINNER_E_PREF_INVALID", path: "patch", message: "偏好补丁必须是 JSON 对象" }] };
  }
  const value = {};
  for (const key of Object.keys(patch)) {
    if (!PREFERENCE_KEYS.includes(key)) {
      fail(key, `未知的偏好键：${key}（可用：${PREFERENCE_KEYS.join(" / ")}）`);
      continue;
    }
    const v = patch[key];
    if (ENUMS[key]) {
      if (typeof v !== "string" || !ENUMS[key].includes(v)) fail(key, `${key} 只能是：${ENUMS[key].join(" / ")}`);
      else value[key] = v;
    } else if (BOOLEANS.includes(key)) {
      if (typeof v !== "boolean") fail(key, `${key} 必须是 true 或 false`);
      else value[key] = v;
    }
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}

/** 宽松归一：未知 / 非法字段丢弃回退默认，用于读取历史文件。 */
export function normalizePreferences(raw) {
  const out = defaultPreferences();
  if (!isPlainObject(raw)) return out;
  for (const key of PREFERENCE_KEYS) {
    if (raw[key] === undefined) continue;
    const one = validatePreferencesPatch({ [key]: raw[key] });
    if (one.ok) out[key] = one.value[key];
  }
  return out;
}

/** 偏好文件路径：<DSH_HOME 或 ~/.dsh>/storages/dsh-spinner/preferences.json */
export function preferencesFile(env = process.env) {
  const home = typeof env?.DSH_HOME === "string" && env.DSH_HOME.trim() ? env.DSH_HOME.trim() : path.join(os.homedir(), ".dsh");
  return path.join(home, "storages", "dsh-spinner", "preferences.json");
}

/** 读取偏好：文件不存在 → 默认值；损坏 → 默认值 + error（不抛异常）。 */
export function readPreferences(file) {
  if (typeof file !== "string" || !file) return { preferences: defaultPreferences(), exists: false, error: null };
  let text;
  try {
    if (!fs.existsSync(file)) return { preferences: defaultPreferences(), exists: false, error: null };
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    return { preferences: defaultPreferences(), exists: false, error: `读取偏好失败：${e?.message ?? e}` };
  }
  try {
    return { preferences: normalizePreferences(JSON.parse(text.replace(/^\uFEFF/, ""))), exists: true, error: null };
  } catch (e) {
    return { preferences: defaultPreferences(), exists: true, error: `偏好文件已损坏，已回退默认值：${e?.message ?? e}` };
  }
}

/** 原子写：同目录临时文件 → rename 覆盖。校验先于 IO；返回写入的规范化偏好。 */
export function writePreferences(file, preferences) {
  if (typeof file !== "string" || !file) throw new Error("writePreferences: 缺少目标文件路径");
  const check = validatePreferencesPatch(preferences);
  if (!check.ok) {
    const err = new Error(check.errors.map((e) => e.message).join("；"));
    err.code = "SPINNER_E_PREF_INVALID";
    err.errors = check.errors;
    throw err;
  }
  const normalized = normalizePreferences(preferences);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
  try {
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
  return normalized;
}
