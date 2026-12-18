// join 输出映射（P3 对齐）：node.outputMapping 的确定性求值器。
// 只读、纯函数、无 eval；不认识的表达式直接报 JOIN_MAPPING_INVALID（绝不静默产出 undefined）。
//
// 语法（node.outputMapping 的键 = 输出端口名，值 = 表达式）：
//   字面量（字符串 / 数字 / 布尔 / null）     → 常量
//   { "from": "<输入端口>" }                   → 取输入值（不存在则 undefined）
//   { "const": <任意 JSON 值> }                → 常量
//   { "coalesce": [<引用|表达式>...], "default"?: <值> } → 第一个非 undefined/null 的值；全空取 default
//   { "concat": [<引用|表达式>...], "unique"?: true }     → 扁平拼接数组/标量；unique 稳定去重（保留首次出现）
//   { "length": <引用|表达式> }                → 数组长度 / 字符串长度 / 对象键数；undefined/null → 0
// 在 concat / coalesce 数组里，字符串元素视为“输入端口名引用”；要写字面量请用 { "const": "..." }。
// from 的值必须是字符串端口名；length 的字符串值也视为端口引用。

export class MappingError extends Error {
  constructor(message, path = "") {
    super(message);
    this.name = "MappingError";
    this.code = "JOIN_MAPPING_INVALID";
    this.path = path;
  }
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function clone(v) {
  if (v === undefined) return undefined;
  try {
    return structuredClone(v);
  } catch {
    return v;
  }
}

/** 稳定序列化（对象键排序），用于去重键；不追求规范 JSON 的所有细节。 */
export function stableKey(v) {
  if (v === undefined) return "u";
  if (v === null) return "null";
  const t = typeof v;
  if (t === "string") return `s:${v}`;
  if (t === "number") return `n:${Object.is(v, -0) ? 0 : v}`;
  if (t === "boolean") return v ? "true" : "false";
  if (Array.isArray(v)) return `[${v.map(stableKey).join(",")}]`;
  if (t === "object") {
    const keys = Object.keys(v).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableKey(v[k])}`).join(",")}}`;
  }
  return `${t}:${String(v)}`;
}

function dedupe(arr) {
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const key = stableKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/**
 * 求值一条映射表达式。
 * @param {any} expr
 * @param {object} inputs 节点输入（按端口名）
 * @param {string} path 报错路径
 */
export function evaluateExpression(expr, inputs, path = "$") {
  if (expr === null || typeof expr !== "object") return clone(expr);
  if (Array.isArray(expr)) return clone(expr);
  if (Object.hasOwn(expr, "from")) {
    if (typeof expr.from !== "string" || expr.from.length === 0) throw new MappingError(`from 必须是输入端口名字符串（${path}）`, path);
    return clone(inputs[expr.from]);
  }
  if (Object.hasOwn(expr, "const")) return clone(expr.const);
  if (Object.hasOwn(expr, "coalesce")) {
    if (!Array.isArray(expr.coalesce) || expr.coalesce.length === 0) throw new MappingError(`coalesce 必须是非空数组（${path}）`, path);
    for (let i = 0; i < expr.coalesce.length; i += 1) {
      const ref = expr.coalesce[i];
      const val = typeof ref === "string" ? clone(inputs[ref]) : evaluateExpression(ref, inputs, `${path}.coalesce[${i}]`);
      if (val !== undefined && val !== null) return val;
    }
    if (Object.hasOwn(expr, "default")) return clone(expr.default);
    return undefined;
  }
  if (Object.hasOwn(expr, "concat")) {
    if (!Array.isArray(expr.concat) || expr.concat.length === 0) throw new MappingError(`concat 必须是非空数组（${path}）`, path);
    const out = [];
    for (let i = 0; i < expr.concat.length; i += 1) {
      const ref = expr.concat[i];
      const val = typeof ref === "string" ? inputs[ref] : evaluateExpression(ref, inputs, `${path}.concat[${i}]`);
      if (val === undefined || val === null) continue;
      if (Array.isArray(val)) out.push(...clone(val));
      else out.push(clone(val));
    }
    return expr.unique === true ? dedupe(out) : out;
  }
  if (Object.hasOwn(expr, "length")) {
    const target = expr.length;
    const val = typeof target === "string" ? inputs[target] : evaluateExpression(target, inputs, `${path}.length`);
    if (val === undefined || val === null) return 0;
    if (Array.isArray(val) || typeof val === "string") return val.length;
    if (isPlainObject(val)) return Object.keys(val).length;
    return 0;
  }
  throw new MappingError(`未知的输出映射表达式（${path}）：支持 from / const / coalesce / concat / length 或字面量`, path);
}

/**
 * 求值整个 node.outputMapping。按映射键声明顺序求值（端口之间不互相引用，因此与键序无关）。
 * @returns {object} 输出端口 → 值
 */
export function evaluateOutputMapping(mapping, inputs) {
  if (!isPlainObject(mapping)) throw new MappingError("outputMapping 必须是对象", "$");
  const out = {};
  const safeInputs = isPlainObject(inputs) ? inputs : {};
  for (const [port, expr] of Object.entries(mapping)) {
    if (port.length === 0) throw new MappingError("outputMapping 的输出端口名不能为空", "$");
    out[port] = evaluateExpression(expr, safeInputs, port);
  }
  return out;
}
