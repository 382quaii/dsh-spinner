// auto-wire（P2）：把 IR 变成 wiringPlan。纯函数、不写原 IR。
// 会：按 kind/impl 推荐适配器；为缺失 impl 的节点填推荐值（返回新 IR，并记 audit）；按端口名做候选匹配并列出冲突。
// 不会：猜业务语义；自动改写 inputMapping / 选边；在有未接线节点时偷偷启动。

import { isPlainObject } from "../core-contracts/schema-lite.js";
import { recommendedAdapterKind, isSystemNode } from "./adapters.js";
import { sortedNodes } from "./scheduler.js";

const COLLECTION_KINDS = new Set(["join", "loop", "branch", "human_gate", "atom"]);

function schemaProps(schema, dir) {
  const p = schema?.[dir]?.properties;
  return isPlainObject(p) ? p : {};
}

function adapterAvailable(kind, availableKinds) {
  if (kind === "runtime") return true;
  return availableKinds.has(kind);
}

/**
 * @param {object} ir
 * @param {{ adapters?: string[]|Set<string>|object[] }} options
 *   adapters: 可用适配器名字（或适配器对象数组取 .name / canHandle 的推断由调用方提供名字）。
 *   省略时只有内置的 human_gate 可用；用于静态检查「按名称是否接好」。
 */
export function planWiring(ir, options = {}) {
  const supplied = options.adapters;
  // 运行时总是内置 human_gate 适配器（见 runtime.js 的 resolveRunOptions）
  const availableKinds = new Set(["human_gate"]);
  const objectAdapters = [];
  if (supplied === undefined || supplied === null) {
    // 只有内置的 human_gate 可用
  } else if (supplied instanceof Set) {
    for (const k of supplied) availableKinds.add(k);
  }
  else if (Array.isArray(supplied)) {
    for (const a of supplied) {
      if (typeof a === "string") availableKinds.add(a);
      else if (a && typeof a === "object") {
        if (typeof a.canHandle === "function" && typeof a.execute === "function") objectAdapters.push(a);
        if (typeof a.name === "string") availableKinds.add(a.name);
        // 适配器对象没有 name 时按它声明的 canHandle 无法静态知道，调用方应传名字
      }
    }
  } else if (supplied instanceof Map) {
    for (const k of supplied.keys()) availableKinds.add(k);
  }

  const nodes = sortedNodes(ir);
  const wiring = [];
  const unwired = [];
  const conflicts = [];
  const candidates = [];
  const audit = [];
  // 输出端口名 → 生产它的节点列表（供候选匹配/冲突）
  const producers = new Map();
  for (const n of nodes) {
    for (const [port] of Object.entries(schemaProps(n.schema, "output"))) {
      if (!producers.has(port)) producers.set(port, []);
      producers.get(port).push(`${n.id}.${port}`);
    }
  }
  // 已有入边的目标端口集合
  const wiredPorts = new Set();
  for (const e of ir.edges ?? []) {
    if (e?.to?.node && e?.to?.port) wiredPorts.add(`${e.to.node}.${e.to.port}`);
  }

  for (const node of nodes) {
    const kind = recommendedAdapterKind(node);
    const isSys = isSystemNode(node);
    const missingImpl = node.kind === "atom" && (node.impl === undefined || node.impl === null || node.impl === "");
    let adapter;
    let wired = true;
    let reason = undefined;
    if (isSys) {
      adapter = "runtime";
    } else if (kind === null) {
      wired = false;
      adapter = null;
      reason = `节点 kind=${node.kind ?? "?"} / impl=${node.impl ?? "（缺失）"} 没有可推荐的适配器`;
    } else {
      adapter = kind;
      const handledByObject = objectAdapters.some((a) => {
        try {
          return a.canHandle(node) === true;
        } catch {
          return false;
        }
      });
      if (!adapterAvailable(kind, availableKinds) && !handledByObject) {
        wired = false;
        reason = `没有可处理 ${node.id} 的适配器（需要 ${kind}）`;
      }
    }
    if (missingImpl) {
      // 只补推荐的最小值：atom 缺失 impl 时没有 kind 可推，不擅自编造业务 impl。
      // 但若节点标了 llm/tool/http kind，由调用方 autoWire 处理；这里 atom 缺 impl 标为未接线。
      if (!isSys) {
        wired = false;
        reason = reason ?? "atom 节点缺少 impl，无法确定适配器";
      }
    }
    wiring.push({ nodeId: node.id, label: node.label ?? node.id, kind: node.kind, impl: node.impl ?? null, adapter, wired, ...(reason ? { reason } : {}) });
    if (!wired) unwired.push({ nodeId: node.id, reason });

    // 缺失的输入端口：候选匹配（不自动选，不自动加边）
    for (const port of Object.keys(schemaProps(node.schema, "input"))) {
      if (wiredPorts.has(`${node.id}.${port}`)) continue;
      const cands = (producers.get(port) ?? []).filter((p) => !p.startsWith(`${node.id}.`));
      if (cands.length === 0) {
        candidates.push({ nodeId: node.id, port, status: "missing-source", candidates: [] });
        // 必需输入没有来源 → 该节点未接好（root 节点除外：输入由运行时传入？user_input 无入边但它是系统节点）
        if (!isSys && !unwired.some((u) => u.nodeId === node.id)) {
          // 仅当该节点没有任何入边时才视为孤立未接线；有别的入边但缺某个端口也提示（不阻断：可能是可选/控制填充）
          const hasAnyIncoming = (ir.edges ?? []).some((e) => e?.to?.node === node.id);
          if (!hasAnyIncoming) {
            unwired.push({ nodeId: node.id, reason: `输入端口 ${port} 没有来源` });
            const entry = wiring.find((w) => w.nodeId === node.id);
            if (entry) {
              entry.wired = false;
              entry.reason = entry.reason ?? `输入端口 ${port} 没有来源`;
            }
          }
        }
        continue;
      }
      if (cands.length === 1) {
        candidates.push({ nodeId: node.id, port, status: "single-candidate", candidates: cands, suggested: cands[0] });
      } else {
        const conflict = { nodeId: node.id, port, candidates: cands, reason: "多个同名输出端口，需人工选择" };
        conflicts.push(conflict);
        candidates.push({ nodeId: node.id, port, status: "conflict", candidates: cands });
      }
    }
  }

  const runtimeNodeIds = wiring.filter((w) => w.adapter === "runtime").map((w) => w.nodeId);
  const executableCount = wiring.filter((w) => w.wired && w.adapter !== "runtime").length;
  return {
    ir: ir.manifest?.id ?? null,
    nodes: wiring,
    unwired,
    conflicts,
    candidates,
    audit,
    runtimeNodes: runtimeNodeIds,
    summary: {
      nodeCount: nodes.length,
      executableCount,
      unwiredCount: unwired.length,
      conflictCount: conflicts.length,
      parallelism: Math.max(1, Math.min(Number(options.concurrency) || 4, executableCount || 1)),
      estimatedTokens: ir.contract?.budget?.tokens ?? null,
      estimatedCost: ir.contract?.budget?.cost ?? null
    },
    canRun: unwired.length === 0
  };
}

/**
 * autoWire：返回修补后的 IR 副本 + wiringPlan + audit（不修改入参）。
 * 目前唯一的自动修补：节点 kind 为 llm/tool/http 且 impl 缺失时，按 kind 填 impl（llm→subagent，tool→tool，http→http）；
 * 另若 node.kind==='atom' 且带 adapterKind 提示（'subagent'|'tool'|'http'|'human_gate'）可补 impl。
 * inputMapping / 边 / 业务语义永不自动改。
 */
export function autoWire(ir, options = {}) {
  const cloned = structuredClone(ir);
  const audit = [];
  for (const node of cloned.nodes ?? []) {
    if (node.kind === "llm" && !node.impl) {
      node.impl = "subagent";
      audit.push({ action: "fill-impl", nodeId: node.id, before: null, after: "subagent", source: "auto-wire", reason: "kind=llm 推荐 subagent" });
    } else if (node.kind === "tool" && !node.impl) {
      node.impl = "tool";
      audit.push({ action: "fill-impl", nodeId: node.id, before: null, after: "tool", source: "auto-wire", reason: "kind=tool 推荐 tool" });
    } else if (node.kind === "http" && !node.impl) {
      node.impl = "http";
      audit.push({ action: "fill-impl", nodeId: node.id, before: null, after: "http", source: "auto-wire", reason: "kind=http 推荐 http" });
    } else if (node.kind === "atom" && !node.impl && typeof node.adapterKind === "string" && ["subagent", "tool", "http", "human_gate"].includes(node.adapterKind)) {
      node.impl = node.adapterKind === "human_gate" ? "human_gate" : node.adapterKind;
      audit.push({ action: "fill-impl", nodeId: node.id, before: null, after: node.impl, source: "auto-wire", reason: `adapterKind=${node.adapterKind}` });
    }
  }
  const plan = planWiring(cloned, options);
  plan.audit = audit;
  return { ir: cloned, wiringPlan: plan, audit };
}
