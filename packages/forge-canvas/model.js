// forge-canvas：把 IR 变成只读可视化画布的视图模型（P5a）。
// 纯函数、确定性、零依赖：不修改 IR、不改契约哈希、不调用模型/网络。
// 分层布局：忽略 back-edge 做 Kahn 拓扑分层（最长路径），层内按前驱重心排序；支持保存的手工坐标覆盖。

import { validateIR } from "../core-contracts/validate.js";
import { contractHash } from "../forge-authoring/contract.js";
import { irDigest } from "../forge-authoring/projection.js";

export const NODE_WIDTH = 200;
export const NODE_HEIGHT = 84;
export const COLUMN_GAP = 72;
export const ROW_GAP = 30;
export const BAND_GAP = 72;
export const MAX_COLUMNS = 5;
export const LAYOUT_PADDING = 40;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function portListFromSchema(schema) {
  const props = isObj(schema) && isObj(schema.properties) ? schema.properties : {};
  const required = new Set(isObj(schema) && Array.isArray(schema.required) ? schema.required : []);
  return Object.keys(props).map((name) => {
    const def = props[name];
    let type = "any";
    if (isObj(def)) {
      if (typeof def.type === "string") type = def.type;
      else if (Array.isArray(def.type)) type = def.type.filter((x) => typeof x === "string").join("|") || "any";
      else if (def.anyOf || def.oneOf) type = "union";
    }
    return { name, type, required: required.has(name) };
  });
}

export function nodeCategory(node) {
  if (!isObj(node)) return "atom";
  if (node.kind === "human_gate") return "human";
  if (node.kind === "branch") return "branch";
  if (node.kind === "join") return "join";
  if (node.kind === "loop") return "loop";
  if (node.impl === "user_input") return "input";
  if (node.impl === "output" || node.isOutput === true) return "output";
  return "atom";
}

export function nodeBadges(node, loopByController) {
  const badges = [];
  if (isObj(node.intent) && typeof node.intent.goal === "string" && node.intent.goal.trim()) badges.push({ id: "intent", label: "intent" });
  if (node.kind === "human_gate") badges.push({ id: "human", label: "human_gate" });
  if (node.kind === "branch") badges.push({ id: "branch", label: "branch" });
  if (node.kind === "join") badges.push({ id: "join", label: "join" });
  if (node.kind === "loop") badges.push({ id: "loop", label: loopByController.get(node.id)?.id ?? "loop" });
  if (node.isJudge === true) badges.push({ id: "judge", label: "judge" });
  if (typeof node.role === "string" && node.role) badges.push({ id: "role", label: node.role });
  if (node.isOutput === true) badges.push({ id: "output", label: "output" });
  if (node.join) badges.push({ id: "strategy", label: String(node.join.strategy ?? "join") });
  if (node.onError) badges.push({ id: "onError", label: "onError" });
  return badges;
}

/** 拓扑分层：忽略回边；对剩余的环做有界松弛兜底，保证不崩溃、位置有限。 */
export function computeLayers(nodes, edges) {
  const ids = nodes.map((n) => n.id);
  const index = new Map(ids.map((id, i) => [id, i]));
  const indeg = new Map(ids.map((id) => [id, 0]));
  const adj = new Map(ids.map((id) => [id, []]));
  const forward = [];
  for (const e of Array.isArray(edges) ? edges : []) {
    if (!isObj(e) || !isObj(e.from) || !isObj(e.to)) continue;
    const a = e.from.node;
    const b = e.to.node;
    if (a === b || !index.has(a) || !index.has(b)) continue;
    if (e.kind === "back-edge") continue;
    forward.push([a, b]);
    adj.get(a).push(b);
    indeg.set(b, indeg.get(b) + 1);
  }
  const layer = new Map(ids.map((id) => [id, 0]));
  const queue = ids.filter((id) => indeg.get(id) === 0).sort((a, b) => index.get(a) - index.get(b));
  let processed = 0;
  while (queue.length > 0) {
    const u = queue.shift();
    processed += 1;
    for (const v of adj.get(u)) {
      layer.set(v, Math.max(layer.get(v), layer.get(u) + 1));
      indeg.set(v, indeg.get(v) - 1);
      if (indeg.get(v) === 0) {
        queue.push(v);
        queue.sort((a, b) => index.get(a) - index.get(b));
      }
    }
  }
  if (processed < ids.length) {
    // 非回边造成的环：做最多 n 轮松弛，给出有限的分层（验证器会另行报环错误）。
    for (let pass = 0; pass < ids.length; pass += 1) {
      let changed = false;
      for (const [a, b] of forward) {
        const cand = Math.min(ids.length, layer.get(a) + 1);
        if (cand > layer.get(b)) {
          layer.set(b, cand);
          changed = true;
        }
      }
      if (!changed) break;
    }
  }
  return { layer, forward };
}

function orderWithinLayers(ids, layer, forward) {
  const byLayer = new Map();
  for (const id of ids) {
    const l = layer.get(id);
    if (!byLayer.has(l)) byLayer.set(l, []);
    byLayer.get(l).push(id);
  }
  const preds = new Map(ids.map((id) => [id, []]));
  for (const [a, b] of forward) preds.get(b).push(a);
  const rank = new Map(ids.map((id, i) => [id, i]));
  const maxLayer = Math.max(0, ...byLayer.keys());
  const sorted = [];
  for (let pass = 0; pass < 3; pass += 1) {
    let counter = 0;
    sorted.length = 0;
    for (let l = 0; l <= maxLayer; l += 1) {
      const group = byLayer.get(l) ?? [];
      if (pass > 0 && l > 0) {
        group.sort((a, b) => {
          const pa = preds.get(a).filter((p) => layer.get(p) === l - 1);
          const pb = preds.get(b).filter((p) => layer.get(p) === l - 1);
          const ba = pa.length ? pa.reduce((s, p) => s + rank.get(p), 0) / pa.length : rank.get(a);
          const bb = pb.length ? pb.reduce((s, p) => s + rank.get(p), 0) / pb.length : rank.get(b);
          return ba - bb || rank.get(a) - rank.get(b);
        });
      } else {
        group.sort((a, b) => rank.get(a) - rank.get(b));
      }
      for (const id of group) {
        rank.set(id, counter);
        counter += 1;
        sorted.push(id);
      }
    }
  }
  return sorted;
}

function autoLayout(ir, layer, forward) {
  const nodes = Array.isArray(ir.nodes) ? ir.nodes : [];
  const ids = nodes.map((n) => n.id);
  const ordered = orderWithinLayers(ids, layer, forward);
  const rowInLayer = new Map();
  const counts = new Map();
  for (const id of ordered) {
    const l = layer.get(id);
    rowInLayer.set(id, counts.get(l) ?? 0);
    counts.set(l, (counts.get(l) ?? 0) + 1);
  }
  // 长链换行：每 MAX_COLUMNS 层一带，带内保持左→右，带与带自上而下（带高按带内最多节点数计算）。
  const maxLayer = Math.max(0, ...ordered.map((id) => layer.get(id) ?? 0));
  const bandCount = Math.floor(maxLayer / MAX_COLUMNS) + 1;
  const bandRows = new Array(bandCount).fill(1);
  for (const [l, count] of counts) {
    const band = Math.floor(l / MAX_COLUMNS);
    bandRows[band] = Math.max(bandRows[band], count);
  }
  const bandTop = new Array(bandCount).fill(0);
  for (let b = 1; b < bandCount; b += 1) {
    bandTop[b] = bandTop[b - 1] + bandRows[b - 1] * (NODE_HEIGHT + ROW_GAP) - ROW_GAP + BAND_GAP;
  }
  const positions = {};
  for (const id of ordered) {
    const l = layer.get(id) ?? 0;
    const band = Math.floor(l / MAX_COLUMNS);
    const col = l % MAX_COLUMNS;
    positions[id] = {
      x: col * (NODE_WIDTH + COLUMN_GAP),
      y: bandTop[band] + rowInLayer.get(id) * (NODE_HEIGHT + ROW_GAP),
      layer: l
    };
  }
  return positions;
}

function cleanLayoutInput(layout) {
  const out = {};
  if (!isObj(layout)) return out;
  for (const [id, pos] of Object.entries(layout)) {
    if (!isObj(pos)) continue;
    const x = num(pos.x);
    const y = num(pos.y);
    if (x === null || y === null) continue;
    out[id] = { x, y };
  }
  return out;
}

function anchorNodeForErrorPath(ir, errPath) {
  if (typeof errPath !== "string" || !Array.isArray(ir.nodes)) return null;
  const m = /nodes\[(\d+)\]/.exec(errPath);
  if (m) {
    const idx = Number(m[1]);
    if (ir.nodes[idx] && typeof ir.nodes[idx].id === "string") return ir.nodes[idx].id;
  }
  const m2 = /^nodes\.([A-Za-z0-9_-]+)/.exec(errPath);
  if (m2) return m2[1];
  return null;
}

/**
 * 构建只读画布视图模型。
 * @param {object} ir
 * @param {{layout?: Record<string,{x:number,y:number}>, templateId?: string}} [options]
 */
export function buildCanvasModel(ir, options = {}) {
  const source = isObj(ir) ? ir : {};
  const nodesIn = Array.isArray(source.nodes) ? source.nodes.filter((n) => isObj(n) && typeof n.id === "string") : [];
  const edgesIn = Array.isArray(source.edges) ? source.edges.filter((e) => isObj(e) && isObj(e.from) && isObj(e.to)) : [];
  const loopsIn = Array.isArray(source.loops) ? source.loops.filter((l) => isObj(l) && typeof l.controller === "string") : [];
  const validation = validateIR(source);
  const nodeById = new Map(nodesIn.map((n) => [n.id, n]));
  const loopByController = new Map(loopsIn.map((l) => [l.controller, l]));
  const org = isObj(source.org) ? source.org : null;
  const roleById = new Map((Array.isArray(org?.roles) ? org.roles : []).filter((r) => isObj(r) && typeof r.id === "string").map((r) => [r.id, r]));
  const { layer, forward } = computeLayers(nodesIn, edgesIn);
  const auto = autoLayout(source, layer, forward);
  const saved = cleanLayoutInput(options.layout);

  const errorCounts = new Map();
  const warningCounts = new Map();
  const errors = [];
  const warnings = [];
  for (const e of validation.errors) {
    const nodeId = anchorNodeForErrorPath(source, e.path);
    if (nodeId) errorCounts.set(nodeId, (errorCounts.get(nodeId) ?? 0) + 1);
    errors.push({ ...e, nodeId });
  }
  for (const w of validation.warnings) {
    const nodeId = anchorNodeForErrorPath(source, w.path);
    if (nodeId) warningCounts.set(nodeId, (warningCounts.get(nodeId) ?? 0) + 1);
    warnings.push({ ...w, nodeId });
  }

  const nodes = nodesIn.map((node) => {
    const base = auto[node.id] ?? { x: 0, y: 0, layer: layer.get(node.id) ?? 0 };
    const pos = saved[node.id] ?? { x: base.x, y: base.y };
    const role = typeof node.role === "string" ? node.role : null;
    return {
      id: node.id,
      label: typeof node.label === "string" && node.label ? node.label : node.id,
      subtitle: node.id,
      kind: typeof node.kind === "string" ? node.kind : "atom",
      impl: typeof node.impl === "string" ? node.impl : null,
      category: nodeCategory(node),
      x: pos.x,
      y: pos.y,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      layer: base.layer,
      inputs: portListFromSchema(node.schema?.input),
      outputs: portListFromSchema(node.schema?.output),
      inputPorts: portListFromSchema(node.schema?.input).map((p) => p.name),
      outputPorts: portListFromSchema(node.schema?.output).map((p) => p.name),
      badges: nodeBadges(node, loopByController),
      role,
      roleName: role && roleById.has(role) ? roleById.get(role).name ?? role : null,
      isJudge: node.isJudge === true,
      isOutput: node.isOutput === true || node.impl === "output",
      intent: isObj(node.intent) ? { goal: typeof node.intent.goal === "string" ? node.intent.goal : "", acceptance: Array.isArray(node.intent.acceptance) ? node.intent.acceptance : node.intent.acceptance ?? null, prohibitions: node.intent.prohibitions ?? null } : null,
      bounds: isObj(node.bounds) ? node.bounds : null,
      isolation: isObj(node.isolation) ? node.isolation : null,
      join: isObj(node.join) ? node.join : null,
      cases: Array.isArray(node.cases) ? node.cases.map((c) => (isObj(c) ? { condition: c.condition ?? "", port: c.port ?? "", priority: c.priority ?? null } : null)).filter(Boolean) : null,
      elsePort: typeof node.elsePort === "string" ? node.elsePort : null,
      onError: node.onError ?? null,
      hasOutputMapping: isObj(node.outputMapping) || (Array.isArray(node.outputMapping) && node.outputMapping.length > 0),
      errorCount: errorCounts.get(node.id) ?? 0,
      warningCount: warningCounts.get(node.id) ?? 0,
      raw: node
    };
  });
  const nodeView = new Map(nodes.map((n) => [n.id, n]));

  const loopsByControllerView = new Map(loopsIn.map((l) => [l.controller, l]));
  const caseByNodePort = new Map();
  for (const node of nodesIn) {
    if (!Array.isArray(node.cases)) continue;
    for (const c of node.cases) {
      if (isObj(c) && typeof c.port === "string") caseByNodePort.set(`${node.id}:${c.port}`, typeof c.condition === "string" ? c.condition : "");
    }
  }
  const edges = edgesIn.map((edge, i) => {
    const fromNode = nodeById.get(edge.from.node);
    const toNode = nodeById.get(edge.to.node);
    const fromNodeView = nodeView.get(edge.from.node);
    const toNodeView = nodeView.get(edge.to.node);
    let variant = "data";
    if (edge.kind === "back-edge") variant = "loop";
    else if (edge.kind === "control" || fromNode?.kind === "branch") variant = "branch";
    else if (toNode?.kind === "join") variant = "join";
    let label = null;
    let condition = null;
    if (variant === "loop") {
      const loop = loopsByControllerView.get(edge.to.node) ?? loopsByController.get(edge.to.node) ?? null;
      label = loop?.id ? `↺ ${loop.id}` : "↺ 回边";
    } else if (variant === "branch") {
      const key = `${edge.from.node}:${edge.from.port}`;
      condition = caseByNodePort.get(key) ?? null;
      if (condition === null && fromNode?.elsePort === edge.from.port) condition = "else";
      const port = typeof edge.from.port === "string" ? edge.from.port : "";
      label = condition ? `${port}: ${condition}` : port || null;
    } else if (variant === "join") {
      label = toNode?.join?.strategy ? String(toNode.join.strategy) : "join";
    }
    const fromIndex = fromNodeView?.outputs?.findIndex((p) => p.name === edge.from.port) ?? -1;
    const toIndex = toNodeView?.inputs?.findIndex((p) => p.name === edge.to.port) ?? -1;
    return {
      id: typeof edge.id === "string" && edge.id ? edge.id : `edge-${i + 1}`,
      from: { node: edge.from.node, port: edge.from.port ?? null },
      to: { node: edge.to.node, port: edge.to.port ?? null },
      kind: typeof edge.kind === "string" ? edge.kind : "data",
      variant,
      label,
      condition,
      fromPortIndex: fromIndex,
      toPortIndex: toIndex,
      fromPortCount: fromNodeView?.outputs?.length ?? 0,
      toPortCount: toNodeView?.inputs?.length ?? 0,
      raw: edge
    };
  });

  const xs = nodes.map((n) => n.x);
  const ys = nodes.map((n) => n.y);
  const minX = xs.length ? Math.min(...xs) : 0;
  const minY = ys.length ? Math.min(...ys) : 0;
  const maxX = xs.length ? Math.max(...xs) : NODE_WIDTH;
  const maxY = ys.length ? Math.max(...ys) : NODE_HEIGHT;
  const bounds = { minX: minX - LAYOUT_PADDING, minY: minY - LAYOUT_PADDING, width: maxX - minX + NODE_WIDTH + LAYOUT_PADDING * 2, height: maxY - minY + NODE_HEIGHT + LAYOUT_PADDING * 2 };

  let hash = null;
  let digest = null;
  try { hash = contractHash(source); } catch { hash = null; }
  try { digest = irDigest(source); } catch { digest = null; }
  const manifest = isObj(source.manifest) ? source.manifest : {};
  const template = {
    id: options.templateId ?? (typeof manifest.id === "string" ? manifest.id.replace(/^tpl\./, "") : null),
    manifestId: manifest.id ?? null,
    name: manifest.name ?? manifest.id ?? "未命名 IR",
    version: manifest.version ?? null,
    layer: manifest.layer ?? null,
    description: manifest.description ?? "",
    tags: Array.isArray(manifest.tags) ? manifest.tags : []
  };
  const loops = loopsIn.map((l) => ({
    id: l.id ?? null,
    controller: l.controller,
    controllerLabel: nodeView.get(l.controller)?.label ?? l.controller,
    termination: l.termination ?? null,
    maxIterations: l.maxIterations ?? null,
    budget: l.budget ?? null,
    checkpoint: l.checkpoint ?? null
  }));
  const orgView = org ? {
    pattern: org.pattern ?? null,
    version: org.version ?? null,
    roles: (Array.isArray(org.roles) ? org.roles : []).filter(isObj).map((r) => ({ id: r.id, name: r.name ?? r.id, duty: r.duty ?? null, reportsTo: r.reportsTo ?? null, tools: Array.isArray(r.tools) ? r.tools : [] })),
    phases: Array.isArray(org.phases) ? org.phases.map((p) => (isObj(p) ? { name: p.name ?? null, entry: p.entry ?? null, exit: p.exit ?? null, ownerRoles: Array.isArray(p.ownerRoles) ? p.ownerRoles : [] } : null)).filter(Boolean) : [],
    judge: isObj(org.judge) ? { roleId: org.judge.roleId ?? null, onlyRead: org.judge.onlyRead ?? null } : null,
    approvalPoints: Array.isArray(org.approvalPoints) ? org.approvalPoints.filter(isObj).map((a) => ({ phase: a.phase ?? null, approver: a.approver ?? null })) : [],
    rework: isObj(org.rework) ? { maxTimes: org.rework.maxTimes ?? null, backTo: org.rework.backTo ?? null } : null
  } : null;

  const kindCounts = {};
  for (const n of nodesIn) {
    const k = typeof n.kind === "string" ? n.kind : "atom";
    kindCounts[k] = (kindCounts[k] ?? 0) + 1;
  }
  return {
    schemaVersion: 1,
    template,
    contractHash: hash,
    irDigest: digest,
    formatVersion: source.formatVersion ?? null,
    stats: {
      nodes: nodes.length,
      edges: edges.length,
      loops: loopsIn.length,
      branches: kindCounts.branch ?? 0,
      joins: kindCounts.join ?? 0,
      humanGates: kindCounts.human_gate ?? 0,
      loopsNodes: kindCounts.loop ?? 0,
      kindCounts,
      layers: Math.max(0, ...Array.from(layer.values())) + 1
    },
    bounds,
    nodeWidth: NODE_WIDTH,
    nodeHeight: NODE_HEIGHT,
    nodes,
    edges,
    loops,
    org: orgView,
    validation: { ok: validation.ok, errors, warnings },
    savedLayoutUsed: Object.keys(saved).length > 0,
    nodeOrder: nodesIn.map((n) => n.id)
  };
}

export const CANVAS_MODEL_VERSION = 1;
