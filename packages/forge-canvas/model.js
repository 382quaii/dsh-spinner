// forge-canvas：把 IR 变成只读可视化画布的视图模型（P5-v2：单轴 IDE 式布局 / 四向端口 / 矢量形状 / 彩色正交导线）。
// 纯函数、确定性、零依赖：不修改 IR、不改契约哈希、不调用模型/网络。
// 本版按用户要求先不做「网格 polyomino 形状 + 网格吸附」；列参考线仍为视觉引导，不吸附。

import { validateIR } from "../core-contracts/validate.js";
import { contractHash } from "../forge-authoring/contract.js";
import { irDigest } from "../forge-authoring/projection.js";
import {
  SHAPE_SPECS,
  SHAPE_BY_CATEGORY,
  SHAPE_LABELS,
  SIDE_NORMAL,
  SIDE_LABELS,
  WIRE_COLORS,
  WIRE_LABELS,
  WIRE_STROKE,
  shapePath,
  pinAnchor,
  edgeWireMeta,
  wireColorKey,
  routeAllEdges,
  ROUTE_STUB
} from "./geometry.js";

export const NODE_WIDTH = SHAPE_SPECS.chip.width;
export const NODE_HEIGHT = SHAPE_SPECS.chip.height;
export const COLUMN_WIDTH = 224;
export const COLUMN_GAP = 112;
export const ROW_GAP = 36;
export const LAYOUT_PADDING = 56;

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
  for (let pass = 0; pass < 4; pass += 1) {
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

/** 文本渲染提示（随形状不同，客户端据此定位居中文字与截断长度）。 */
export function textHints(shape, w, h) {
  if (shape === "pill") return { cx: w / 2, titleY: 25, idY: 42, showBadge: false, titleMax: 11, subMax: 16, badgeMax: 0 };
  if (shape === "hex") return { cx: w / 2, titleY: 43, idY: 60, badgeY: 76, showBadge: true, titleMax: 9, subMax: 14, badgeMax: 22 };
  if (shape === "circle") return { cx: w / 2, titleY: 51, idY: 67, showBadge: false, titleMax: 6, subMax: 9, badgeMax: 0 };
  if (shape === "ring") return { cx: w / 2, titleY: 58, idY: 75, showBadge: false, titleMax: 6, subMax: 9, badgeMax: 0 };
  if (shape === "octagon") return { cx: w / 2, titleY: 35, idY: 52, badgeY: 68, showBadge: true, titleMax: 12, subMax: 18, badgeMax: 26 };
  return { cx: w / 2, titleY: 31, idY: 49, badgeY: 68, showBadge: true, titleMax: 14, subMax: 20, badgeMax: 28 };
}

/**
 * 单轴左→右分层（IDE 式）：同层一列、垂直居中排列；不折行、不蛇形。
 * 节点尺寸随形状变化；列宽固定 COLUMN_WIDTH，节点在列内水平居中。
 */
function autoLayout(nodeMetas, layer, forward) {
  const ids = nodeMetas.map((m) => m.id);
  const metaById = new Map(nodeMetas.map((m) => [m.id, m]));
  const ordered = orderWithinLayers(ids, layer, forward);
  const groups = new Map();
  for (const id of ordered) {
    const l = layer.get(id) ?? 0;
    if (!groups.has(l)) groups.set(l, []);
    groups.get(l).push(id);
  }
  const positions = {};
  const columnInfo = [];
  const maxLayer = Math.max(0, ...ordered.map((id) => layer.get(id) ?? 0));
  for (let l = 0; l <= maxLayer; l += 1) {
    const group = groups.get(l) ?? [];
    const xStart = l * (COLUMN_WIDTH + COLUMN_GAP);
    let total = 0;
    for (const id of group) total += metaById.get(id).height;
    total += Math.max(0, group.length - 1) * ROW_GAP;
    let cursor = -total / 2;
    for (const id of group) {
      const m = metaById.get(id);
      positions[id] = {
        x: xStart + (COLUMN_WIDTH - m.width) / 2,
        y: cursor,
        layer: l
      };
      cursor += m.height + ROW_GAP;
    }
    columnInfo.push({ index: l, label: "R" + l, x: xStart, width: COLUMN_WIDTH });
  }
  return { positions, columnInfo };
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

function chooseSideFromVector(sx, sy, isInput) {
  if (Math.abs(sx) + Math.abs(sy) < 1e-6) return isInput ? "left" : "right";
  if (Math.abs(sx) >= Math.abs(sy)) {
    if (isInput) return sx <= 0 ? "left" : "right";
    return sx >= 0 ? "right" : "left";
  }
  if (isInput) return sy <= 0 ? "top" : "bottom";
  return sy >= 0 ? "bottom" : "top";
}

/**
 * 四向端口分配：
 *  - 输出：看该端口所有前向边目标相对源节点的平均方向 → 右/左/下/上。
 *  - 输入：看所有前向边来源相对目标节点的平均方向 → 左/右/上/下。
 *  - loop 回边：入口/出口若未被前向边占用，强制 bottom，让回边走图外侧 lane。
 *  - 同一侧多个端口沿该边均匀展开；位置按形状轮廓边计算（见 geometry.pinAnchor）。
 */
function attachPins(nodeViews, edgesIn, nodeById) {
  const sideOf = new Map(); // key `${nodeId}\u0000${dir}\u0000${port}` → side
  const center = (n) => ({ x: n.x + n.width / 2, y: n.y + n.height / 2 });
  const keyIn = (id, port) => id + "\u0000in\u0000" + port;
  const keyOut = (id, port) => id + "\u0000out\u0000" + port;
  for (const n of nodeViews) {
    const nc = center(n);
    if (n.kind === "branch") {
      // 分支：主出口（按 schema 顺序第一个有出边的端口）→ 右；其余备选出口 → 下 / 上交替。
      // 这样菱形分支天然从多个方向出线，回退/异常路径不会和主干挤在同一侧。
      const used = n.outputs.filter((p) => edgesIn.some((e) => e.kind !== "back-edge" && e.from.node === n.id && e.from.port === p.name));
      let alt = 0;
      for (const p of n.outputs) {
        const idx = used.findIndex((u) => u.name === p.name);
        if (idx === 0) sideOf.set(keyOut(n.id, p.name), "right");
        else if (idx > 0) {
          sideOf.set(keyOut(n.id, p.name), alt % 2 === 0 ? "bottom" : "top");
          alt += 1;
        } else sideOf.set(keyOut(n.id, p.name), "right");
      }
    }
    for (const p of n.outputs) {
      if (sideOf.has(keyOut(n.id, p.name))) continue;
      let sx = 0;
      let sy = 0;
      let count = 0;
      for (const e of edgesIn) {
        if (e.kind === "back-edge") continue;
        if (e.from.node !== n.id || e.from.port !== p.name) continue;
        const tn = nodeViews.find((x) => x.id === e.to.node);
        if (!tn) continue;
        const tc = center(tn);
        sx += tc.x - nc.x;
        sy += tc.y - nc.y;
        count += 1;
      }
      sideOf.set(keyOut(n.id, p.name), count > 0 ? chooseSideFromVector(sx, sy, false) : "right");
    }
  }
  // 输入端口：先看来源端口所在边——来源从下方出线则从上方进入，来源从上方出线则从下方进入；
  // 其余按所有前向边来源的平均方向决定（左/右/上/下）。
  for (const n of nodeViews) {
    const nc = center(n);
    for (const p of n.inputs) {
      const incoming = edgesIn.filter((e) => e.kind !== "back-edge" && e.to.node === n.id && e.to.port === p.name);
      const srcSides = incoming.map((e) => sideOf.get(keyOut(e.from.node, e.from.port))).filter(Boolean);
      if (srcSides.includes("bottom") && !srcSides.includes("top")) {
        sideOf.set(keyIn(n.id, p.name), "top");
        continue;
      }
      if (srcSides.includes("top") && !srcSides.includes("bottom")) {
        sideOf.set(keyIn(n.id, p.name), "bottom");
        continue;
      }
      let sx = 0;
      let sy = 0;
      let count = 0;
      for (const e of incoming) {
        const fn = nodeViews.find((x) => x.id === e.from.node);
        if (!fn) continue;
        const fc = center(fn);
        sx += fc.x - nc.x;
        sy += fc.y - nc.y;
        count += 1;
      }
      sideOf.set(keyIn(n.id, p.name), count > 0 ? chooseSideFromVector(sx, sy, true) : "left");
    }
  }
  // 回边端口：没有被前向边定义的才强制 bottom。
  const loopKeys = new Set();
  for (const e of edgesIn) {
    if (e.kind !== "back-edge") continue;
    loopKeys.add(keyOut(e.from.node, e.from.port));
    loopKeys.add(keyIn(e.to.node, e.to.port));
  }
  for (const k of loopKeys) {
    const exists = sideOf.has(k);
    if (!exists) continue;
    if (!edgesIn.some((e) => e.kind !== "back-edge" && ((keyOut(e.from.node, e.from.port) === k) || (keyIn(e.to.node, e.to.port) === k)))) {
      sideOf.set(k, "bottom");
    }
  }

  for (const n of nodeViews) {
    const pinsDraft = [
      ...n.outputs.map((p) => Object.assign({}, p, { dir: "out", side: sideOf.get(n.id + "\u0000out\u0000" + p.name) ?? "right" })),
      ...n.inputs.map((p) => Object.assign({}, p, { dir: "in", side: sideOf.get(n.id + "\u0000in\u0000" + p.name) ?? "left" }))
    ];
    const bySide = new Map();
    for (const p of pinsDraft) {
      if (!bySide.has(p.side)) bySide.set(p.side, []);
      bySide.get(p.side).push(p);
    }
    const pins = [];
    for (const side of ["top", "right", "bottom", "left"]) {
      const group = bySide.get(side) ?? [];
      group.forEach((p, i) => {
        const t = group.length === 1 ? 0.5 : 0.14 + (0.72 * i) / (group.length - 1);
        const a = pinAnchor(n.shape, n.width, n.height, side, t);
        const normal = SIDE_NORMAL[side];
        const ck = wireColorKey(p.type);
        pins.push({
          name: p.name,
          type: p.type,
          required: p.required === true,
          dir: p.dir,
          side,
          sideLabel: SIDE_LABELS[side],
          offset: Math.round(t * 1000) / 1000,
          x: a.x,
          y: a.y,
          nx: normal.nx,
          ny: normal.ny,
          colorKey: ck,
          color: WIRE_COLORS[ck]
        });
      });
    }
    n.pins = pins;
    n.inputs = pins.filter((p) => p.dir === "in");
    n.outputs = pins.filter((p) => p.dir === "out");
    n.inputPorts = n.inputs.map((p) => p.name);
    n.outputPorts = n.outputs.map((p) => p.name);
  }
}

/**
 * 构建只读画布视图模型（v2）。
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

  // 类别 → 形状/尺寸。
  const nodeMetas = nodesIn.map((node) => {
    const category = nodeCategory(node);
    const shape = SHAPE_BY_CATEGORY[category] ?? "chip";
    const spec = SHAPE_SPECS[shape];
    return { id: node.id, node, category, shape, width: spec.width, height: spec.height };
  });
  const metaById = new Map(nodeMetas.map((m) => [m.id, m]));
  const auto = autoLayout(nodeMetas, layer, forward);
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
    const meta = metaById.get(node.id);
    const base = auto.positions[node.id] ?? { x: 0, y: 0, layer: layer.get(node.id) ?? 0 };
    const pos = saved[node.id] ?? { x: base.x, y: base.y };
    const role = typeof node.role === "string" ? node.role : null;
    const shape = meta.shape;
    return {
      id: node.id,
      label: typeof node.label === "string" && node.label ? node.label : node.id,
      subtitle: node.id,
      kind: typeof node.kind === "string" ? node.kind : "atom",
      impl: typeof node.impl === "string" ? node.impl : null,
      category: meta.category,
      shape,
      shapeLabel: SHAPE_LABELS[shape] ?? shape,
      shapePath: shapePath(shape, meta.width, meta.height),
      text: textHints(shape, meta.width, meta.height),
      x: pos.x,
      y: pos.y,
      width: meta.width,
      height: meta.height,
      layer: base.layer,
      column: base.layer,
      inputs: portListFromSchema(node.schema?.input),
      outputs: portListFromSchema(node.schema?.output),
      inputPorts: portListFromSchema(node.schema?.input).map((p) => p.name),
      outputPorts: portListFromSchema(node.schema?.output).map((p) => p.name),
      pins: [],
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
  // 端口四向分配 + 轮廓边锚点。
  attachPins(nodes, edgesIn, nodeById);
  for (const n of nodes) n.layer = n.layer; // 保持字段显式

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
    const fromPort = fromNodeView?.outputs?.find((p) => p.name === edge.from.port) ?? null;
    const toPort = toNodeView?.inputs?.find((p) => p.name === edge.to.port) ?? null;
    const fromIndex = fromNodeView?.outputs?.findIndex((p) => p.name === edge.from.port) ?? -1;
    const toIndex = toNodeView?.inputs?.findIndex((p) => p.name === edge.to.port) ?? -1;
    const portType = fromPort?.type ?? (isObj(edge.data) ? edge.data.type : undefined);
    const wire = edgeWireMeta(variant, portType);
    return {
      id: typeof edge.id === "string" && edge.id ? edge.id : `edge-${i + 1}`,
      from: { node: edge.from.node, port: edge.from.port ?? null, side: fromPort?.side ?? null },
      to: { node: edge.to.node, port: edge.to.port ?? null, side: toPort?.side ?? null },
      kind: typeof edge.kind === "string" ? edge.kind : "data",
      variant,
      label,
      condition,
      fromPortType: portType ?? "any",
      fromPortIndex: fromIndex,
      toPortIndex: toIndex,
      fromPortCount: fromNodeView?.outputs?.length ?? 0,
      toPortCount: toNodeView?.inputs?.length ?? 0,
      colorKey: wire.colorKey,
      color: wire.color,
      strokeWidth: wire.strokeWidth,
      dash: wire.dash,
      route: null,
      routeLength: null,
      labelPoint: null,
      raw: edge
    };
  });

  // 正交避障路由（需要边/端口/位置全部就绪后）。
  const routed = routeAllEdges(nodes, edges);
  for (const edge of edges) {
    const r = routed.get(edge.id);
    if (r) {
      edge.route = r.points;
      edge.routeLength = r.length;
      edge.labelPoint = r.labelPoint;
    }
  }

  // 包围盒（含路由，如循环回边 lane）。
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.width); maxY = Math.max(maxY, n.y + n.height);
  }
  for (const c of auto.columnInfo) {
    minX = Math.min(minX, c.x); maxX = Math.max(maxX, c.x + c.width);
  }
  for (const e of edges) {
    for (const pt of e.route ?? []) {
      minX = Math.min(minX, pt.x); minY = Math.min(minY, pt.y);
      maxX = Math.max(maxX, pt.x); maxY = Math.max(maxY, pt.y);
    }
  }
  if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = COLUMN_WIDTH; maxY = NODE_HEIGHT; }
  const bounds = {
    minX: minX - LAYOUT_PADDING,
    minY: minY - LAYOUT_PADDING,
    width: maxX - minX + LAYOUT_PADDING * 2,
    height: maxY - minY + LAYOUT_PADDING * 2
  };
  const columns = auto.columnInfo.map((c) => ({
    ...c,
    top: bounds.minY + 8,
    bottom: bounds.minY + bounds.height - 8,
    height: bounds.height - 16
  }));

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
    schemaVersion: 2,
    layoutVersion: 2,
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
    columns,
    nodeWidth: NODE_WIDTH,
    nodeHeight: NODE_HEIGHT,
    nodes,
    edges,
    loops,
    org: orgView,
    wireColors: WIRE_COLORS,
    wireLabels: WIRE_LABELS,
    wireStroke: WIRE_STROKE,
    validation: { ok: validation.ok, errors, warnings },
    savedLayoutUsed: Object.keys(saved).length > 0,
    nodeOrder: nodesIn.map((n) => n.id),
    layout: { mode: "single-axis-lr", columnWidth: COLUMN_WIDTH, columnGap: COLUMN_GAP, rowGap: ROW_GAP, routeStub: ROUTE_STUB }
  };
}

export const CANVAS_MODEL_VERSION = 2;
