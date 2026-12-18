// 契约核心、canonical JSON 与契约哈希（P1 · Q3）。
// 所有方言共享同一 IR：contractHash 只由 contractCore 决定，与方言 / intent / label / 渲染外壳无关。
// 纯函数：无 IO、无网络、无模型、无随机、不读时钟。

import { createHash } from "node:crypto";
import { deepEqual, isPlainObject } from "../core-contracts/schema-lite.js";

export const CONTRACT_HASH_ALGORITHM = "sha256";
export const CONTRACT_HASH_PREFIX = "sha256:";

/** 每个节点的“契约边界字段”：验收与安全审查在意的东西；不含 label / intent / 方言。 */
const BOUNDARY_FIELDS = Object.freeze([
  "id",
  "kind",
  "impl",
  "schema",
  "bounds",
  "isolation",
  "onError",
  "errorPort",
  "defaultOutput",
  "isOutput",
  "question",
  "requiredParams",
  "resumeSchema",
  "maxAsks",
  "join",
  "strategy",
  // P3：join 的输出映射属于契约边界（改映射 = 改 join 的可观测输出语义）
  "outputMapping",
  "cases",
  "elsePort",
  "fanout",
  "over",
  "as",
  "concurrency",
  "maxItems",
  "isolation",
  "contextScope",
  "memoryScope"
]);

/** 稳定序列化：对象键按 Unicode 码点升序、数组保持顺序、字符串 NFC、数字有限。拒绝无法稳定表达的值。 */
export function canonicalJson(value) {
  return JSON.stringify(normalizeForCanonical(value, "$"));
}

function normalizeForCanonical(value, path) {
  if (value === null) return null;
  const t = typeof value;
  if (t === "boolean" || t === "string") return t === "string" ? value.normalize("NFC") : value;
  if (t === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`canonicalJson: 非有限数字不允许（${path}）`);
    return Object.is(value, -0) ? 0 : value;
  }
  if (Array.isArray(value)) {
    return value.map((item, i) => normalizeForCanonical(item, `${path}[${i}]`));
  }
  if (typeof value === "object") {
    if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
      throw new TypeError(`canonicalJson: 只接受纯对象（${path}）`);
    }
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const v = value[key];
      if (v === undefined) continue; // 与 JSON.stringify 一致：undefined 字段不参与契约
      out[key.normalize("NFC")] = normalizeForCanonical(v, `${path}.${key}`);
    }
    return out;
  }
  throw new TypeError(`canonicalJson: 不支持的值类型 ${t}（${path}）`);
}

/**
 * 契约核心：contract 全量（去掉 contractTests 这一“可执行验证配置”）+ 每个节点的边界字段。
 * 节点按 id 升序。与 label、intent、方言无关。
 */
export function contractCore(ir) {
  if (!isPlainObject(ir)) throw new TypeError("contractCore: ir 必须是对象");
  const contract = isPlainObject(ir.contract) ? ir.contract : {};
  const { contractTests: _ignored, ...contractRest } = contract;
  const nodes = Array.isArray(ir.nodes) ? ir.nodes : [];
  const boundaries = nodes
    .filter(isPlainObject)
    .map((node) => {
      const entry = {};
      for (const field of BOUNDARY_FIELDS) {
        if (node[field] !== undefined) entry[field] = node[field];
      }
      return entry;
    })
    .sort((a, b) => String(a.id ?? "").localeCompare(String(b.id ?? ""), "en"));

  // contract 中如果混入了方言相关键，必须排除（约定：方言相关物不属于契约）。
  for (const forbidden of ["targetModel", "dialect", "dialects", "provider", "dialectHints", "tokenEstimator"]) {
    delete contractRest[forbidden];
  }
  return { contract: contractRest, boundaries };
}

/** 契约哈希："sha256:" + hex(sha256(canonicalJson(contractCore)))。 */
export function contractHash(ir) {
  const canon = canonicalJson(contractCore(ir));
  return `${CONTRACT_HASH_PREFIX}${createHash(CONTRACT_HASH_ALGORITHM).update(canon, "utf8").digest("hex")}`;
}

/** 对已编译产物复核：用产物里的契约快照重算哈希，并确认快照与产物声明一致。 */
export function verifyContractHash(artifact) {
  const errors = [];
  const snapshot = artifact?.contractSnapshot;
  if (!isPlainObject(snapshot)) {
    errors.push({ code: "FORGE_E_CONTRACT_HASH_MISMATCH", path: "contractSnapshot", message: "产物缺少契约快照 contractSnapshot" });
    return { ok: false, expected: null, actual: artifact?.contractHash ?? null, errors };
  }
  const actual = `${CONTRACT_HASH_PREFIX}${createHash(CONTRACT_HASH_ALGORITHM).update(canonicalJson(snapshot), "utf8").digest("hex")}`;
  if (typeof artifact.contractHash !== "string" || artifact.contractHash !== actual) {
    errors.push({
      code: "FORGE_E_CONTRACT_HASH_MISMATCH",
      path: "contractHash",
      message: `产物声明的契约哈希 ${String(artifact.contractHash)} 与按快照重算的 ${actual} 不一致`
    });
  }
  if (artifact.contractCore !== undefined && !deepEqual(artifact.contractCore, snapshot)) {
    errors.push({
      code: "FORGE_E_CONTRACT_HASH_MISMATCH",
      path: "contractCore",
      message: "产物携带的 contractCore 与 contractSnapshot 不一致"
    });
  }
  return { ok: errors.length === 0, expected: actual, actual: artifact.contractHash ?? null, errors };
}
