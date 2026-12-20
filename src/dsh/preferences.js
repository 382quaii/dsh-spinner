// dsh-spinner 设置页的偏好（P4）：纯校验 / 读写，无 DSH 依赖，便于单测。
// 只存 UI 偏好，不存密钥、不存工作区路径、不写用户项目文件。
// 持久化位置：<DSH_HOME 或 ~/.dsh>/storages/dsh-spinner/preferences.json（原子写替换）。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BUILTIN_DIALECT_IDS } from "../../packages/forge-authoring/dialects/index.js";

export const STARTER_TEMPLATE_IDS = Object.freeze(["feature-slice", "repair-review-merge", "research-brief", "bug-fix", "code-review", "docs-refresh", "api-design", "release-notes"]);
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

// ---------------------------------------------------------------------------
// P5：画布布局（只存节点的屏幕坐标，是视图状态，不是 IR 内容；不参与契约哈希）。
// 文件：<DSH_HOME 或 ~/.dsh>/storages/dsh-spinner/canvas-layouts.json
// ---------------------------------------------------------------------------

export function canvasLayoutsFile(env = process.env) {
  return path.join(path.dirname(preferencesFile(env)), "canvas-layouts.json");
}

/** 清理并限制坐标：只留有限数字，限制在 ±1e6 内，防止超大 SVG 坐标。 */
export function sanitizeLayoutPositions(positions) {
  const out = {};
  if (!isPlainObject(positions)) return out;
  let count = 0;
  for (const [id, pos] of Object.entries(positions)) {
    if (count >= 500) break;
    if (typeof id !== "string" || !id || id.length > 200 || !isPlainObject(pos)) continue;
    const x = typeof pos.x === "number" && Number.isFinite(pos.x) ? Math.max(-1e6, Math.min(1e6, pos.x)) : null;
    const y = typeof pos.y === "number" && Number.isFinite(pos.y) ? Math.max(-1e6, Math.min(1e6, pos.y)) : null;
    if (x === null || y === null) continue;
    out[id] = { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
    count += 1;
  }
  return out;
}

/** 读取画布布局：{layouts:{templateId:{nodeId:{x,y}}}, exists, error}；损坏回退空对象。 */
export function readCanvasLayouts(file) {
  if (typeof file !== "string" || !file) return { layouts: {}, exists: false, error: null };
  let text;
  try {
    if (!fs.existsSync(file)) return { layouts: {}, exists: false, error: null };
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    return { layouts: {}, exists: false, error: `读取画布布局失败：${e?.message ?? e}` };
  }
  try {
    const raw = JSON.parse(text.replace(/^\uFEFF/, ""));
    const layouts = {};
    if (isPlainObject(raw?.layouts)) {
      for (const [templateId, positions] of Object.entries(raw.layouts)) {
        if (typeof templateId !== "string" || !/^[A-Za-z0-9._-]{1,100}$/.test(templateId)) continue;
        const clean = sanitizeLayoutPositions(positions);
        if (Object.keys(clean).length > 0) layouts[templateId] = clean;
      }
    }
    return { layouts, exists: true, error: null };
  } catch (e) {
    return { layouts: {}, exists: true, error: `画布布局文件已损坏，已忽略：${e?.message ?? e}` };
  }
}

/** 原子写布局文件：{version:1, layouts:{...}}。返回写入的 layouts。 */
export function writeCanvasLayouts(file, layouts) {
  if (typeof file !== "string" || !file) throw new Error("writeCanvasLayouts: 缺少目标文件路径");
  const clean = {};
  if (isPlainObject(layouts)) {
    for (const [templateId, positions] of Object.entries(layouts)) {
      if (typeof templateId !== "string" || !/^[A-Za-z0-9._-]{1,100}$/.test(templateId)) continue;
      const p = sanitizeLayoutPositions(positions);
      if (Object.keys(p).length > 0) clean[templateId] = p;
    }
  }
  const payload = { version: 1, layouts: clean };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  try {
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
  return clean;
}

// ---------------------------------------------------------------------------
// P5c：连线草稿（只保存用户编辑过的模板 IR 草稿，绝不覆盖 templates/*.json；可随时恢复模板）。
// 文件：<DSH_HOME 或 ~/.dsh>/storages/dsh-spinner/canvas-drafts.json
// ---------------------------------------------------------------------------

export function canvasDraftsFile(env = process.env) {
  return path.join(path.dirname(preferencesFile(env)), "canvas-drafts.json");
}

/** 读取连线草稿：{drafts:{templateId:{ir,updatedAt}}, exists, error}；损坏回退空。 */
export function readCanvasDrafts(file) {
  if (typeof file !== "string" || !file) return { drafts: {}, exists: false, error: null };
  let text;
  try {
    if (!fs.existsSync(file)) return { drafts: {}, exists: false, error: null };
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    return { drafts: {}, exists: false, error: `读取连线草稿失败：${e?.message ?? e}` };
  }
  try {
    const raw = JSON.parse(text.replace(/^\uFEFF/, ""));
    const drafts = {};
    if (isPlainObject(raw?.drafts)) {
      for (const [templateId, d] of Object.entries(raw.drafts)) {
        if (typeof templateId !== "string" || !/^[A-Za-z0-9._-]{1,100}$/.test(templateId)) continue;
        if (!isPlainObject(d) || !isPlainObject(d.ir) || !Array.isArray(d.ir.nodes) || !Array.isArray(d.ir.edges)) continue;
        drafts[templateId] = {
          ir: d.ir,
          updatedAt: typeof d.updatedAt === "string" ? d.updatedAt : null
        };
      }
    }
    return { drafts, exists: true, error: null };
  } catch (e) {
    return { drafts: {}, exists: true, error: `连线草稿文件已损坏，已忽略：${e?.message ?? e}` };
  }
}

/** 原子写连线草稿：{version:1, drafts:{templateId:{ir,updatedAt}}}。 */
export function writeCanvasDrafts(file, drafts) {
  if (typeof file !== "string" || !file) throw new Error("writeCanvasDrafts: 缺少目标文件路径");
  const clean = {};
  if (isPlainObject(drafts)) {
    for (const [templateId, d] of Object.entries(drafts)) {
      if (typeof templateId !== "string" || !/^[A-Za-z0-9._-]{1,100}$/.test(templateId)) continue;
      if (!isPlainObject(d) || !isPlainObject(d.ir) || !Array.isArray(d.ir.nodes) || !Array.isArray(d.ir.edges)) continue;
      clean[templateId] = { ir: d.ir, updatedAt: typeof d.updatedAt === "string" ? d.updatedAt : new Date().toISOString() };
    }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, drafts: clean }, null, 2)}\n`, "utf8");
  try {
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
  return clean;
}

// ---------------------------------------------------------------------------
// P5c-2：手动转折点（用户在连线上添加的白色圆点；按模板 + edgeId 持久化，纯视图元数据，不进 IR）。
// 文件：<DSH_HOME 或 ~/.dsh>/storages/dsh-spinner/canvas-bends.json
// ---------------------------------------------------------------------------

export function canvasBendsFile(env = process.env) {
  return path.join(path.dirname(preferencesFile(env)), "canvas-bends.json");
}

/** 清理手动转折点：{edgeId:[{x,y}...]}；每条边最多 16 个点，坐标 ±1e6、保留 2 位小数。 */
export function sanitizeWireBends(bends) {
  const out = {};
  if (!isPlainObject(bends)) return out;
  let edges = 0;
  for (const [edgeId, list] of Object.entries(bends)) {
    if (edges >= 500) break;
    if (typeof edgeId !== "string" || !edgeId || edgeId.length > 200 || !Array.isArray(list)) continue;
    const pts = [];
    for (const p of list) {
      if (pts.length >= 16) break;
      if (!isPlainObject(p)) continue;
      const x = typeof p.x === "number" && Number.isFinite(p.x) ? Math.max(-1e6, Math.min(1e6, p.x)) : null;
      const y = typeof p.y === "number" && Number.isFinite(p.y) ? Math.max(-1e6, Math.min(1e6, p.y)) : null;
      if (x === null || y === null) continue;
      pts.push({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 });
    }
    if (pts.length > 0) { out[edgeId] = pts; edges += 1; }
  }
  return out;
}

/** 读取手动转折点：{bends:{templateId:{edgeId:[{x,y}]}}, exists, error}；损坏回退空对象。 */
export function readCanvasBends(file) {
  if (typeof file !== "string" || !file) return { bends: {}, exists: false, error: null };
  let text;
  try {
    if (!fs.existsSync(file)) return { bends: {}, exists: false, error: null };
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    return { bends: {}, exists: false, error: `读取连线转折点失败：${e?.message ?? e}` };
  }
  try {
    const raw = JSON.parse(text.replace(/^\uFEFF/, ""));
    const bends = {};
    if (isPlainObject(raw?.bends)) {
      for (const [templateId, map] of Object.entries(raw.bends)) {
        if (typeof templateId !== "string" || !/^[A-Za-z0-9._-]{1,100}$/.test(templateId)) continue;
        const clean = sanitizeWireBends(map);
        if (Object.keys(clean).length > 0) bends[templateId] = clean;
      }
    }
    return { bends, exists: true, error: null };
  } catch (e) {
    return { bends: {}, exists: true, error: `连线转折点文件已损坏，已忽略：${e?.message ?? e}` };
  }
}

/** 原子写手动转折点：{version:1, bends:{templateId:{edgeId:[{x,y}]}}}。 */
export function writeCanvasBends(file, bends) {
  if (typeof file !== "string" || !file) throw new Error("writeCanvasBends: 缺少目标文件路径");
  const clean = {};
  if (isPlainObject(bends)) {
    for (const [templateId, map] of Object.entries(bends)) {
      if (typeof templateId !== "string" || !/^[A-Za-z0-9._-]{1,100}$/.test(templateId)) continue;
      const b = sanitizeWireBends(map);
      if (Object.keys(b).length > 0) clean[templateId] = b;
    }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, bends: clean }, null, 2)}\n`, "utf8");
  try {
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
  return clean;
}
