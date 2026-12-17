// 极简 JSON Schema 子集校验器（零依赖）。
// 只实现 ir.schema.json 用到的关键字：type / properties / required / additionalProperties /
// items / enum / const / minimum / maximum / minLength / maxLength / pattern / minItems / maxItems /
// uniqueItems / anyOf / oneOf / allOf / if-then-else / $ref(#/$defs/...)。
// 不实现 format、远程 $ref、patternProperties 等 —— 遇到不认识的注解关键字直接忽略。

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function typeName(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
}

function matchesType(v, t) {
  switch (t) {
    case "null": return v === null;
    case "boolean": return typeof v === "boolean";
    case "string": return typeof v === "string";
    case "number": return typeof v === "number" && Number.isFinite(v);
    case "integer": return typeof v === "number" && Number.isInteger(v);
    case "array": return Array.isArray(v);
    case "object": return isPlainObject(v);
    default: return false;
  }
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]));
  }
  return false;
}

function childPath(base, key) {
  return base ? `${base}.${key}` : key;
}

function indexPath(base, i) {
  return `${base}[${i}]`;
}

function describeType(v) {
  return typeName(v);
}

/**
 * 校验 value 是否符合 schema。
 * @returns {{path: string, keyword: string, message: string}[]}
 */
export function checkSchema(rootSchema, value, { path = "" } = {}) {
  const results = [];
  const reported = new Set();

  function report(p, keyword, message) {
    const key = `${p}\u0000${keyword}\u0000${message}`;
    if (reported.has(key)) return;
    reported.add(key);
    results.push({ path: p, keyword, message });
  }

  function resolve(schema) {
    if (!isPlainObject(schema) || typeof schema.$ref !== "string") return schema;
    const ref = schema.$ref;
    const prefix = "#/$defs/";
    if (!ref.startsWith(prefix)) throw new Error(`schema-lite: 只支持本地 $defs 引用，收到 ${ref}`);
    const name = ref.slice(prefix.length);
    const target = rootSchema.$defs?.[name];
    if (!target) throw new Error(`schema-lite: 找不到 $ref 目标 ${ref}`);
    return target;
  }

  function isValid(schema, v, p) {
    const probe = [];
    walk(schema, v, p, probe);
    return probe.length === 0;
  }

  function walk(schema, v, p, sink) {
    const s = resolve(schema);
    if (s === true || s === undefined || s === null) return;
    if (s === false) {
      sink.push({ path: p, keyword: "false", message: "不允许任何值" });
      return;
    }

    if (s.type !== undefined) {
      const types = Array.isArray(s.type) ? s.type : [s.type];
      if (!types.some((t) => matchesType(v, t))) {
        sink.push({ path: p, keyword: "type", message: `类型应为 ${types.join(" | ")}，实际为 ${describeType(v)}` });
        return; // 类型不对时继续深入没有意义
      }
    }

    if (Object.hasOwn(s, "const") && !deepEqual(s.const, v)) {
      sink.push({ path: p, keyword: "const", message: `值必须等于 ${JSON.stringify(s.const)}` });
    }
    if (Array.isArray(s.enum) && !s.enum.some((e) => deepEqual(e, v))) {
      sink.push({ path: p, keyword: "enum", message: `值必须是 ${s.enum.map((e) => JSON.stringify(e)).join(" / ")} 之一` });
    }

    if (typeof v === "string") {
      if (typeof s.minLength === "number" && v.length < s.minLength) {
        sink.push({ path: p, keyword: "minLength", message: `长度至少为 ${s.minLength}` });
      }
      if (typeof s.maxLength === "number" && v.length > s.maxLength) {
        sink.push({ path: p, keyword: "maxLength", message: `长度最多为 ${s.maxLength}` });
      }
      if (typeof s.pattern === "string" && !new RegExp(s.pattern).test(v)) {
        sink.push({ path: p, keyword: "pattern", message: `必须匹配模式 ${s.pattern}` });
      }
    }

    if (typeof v === "number") {
      if (typeof s.minimum === "number" && v < s.minimum) {
        sink.push({ path: p, keyword: "minimum", message: `不能小于 ${s.minimum}` });
      }
      if (typeof s.maximum === "number" && v > s.maximum) {
        sink.push({ path: p, keyword: "maximum", message: `不能大于 ${s.maximum}` });
      }
    }

    if (Array.isArray(v)) {
      if (typeof s.minItems === "number" && v.length < s.minItems) {
        sink.push({ path: p, keyword: "minItems", message: `元素个数至少为 ${s.minItems}` });
      }
      if (typeof s.maxItems === "number" && v.length > s.maxItems) {
        sink.push({ path: p, keyword: "maxItems", message: `元素个数最多为 ${s.maxItems}` });
      }
      if (s.uniqueItems === true) {
        for (let i = 0; i < v.length; i++) {
          for (let j = 0; j < i; j++) {
            if (deepEqual(v[i], v[j])) {
              sink.push({ path: indexPath(p, i), keyword: "uniqueItems", message: "元素不能重复" });
            }
          }
        }
      }
      if (s.items !== undefined) {
        v.forEach((item, i) => walk(s.items, item, indexPath(p, i), sink));
        // items 为数组（元组校验）的情形本 schema 未使用，不做兼容
      }
    }

    if (isPlainObject(v)) {
      if (Array.isArray(s.required)) {
        for (const key of s.required) {
          if (!Object.hasOwn(v, key)) {
            sink.push({ path: childPath(p, key), keyword: "required", message: "缺少必填字段" });
          }
        }
      }
      const props = isPlainObject(s.properties) ? s.properties : {};
      for (const key of Object.keys(props)) {
        if (Object.hasOwn(v, key)) walk(props[key], v[key], childPath(p, key), sink);
      }
      if (s.additionalProperties !== undefined) {
        for (const key of Object.keys(v)) {
          if (Object.hasOwn(props, key)) continue;
          if (s.additionalProperties === false) {
            sink.push({ path: childPath(p, key), keyword: "additionalProperties", message: "不允许的额外字段" });
          } else if (isPlainObject(s.additionalProperties)) {
            walk(s.additionalProperties, v[key], childPath(p, key), sink);
          }
        }
      }
    }

    if (Array.isArray(s.allOf)) {
      for (const sub of s.allOf) walk(sub, v, p, sink);
    }
    if (Array.isArray(s.anyOf)) {
      const ok = s.anyOf.some((sub) => isValid(sub, v, p));
      if (!ok) sink.push({ path: p, keyword: "anyOf", message: "不满足 anyOf 中任何一个分支" });
    }
    if (Array.isArray(s.oneOf)) {
      const count = s.oneOf.reduce((n, sub) => n + (isValid(sub, v, p) ? 1 : 0), 0);
      if (count !== 1) sink.push({ path: p, keyword: "oneOf", message: `oneOf 要求恰好命中 1 个分支，实际命中 ${count} 个` });
    }
    if (s.if !== undefined) {
      if (isValid(s.if, v, p)) {
        if (s.then !== undefined) walk(s.then, v, p, sink);
      } else if (s.else !== undefined) {
        walk(s.else, v, p, sink);
      }
    }
  }

  walk(rootSchema, value, path, results);
  return results;
}

export { deepEqual, isPlainObject };
