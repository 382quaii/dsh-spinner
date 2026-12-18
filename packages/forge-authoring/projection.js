// 投影（P1）：IR → 表单 JSON / 只读文本 DAG / Mermaid 文本。
// 全部为确定性纯函数：不读时钟、不联网、不写回 IR；用户可见文本只用 label 或契约里的 label。

import { createHash } from "node:crypto";
import { canonicalJson } from "./contract.js";
import { isPlainObject } from "../core-contracts/schema-lite.js";

/** IR 整体摘要（含 intent / label），仅用于展示“这是哪一版 IR”，不用于契约比对。 */
export function irDigest(ir) {
  return `sha256:${createHash("sha256").update(canonicalJson(ir), "utf8").digest("hex")}`;
}

function schemaPorts(schema, direction) {
  const s = schema?.[direction];
  const props = isPlainObject(s?.properties) ? s.properties : {};
  return Object.keys(props);
}

function describeSchemaPorts(schema, direction) {
  const props = isPlainObject(schema?.[direction]?.properties) ? schema[direction].properties : {};
  return Object.keys(props).map((name) => ({ name, type: props[name]?.type ?? "any" }));
}

/** 表单投影：给表单/只读视图用的纯 JSON 数据。 */
export function projectForm(ir) {
  if (!isPlainObject(ir) || !isPlainObject(ir.manifest) || !Array.isArray(ir.nodes)) {
    throw new TypeError("projectForm: 需要 IR 对象");
  }
  const labelOfNode = (id) => ir.nodes.find((n) => n.id === id)?.label ?? id;
  const contract = isPlainObject(ir.contract) ? ir.contract : {};
  const mapIo = (list) =>
    (Array.isArray(list) ? list : []).map((entry) => ({
      name: entry.name,
      label: entry.label ?? entry.name,
      type: entry.type,
      required: entry.required === true,
      ...(entry.description !== undefined ? { description: entry.description } : {}),
      schema: entry.schema
    }));
  return {
    readonly: true,
    irDigest: irDigest(ir),
    title: ir.manifest.name ?? ir.manifest.id,
    subtitle: ir.manifest.description ?? "",
    manifest: {
      id: ir.manifest.id,
      name: ir.manifest.name,
      version: ir.manifest.version,
      layer: ir.manifest.layer,
      ...(ir.manifest.description !== undefined ? { description: ir.manifest.description } : {}),
      ...(Array.isArray(ir.manifest.tags) ? { tags: [...ir.manifest.tags] } : {})
    },
    inputs: mapIo(contract.inputs),
    outputs: mapIo(contract.outputs),
    totalSteps: ir.nodes.length,
    nodes: ir.nodes.map((node) => ({
      id: node.id,
      internalName: node.id,
      label: node.label ?? node.id,
      kind: node.kind,
      ...(node.description !== undefined ? { description: node.description } : {}),
      ...(node.impl !== undefined ? { impl: node.impl } : {}),
      ...(node.isOutput === true ? { isOutput: true } : {}),
      ...(node.isolation !== undefined ? { isolation: node.isolation } : {}),
      hasIntent: node.intent !== undefined,
      ...(node.kind === "join" ? { joinStrategy: node.join?.strategy ?? node.strategy ?? "all" } : {}),
      ...(node.kind === "branch"
        ? {
            branches: (() => {
              const seen = new Set();
              const out = [];
              for (const c of Array.isArray(node.cases) ? node.cases : []) {
                if (seen.has(c.port)) continue;
                seen.add(c.port);
                out.push({ port: c.port, label: c.label ?? c.port });
              }
              if (node.elsePort && !seen.has(node.elsePort)) out.push({ port: node.elsePort, label: node.elsePort });
              return out;
            })()
          }
        : {}),
      inputs: describeSchemaPorts(node.schema, "input"),
      outputs: describeSchemaPorts(node.schema, "output")
    })),
    edges: (Array.isArray(ir.edges) ? ir.edges : []).map((edge) => ({
      id: edge.id ?? "",
      from: { node: edge.from.node, nodeLabel: labelOfNode(edge.from.node), port: edge.from.port },
      to: { node: edge.to.node, nodeLabel: labelOfNode(edge.to.node), port: edge.to.port },
      kind: edge.kind,
      dataType: edge.data?.type ?? "",
      ...(edge.label !== undefined ? { label: edge.label } : {})
    })),
    loops: (Array.isArray(ir.loops) ? ir.loops : []).map((loop) => ({
      id: loop.id,
      controller: loop.controller,
      controllerLabel: labelOfNode(loop.controller),
      ...(loop.maxIterations !== undefined ? { maxIterations: loop.maxIterations } : {}),
      hasTermination: loop.termination !== undefined
    })),
    contract: {
      acceptance: [...(contract.acceptance ?? [])],
      weaknesses: [...(contract.weaknesses ?? [])],
      forbid: [...(contract.forbid ?? [])],
      ...(contract.budget ? { budget: { ...contract.budget } } : {}),
      ...(contract.failure ? { failure: contract.failure } : {}),
      ...(contract.contractTests ? { contractTests: contract.contractTests } : {})
    }
  };
}

/** 按数据流层（忽略 back-edge）给节点分层；同一层内保持 IR 中的节点顺序。 */
function layerNodes(ir) {
  const order = new Map(ir.nodes.map((n, i) => [n.id, i]));
  const indeg = new Map(ir.nodes.map((n) => [n.id, 0]));
  const children = new Map(ir.nodes.map((n) => [n.id, []]));
  for (const e of ir.edges) {
    if (e.kind === "back-edge") continue;
    if (!indeg.has(e.from.node) || !indeg.has(e.to.node)) continue;
    indeg.set(e.to.node, indeg.get(e.to.node) + 1);
    children.get(e.from.node).push(e.to.node);
  }
  const layer = new Map(ir.nodes.map((n) => [n.id, 0]));
  const ready = ir.nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  ready.sort((a, b) => order.get(a) - order.get(b));
  let processed = 0;
  while (ready.length > 0) {
    const id = ready.shift();
    processed += 1;
    for (const child of children.get(id)) {
      layer.set(child, Math.max(layer.get(child), layer.get(id) + 1));
      indeg.set(child, indeg.get(child) - 1);
      if (indeg.get(child) === 0) {
        ready.push(child);
        ready.sort((a, b) => order.get(a) - order.get(b));
      }
    }
  }
  // 防御：若 IR 有未通过校验的环，剩余节点保持所在层不丢。
  if (processed < ir.nodes.length) for (const n of ir.nodes) layer.set(n.id, Math.max(layer.get(n.id), 0));
  const groups = [];
  for (const node of ir.nodes) {
    const l = layer.get(node.id);
    if (!groups[l]) groups[l] = [];
    groups[l].push(node);
  }
  return { layer, groups: groups.filter(Boolean) };
}

function portsText(schema, direction) {
  const props = describeSchemaPorts(schema, direction);
  return props.length === 0 ? "—" : props.map((p) => `${p.name}(${p.type})`).join("、");
}

function summarizeTermination(termination) {
  if (typeof termination === "string") return termination;
  if (isPlainObject(termination)) return termination.expression ?? termination.description ?? JSON.stringify(termination);
  return "";
}

/** 只读文本 DAG：给不擅长看图的人（人、模型、终端）读的确定性文本。 */
export function projectTextDag(ir) {
  if (!isPlainObject(ir) || !isPlainObject(ir.manifest) || !Array.isArray(ir.nodes)) {
    throw new TypeError("projectTextDag: 需要 IR 对象");
  }
  const { groups } = layerNodes(ir);
  const out = [];
  out.push(`# 文本 DAG · ${ir.manifest.name}（${ir.manifest.id}）`);
  out.push(`版本 ${ir.manifest.version} · ${ir.manifest.layer} 层 · ${ir.graph?.mode ?? "dataflow"} · 只读展示`);
  out.push(`irDigest ${irDigest(ir)}`);
  out.push("（由 IR 确定性生成；要修改请改 IR，不要改本文本）");
  const contract = ir.contract ?? {};
  out.push("");
  out.push("## 契约");
  out.push(`输入：${(contract.inputs ?? []).map((i) => `${i.label ?? i.name}(${i.name}:${i.type}${i.required ? "，必填" : ""})`).join("、") || "—"}`);
  out.push(`输出：${(contract.outputs ?? []).map((i) => `${i.label ?? i.name}(${i.name}:${i.type})`).join("、") || "—"}`);
  if (contract.budget) out.push(`预算：tokens ${contract.budget.tokens} · wallMs ${contract.budget.wallMs} · cost ${contract.budget.cost}`);
  for (const a of contract.acceptance ?? []) out.push(`- 验收：${a}`);
  for (const w of contract.weaknesses ?? []) out.push(`- 已知弱项：${w}`);
  for (const f of contract.forbid ?? []) out.push(`- 禁止：${f}`);
  if (Array.isArray(contract.contractTests)) out.push(`- 契约测试：${contract.contractTests.length} 条（本地确定性断言）`);

  out.push("");
  out.push("## 分层视图");
  groups.forEach((nodes, i) => {
    out.push(`第 ${i + 1} 层`);
    for (const node of nodes) {
      const flags = [];
      flags.push(`${node.kind}${node.impl ? `/${node.impl}` : ""}`);
      if (node.isOutput) flags.push("输出节点");
      if (node.isolation && node.isolation !== "none") flags.push(`隔离=${node.isolation}`);
      if (node.intent) flags.push("含 intent");
      out.push(`  [${node.id}] ${node.label ?? node.id} · ${flags.join(" · ")}`);
      out.push(`      入：${portsText(node.schema, "input")}`);
      out.push(`      出：${portsText(node.schema, "output")}`);
      if (node.kind === "branch") {
        const cases = Array.isArray(node.cases) ? node.cases : [];
        out.push(`      分支：${cases.map((c, k) => `${k + 1}. 当 ${c.condition} → ${c.port}`).join("；")}${node.elsePort ? `；否则 → ${node.elsePort}` : ""}`);
      }
      if (node.kind === "join") {
        let strategy = node.join?.strategy ?? node.strategy;
        if (strategy === undefined) {
          const decl = (ir.joins ?? []).find((j) => j.node === node.id || j.id === node.id);
          strategy = decl?.strategy;
        }
        out.push(`      join 策略：${strategy ?? "all（默认）"}`);
      }
      if (node.kind === "human_gate") out.push(`      人工确认：${node.question ?? ""}`);
    }
  });

  out.push("");
  out.push("## 边");
  for (const edge of ir.edges) {
    const arrow = edge.kind === "back-edge" ? "⇢（回边）" : "→";
    out.push(`  ${edge.from.node}.${edge.from.port} ${arrow} ${edge.to.node}.${edge.to.port} · ${edge.kind} · ${edge.data?.type ?? "?"}${edge.id ? ` · ${edge.id}` : ""}`);
  }

  out.push("");
  out.push("## 循环");
  if (!Array.isArray(ir.loops) || ir.loops.length === 0) out.push("  （无）");
  else {
    for (const loop of ir.loops) {
      out.push(`  ${loop.id} · 控制器 ${loop.controller} · 终止：${summarizeTermination(loop.termination)} · 最多 ${loop.maxIterations ?? "未声明"} 次${loop.budget ? ` · 独立预算 tokens ${loop.budget.tokens} / wallMs ${loop.budget.wallMs}` : ""}`);
    }
  }
  return `${out.join("\n")}\n`;
}

function mermaidId(index) {
  return `n${index}`;
}

/** Mermaid flowchart 文本（只读展示；不提供反向解析）。 */
export function toMermaid(ir) {
  if (!isPlainObject(ir) || !Array.isArray(ir.nodes)) throw new TypeError("toMermaid: 需要 IR 对象");
  const index = new Map(ir.nodes.map((n, i) => [n.id, i]));
  const esc = (s) => String(s ?? "").replace(/"/g, "'").replace(/\n/g, " ");
  const lines = ["flowchart TD"];
  ir.nodes.forEach((node, i) => {
    const label = esc(`${node.label ?? node.id}<br/>${node.id} · ${node.kind}${node.impl ? "/" + node.impl : ""}`);
    const shape = node.kind === "branch" || node.kind === "join" ? ["{", "}"] : node.kind === "loop" ? ["((", "))"] : node.isOutput ? ["([", "])"] : ["[", "]"];
    lines.push(`  ${mermaidId(i)}${shape[0]}"${label}"${shape[1]}`);
  });
  ir.edges.forEach((edge, i) => {
    const a = index.get(edge.from.node);
    const b = index.get(edge.to.node);
    if (a === undefined || b === undefined) return;
    const text = esc(`${edge.from.port} → ${edge.to.port} · ${edge.kind}:${edge.data?.type ?? "?"}`);
    if (edge.kind === "back-edge") lines.push(`  ${mermaidId(a)} -.->|"e${i} ${text}"| ${mermaidId(b)}`);
    else lines.push(`  ${mermaidId(a)} -->|"e${i} ${text}"| ${mermaidId(b)}`);
  });
  return `${lines.join("\n")}\n`;
}
