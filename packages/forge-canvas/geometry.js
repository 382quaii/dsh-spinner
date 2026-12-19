// forge-canvas 几何（P5-v2）：矢量节点形状（非网格）、四向引脚、语义导线颜色、正交避障布线。
// 纯函数、零依赖、确定性。形状/颜色/路由都是只读视图信息，不进 IR、不改契约哈希。
//
// 注意：本模块是「网格 polyomino + 吸附」之前的中间版本：节点形状为矢量轮廓，不吸附网格。

export const SHAPE_SPECS = Object.freeze({
  pill: { width: 188, height: 58 },
  chip: { width: 220, height: 92 },
  hex: { width: 212, height: 100 },
  circle: { width: 112, height: 112 },
  octagon: { width: 216, height: 96 },
  ring: { width: 128, height: 128 }
});

export const SHAPE_BY_CATEGORY = Object.freeze({
  input: "pill",
  output: "pill",
  atom: "chip",
  branch: "hex",
  join: "circle",
  human: "octagon",
  loop: "ring"
});

export const SHAPE_LABELS = Object.freeze({
  pill: "胶囊 / 终端",
  chip: "切角芯片",
  hex: "六边形（分支）",
  circle: "圆形（汇合）",
  octagon: "八边形（人工闸门）",
  ring: "环形（循环）"
});

export const SIDES = Object.freeze(["top", "right", "bottom", "left"]);
export const SIDE_NORMAL = Object.freeze({
  top: Object.freeze({ nx: 0, ny: -1 }),
  right: Object.freeze({ nx: 1, ny: 0 }),
  bottom: Object.freeze({ nx: 0, ny: 1 }),
  left: Object.freeze({ nx: -1, ny: 0 })
});
export const SIDE_LABELS = Object.freeze({ top: "上", right: "右", bottom: "下", left: "左" });

export const WIRE_COLORS = Object.freeze({
  string: "#16a34a",
  boolean: "#2563eb",
  number: "#d97706",
  array: "#0891b2",
  object: "#7c3aed",
  any: "#64748b",
  control: "#ea580c",
  loop: "#dc2626"
});
export const WIRE_LABELS = Object.freeze({
  string: "string",
  boolean: "boolean",
  number: "number",
  array: "array",
  object: "object",
  any: "any / 其他",
  control: "control / 分支条件",
  loop: "loop / 回边"
});
export const WIRE_STROKE = Object.freeze({
  string: 1.7, boolean: 1.7, number: 1.7, array: 2.4, object: 2.2, any: 1.5, control: 1.7, loop: 1.9
});
export const WIRE_DASH = Object.freeze({ control: "6 4", loop: "9 5" });

/** 端口类型 → 导线颜色键（未知类型回退 any）。 */
export function wireColorKey(type) {
  if (typeof type !== "string") return "any";
  const t = type.trim().toLowerCase();
  if (t === "string") return "string";
  if (t === "boolean") return "boolean";
  if (t === "number" || t === "integer" || t === "int" || t === "float") return "number";
  if (t === "array") return "array";
  if (t === "object") return "object";
  return "any";
}

/** 边 → 颜色元数据：loop 红、branch/control 橙虚线、其余按源端口类型。 */
export function edgeWireMeta(variant, portType) {
  let colorKey;
  if (variant === "loop") colorKey = "loop";
  else if (variant === "branch") colorKey = "control";
  else colorKey = wireColorKey(portType);
  return { colorKey, color: WIRE_COLORS[colorKey], strokeWidth: WIRE_STROKE[colorKey], dash: WIRE_DASH[colorKey] ?? null };
}

// ---------------------------------------------------------------------------
// 矢量形状
// ---------------------------------------------------------------------------

const round2 = (v) => Math.round(v * 100) / 100;

/** 圆角矩形 / 胶囊 的 SVG path（pill 的 radius=height/2）。 */
function roundedRectPath(w, h, radius) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  return `M ${r} 0 H ${w - r} A ${r} ${r} 0 0 1 ${w} ${r} V ${h - r} A ${r} ${r} 0 0 1 ${w - r} ${h} H ${r} A ${r} ${r} 0 0 1 0 ${h - r} V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`;
}
function chamferPath(w, h, c) {
  return `M ${c} 0 H ${w - c} L ${w} ${c} V ${h - c} L ${w - c} ${h} H ${c} L 0 ${h - c} V ${c} Z`;
}
function hexPath(w, h, c) {
  return `M ${c} 0 H ${w - c} L ${w} ${h / 2} L ${w - c} ${h} H ${c} L 0 ${h / 2} Z`;
}
function ellipsePath(w, h) {
  const rx = w / 2;
  const ry = h / 2;
  return `M ${rx} 0 A ${rx} ${ry} 0 1 1 ${rx} ${h} A ${rx} ${ry} 0 1 1 ${rx} 0 Z`;
}

export function shapePath(shape, w, h) {
  if (shape === "pill") return roundedRectPath(w, h, h / 2);
  if (shape === "octagon") return chamferPath(w, h, 24);
  if (shape === "hex") return hexPath(w, h, 34);
  if (shape === "circle" || shape === "ring") return ellipsePath(w, h);
  return chamferPath(w, h, 16); // chip
}

/**
 * 端口在节点 local 坐标中的锚点：(w,h) 内、side 边上的 t∈[0,1] 位置。
 * 返回 {x,y}；法线用 SIDE_NORMAL[side]。
 */
export function pinAnchor(shape, w, h, side, t) {
  const u = Math.max(0, Math.min(1, t));
  if (shape === "circle" || shape === "ring") {
    const base = side === "top" ? -Math.PI / 2 : side === "right" ? 0 : side === "bottom" ? Math.PI / 2 : Math.PI;
    const angle = base + (u - 0.5) * 1.2;
    return { x: round2(w / 2 + (w / 2) * Math.cos(angle)), y: round2(h / 2 + (h / 2) * Math.sin(angle)) };
  }
  if (shape === "pill") {
    const r = h / 2;
    if (side === "left" || side === "right") {
      const base = side === "left" ? Math.PI : 0;
      const angle = base + (u - 0.5) * 1.15;
      return { x: round2(w / 2 + (w / 2) * Math.cos(angle)), y: round2(h / 2 + (h / 2) * Math.sin(angle)) };
    }
    const x = r + (w - 2 * r) * u;
    return { x: round2(x), y: side === "top" ? 0 : h };
  }
  if (shape === "hex") {
    const r = 34;
    if (side === "top" || side === "bottom") {
      return { x: round2(r + (w - 2 * r) * u), y: side === "top" ? 0 : h };
    }
    const y = h * (0.10 + 0.80 * u);
    const inset = r * (1 - Math.abs((2 * y) / h - 1));
    return { x: round2(side === "left" ? inset : w - inset), y: round2(y) };
  }
  const c = shape === "octagon" ? 24 : 16;
  if (side === "left" || side === "right") {
    return { x: side === "left" ? 0 : w, y: round2(c + (h - 2 * c) * u) };
  }
  return { x: round2(c + (w - 2 * c) * u), y: side === "top" ? 0 : h };
}

// ---------------------------------------------------------------------------
// 正交避障布线（稀疏栅格 Dijkstra，带转弯代价；无随机）
// ---------------------------------------------------------------------------

// stub 必须长于「形状轮廓到外接矩形 + 安全边距」的最大内缩：六边形左右斜边最大内缩 34px + pad 10px → 44px。
// 旧值 28 会让六边形侧边引脚的法线起点落在障碍内，Dijkstra 走不通 → 全部退化成穿过节点的兜底折线（渲染看起来在乱绕）。
export const ROUTE_STUB = 48;
export const ROUTE_PAD = 10;
export const ROUTE_BEND_COST = 26;
const MIN_FALLBACK = 0.5;

const DIR_VEC = [
  { dx: 1, dy: 0 },  // 0 right
  { dx: -1, dy: 0 }, // 1 left
  { dx: 0, dy: 1 },  // 2 down
  { dx: 0, dy: -1 }  // 3 up
];
const SIDE_DIR = { right: 0, left: 1, bottom: 2, top: 3 };
const oppositeDir = (d) => (d === 0 ? 1 : d === 1 ? 0 : d === 2 ? 3 : 2);

function uniqSorted(arr) {
  const a = arr.filter((v) => typeof v === "number" && Number.isFinite(v)).sort((x, y) => x - y);
  const out = [];
  for (const v of a) {
    if (out.length === 0 || Math.abs(out[out.length - 1] - v) > 0.01) out.push(Math.round(v * 100) / 100);
  }
  return out;
}
function indexOfClose(arr, value) {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = arr[mid];
    if (Math.abs(v - value) <= 0.02) return mid;
    if (v < value) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

class MinHeap {
  constructor(cmp) { this.a = []; this.cmp = cmp; }
  get size() { return this.a.length; }
  push(item) {
    const a = this.a;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.cmp(a[i], a[p]) >= 0) break;
      [a[i], a[p]] = [a[p], a[i]];
      i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && this.cmp(a[l], a[m]) < 0) m = l;
        if (r < a.length && this.cmp(a[r], a[m]) < 0) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * 为一个画布模型计算所有边的正交路由。
 * nodes: [{id,x,y,width,height,pins:[{name,dir,side,x,y,nx,ny,colorKey,color}], raw?}]
 * edges: [{id,from:{node,port},to:{node,port},variant,colorKey}]
 * 返回 Map<edgeId, {points:[{x,y}], labelPoint:{x,y}|null, length}>。
 */
export function routeAllEdges(nodes, edges, options = {}) {
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const obstacles = nodes.map((n) => ({
    id: n.id,
    l: n.x - ROUTE_PAD,
    r: n.x + n.width + ROUTE_PAD,
    t: n.y - ROUTE_PAD,
    b: n.y + n.height + ROUTE_PAD
  }));
  const nodeBounds = nodes.length
    ? { minX: Math.min(...nodes.map((n) => n.x)), maxX: Math.max(...nodes.map((n) => n.x + n.width)), minY: Math.min(...nodes.map((n) => n.y)), maxY: Math.max(...nodes.map((n) => n.y + n.height)) }
    : { minX: 0, maxX: 200, minY: 0, maxY: 100 };

  // 收集候选坐标：引脚 stub 端点、节点外扩通道、全局边距、底部循环 lane。
  const xsRaw = [nodeBounds.minX - 52, nodeBounds.maxX + 52];
  const ysRaw = [nodeBounds.minY - 48, nodeBounds.maxY + 48];
  for (const n of nodes) {
    xsRaw.push(n.x - 18, n.x - 10 - ROUTE_STUB / 2, n.x + n.width + 18, n.x + n.width + 10 + ROUTE_STUB / 2);
    ysRaw.push(n.y - 18, n.y - 10 - ROUTE_STUB / 2, n.y + n.height + 18, n.y + n.height + 10 + ROUTE_STUB / 2);
    for (const p of n.pins ?? []) {
      const ax = n.x + p.x + p.nx * ROUTE_STUB;
      const ay = n.y + p.y + p.ny * ROUTE_STUB;
      xsRaw.push(ax);
      ysRaw.push(ay);
    }
  }
  for (let i = 0; i <= 3; i += 1) ysRaw.push(nodeBounds.maxY + 44 + i * 24);
  for (let i = 0; i <= 2; i += 1) ysRaw.push(nodeBounds.minY - 44 - i * 24);

  // 在相邻 x 通道之间加中点，给跨列远距离走线提供中间通道。
  const nodeXs = uniqSorted(nodes.flatMap((n) => [n.x + n.width + 18, n.x - 18]));
  for (let i = 0; i + 1 < nodeXs.length; i += 1) {
    const a = nodeXs[i];
    const b = nodeXs[i + 1];
    if (b - a > 24) xsRaw.push((a + b) / 2);
  }
  const nodeYs = uniqSorted(nodes.flatMap((n) => [n.y - 18, n.y + n.height + 18]));
  for (let i = 0; i + 1 < nodeYs.length; i += 1) {
    const a = nodeYs[i];
    const b = nodeYs[i + 1];
    if (b - a > 20) ysRaw.push((a + b) / 2);
  }

  const xs = uniqSorted(xsRaw);
  const ys = uniqSorted(ysRaw);
  const W = xs.length;
  const H = ys.length;

  // 预计算阻挡：点是否在障碍内部；水平/垂直相邻通道是否穿过障碍内部。
  const blockedPoint = new Uint8Array(W * H);
  for (let iy = 0; iy < H; iy += 1) {
    for (let ix = 0; ix < W; ix += 1) {
      const x = xs[ix];
      const y = ys[iy];
      for (const o of obstacles) {
        if (x > o.l && x < o.r && y > o.t && y < o.b) { blockedPoint[iy * W + ix] = 1; break; }
      }
    }
  }
  const hBlocked = new Uint8Array(W * H); // index iy*W+ix : (ix,iy)-(ix+1,iy)
  for (let iy = 0; iy < H; iy += 1) {
    const y = ys[iy];
    for (let ix = 0; ix + 1 < W; ix += 1) {
      const x1 = xs[ix];
      const x2 = xs[ix + 1];
      for (const o of obstacles) {
        if (y > o.t && y < o.b && x2 > o.l && x1 < o.r) { hBlocked[iy * W + ix] = 1; break; }
      }
    }
  }
  const vBlocked = new Uint8Array(W * H); // index iy*W+ix : (ix,iy)-(ix,iy+1)
  for (let iy = 0; iy + 1 < H; iy += 1) {
    const y1 = ys[iy];
    const y2 = ys[iy + 1];
    for (let ix = 0; ix < W; ix += 1) {
      const x = xs[ix];
      for (const o of obstacles) {
        if (x > o.l && x < o.r && y2 > o.t && y1 < o.b) { vBlocked[iy * W + ix] = 1; break; }
      }
    }
  }

  const out = new Map();
  for (const edge of edges) {
    const fn = nodeById.get(edge.from.node);
    const tn = nodeById.get(edge.to.node);
    if (!fn || !tn) continue;
    const fp = (fn.pins ?? []).find((p) => p.dir === "out" && p.name === edge.from.port);
    const tp = (tn.pins ?? []).find((p) => p.dir === "in" && p.name === edge.to.port);
    if (!fp || !tp) continue;
    const p1 = { x: fn.x + fp.x, y: fn.y + fp.y };
    const p2 = { x: tn.x + tp.x, y: tn.y + tp.y };
    const s1 = { x: p1.x + fp.nx * ROUTE_STUB, y: p1.y + fp.ny * ROUTE_STUB };
    const s2 = { x: p2.x + tp.nx * ROUTE_STUB, y: p2.y + tp.ny * ROUTE_STUB };
    const d0 = SIDE_DIR[fp.side] ?? 0;
    const dGoal = oppositeDir(SIDE_DIR[tp.side] ?? 1);
    const route = routeOne({ xs, ys, W, H, blockedPoint, hBlocked, vBlocked, p1, p2, s1, s2, d0, dGoal });
    const labelPoint = route && (edge.variant === "branch" || edge.variant === "loop") ? chooseLabelPoint(route.points, edge.variant) : null;
    out.set(edge.id, route ? { points: route.points, length: route.length, labelPoint } : null);
  }
  return out;
}

function routeOne({ xs, ys, W, H, blockedPoint, hBlocked, vBlocked, p1, p2, s1, s2, d0, dGoal }) {
  const six = indexOfClose(xs, s1.x);
  const siy = indexOfClose(ys, s1.y);
  const gix = indexOfClose(xs, s2.x);
  const giy = indexOfClose(ys, s2.y);
  if (six < 0 || siy < 0 || gix < 0 || giy < 0) return fallbackRoute(p1, p2, s1, s2);
  const startState = (siy * W + six) * 4 + d0;
  const goalState = (giy * W + gix) * 4 + dGoal;
  const totalStates = W * H * 4;
  const dist = new Float64Array(totalStates).fill(Infinity);
  const prev = new Int32Array(totalStates).fill(-1);
  const heap = new MinHeap((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  dist[startState] = 0;
  heap.push([0, startState]);
  let found = false;
  while (heap.size > 0) {
    const [cost, state] = heap.pop();
    if (cost !== dist[state]) continue;
    if (state === goalState) { found = true; break; }
    const dir = state & 3;
    const cell = state >> 2;
    const iy = Math.floor(cell / W);
    const ix = cell - iy * W;
    for (let nd = 0; nd < 4; nd += 1) {
      if (nd === oppositeDir(dir)) continue;
      const v = DIR_VEC[nd];
      const nx = ix + v.dx;
      const ny = iy + v.dy;
      if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
      if (blockedPoint[ny * W + nx]) continue;
      let blocked;
      if (nd === 0) blocked = hBlocked[iy * W + ix];
      else if (nd === 1) blocked = hBlocked[iy * W + (ix - 1)];
      else if (nd === 2) blocked = vBlocked[iy * W + ix];
      else blocked = vBlocked[(iy - 1) * W + ix];
      if (blocked) continue;
      const length = Math.abs(xs[nx] - xs[ix]) + Math.abs(ys[ny] - ys[iy]);
      const turn = nd === dir ? 0 : ROUTE_BEND_COST;
      const nextState = (ny * W + nx) * 4 + nd;
      const nc = cost + length + turn;
      if (nc < dist[nextState] - 1e-9) {
        dist[nextState] = nc;
        prev[nextState] = state;
        heap.push([nc, nextState]);
      }
    }
  }
  if (!found) return fallbackRoute(p1, p2, s1, s2);
  const states = [];
  for (let s = goalState; s !== -1; s = prev[s]) {
    states.push(s);
    if (s === startState) break;
  }
  states.reverse();
  const points = [{ x: p1.x, y: p1.y }];
  // 第一个点是 stub 起点 s1，随后是网格途经点。跳过与 p1 重合的。
  for (const s of states) {
    const cell = s >> 2;
    const iy = Math.floor(cell / W);
    const ix = cell - iy * W;
    points.push({ x: xs[ix], y: ys[iy] });
  }
  points.push({ x: p2.x, y: p2.y });
  const simple = simplify(points);
  // 统计长度
  let length = 0;
  for (let i = 1; i < simple.length; i += 1) length += Math.abs(simple[i].x - simple[i - 1].x) + Math.abs(simple[i].y - simple[i - 1].y);
  return { points: simple, length: round2(length) };
}

function fallbackRoute(p1, p2, s1, s2) {
  // 兜底：竖直/水平各走一段的简单折线（保证仍是正交、有限）。
  const points = simplify([p1, s1, { x: s1.x, y: s2.y }, s2, p2]);
  let length = 0;
  for (let i = 1; i < points.length; i += 1) length += Math.abs(points[i].x - points[i - 1].x) + Math.abs(points[i].y - points[i - 1].y);
  return { points, length: round2(length) };
}

function simplify(points) {
  const dedup = [];
  for (const p of points) {
    const last = dedup[dedup.length - 1];
    if (!last || Math.abs(last.x - p.x) > 0.001 || Math.abs(last.y - p.y) > 0.001) dedup.push({ x: p.x, y: p.y });
  }
  const out = [];
  for (const p of dedup) {
    while (out.length >= 2) {
      const a = out[out.length - 2];
      const b = out[out.length - 1];
      const collinear = (Math.abs(a.x - b.x) < 0.001 && Math.abs(b.x - p.x) < 0.001) || (Math.abs(a.y - b.y) < 0.001 && Math.abs(b.y - p.y) < 0.001);
      if (!collinear) break;
      out.pop();
    }
    out.push(p);
  }
  return out;
}

function chooseLabelPoint(points, variant) {
  const segs = [];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    segs.push({ i, a, b, len });
  }
  if (segs.length === 0) return { x: points[0].x, y: points[0].y };
  let chosen = null;
  if (variant === "branch") {
    for (const s of segs) {
      if (s.i <= 1) continue;
      if (s.len >= 44) { chosen = s; break; }
    }
  }
  if (!chosen) chosen = segs.reduce((best, s) => (s.len > best.len ? s : best), segs[0]);
  const mid = 0.5;
  return { x: round2(chosen.a.x + (chosen.b.x - chosen.a.x) * mid), y: round2(chosen.a.y + (chosen.b.y - chosen.a.y) * mid) };
}

/** 客户端/测试用：把正交折线点转成带圆角的 SVG path。 */
export function roundedOrthoPath(points, radius = 8) {
  if (!Array.isArray(points) || points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1];
    const cur = points[i];
    const next = points[i + 1];
    const v1 = { x: cur.x - prev.x, y: cur.y - prev.y };
    const v2 = { x: next.x - cur.x, y: next.y - cur.y };
    const len1 = Math.abs(v1.x) + Math.abs(v1.y);
    const len2 = Math.abs(v2.x) + Math.abs(v2.y);
    const r = Math.min(radius, len1 / 2, len2 / 2);
    if (r <= 0.5) { d += ` L ${cur.x} ${cur.y}`; continue; }
    // 浮点残差（引脚坐标可能带 1e-15 量级的非零 y）：必须按「几乎为 0」判水平/竖直，
    // 否则会把该轴上的微小残差当成方向，p2 朝错误一侧偏 r，Q 曲线会先越角再折回（看起来像高次函数）。
    const EPS = 1e-6;
    const s1x = Math.abs(v1.x) < EPS ? 0 : Math.sign(v1.x);
    const s1y = Math.abs(v1.y) < EPS ? 0 : Math.sign(v1.y);
    const s2x = Math.abs(v2.x) < EPS ? 0 : Math.sign(v2.x);
    const s2y = Math.abs(v2.y) < EPS ? 0 : Math.sign(v2.y);
    const p1 = { x: cur.x - s1x * r, y: cur.y - s1y * r };
    const p2 = { x: cur.x + s2x * r, y: cur.y + s2y * r };
    d += ` L ${p1.x} ${p1.y} Q ${cur.x} ${cur.y} ${p2.x} ${p2.y}`;
    if (i === points.length - 2) {
      // 最后一个转角后的直线由下面统一追加
    }
  }
  const last = points[points.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

export const __routingInternals = Object.freeze({ simplify, oppositeDir, SIDE_DIR, MIN_FALLBACK });
