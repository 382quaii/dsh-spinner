// forge-runtime 调度器（P2）：next(state, ir) 是纯函数——不读时钟、不读随机、不写 state/ir。
// 输入顺序无关：节点按 id 排序，边按规范化 key 排序，因此把 IR 的 nodes/edges 打乱后结果相同。
// 负责：就绪判定、并行就绪集合、join 策略、单环推进（body / 反馈 / 终止）、静态阻断节点。

import { evaluateCondition } from "./expr.js";

export const RUNTIME_NODE_SYSTEM_IMPLS = Object.freeze(["user_input", "output"]);

export function isOutputNode(node) {
  return node?.isOutput === true || node?.impl === "output";
}

export function sortedNodes(ir) {
  return [...(ir.nodes ?? [])].filter((n) => n && typeof n.id === "string").sort((a, b) => a.id.localeCompare(b.id));
}

function edgeSortKey(e) {
  return `${e.from?.node}.${e.from?.port}->${e.to?.node}.${e.to?.port}#${e.id ?? ""}`;
}

export function sortedEdges(ir) {
  return [...(ir.edges ?? [])].filter((e) => e && e.from && e.to).sort((a, b) => edgeSortKey(a).localeCompare(edgeSortKey(b)));
}

/**
 * 静态解析循环：定义（loops[]）+ body 节点集合。
 * body = 从 controller 的 body 端口沿边可达的节点（遇到 controller 本身停止，即回边处）。
 */
export function buildLoopInfo(ir) {
  const map = new Map();
  const controllers = sortedNodes(ir).filter((n) => n.kind === "loop");
  const edges = sortedEdges(ir);
  for (const node of controllers) {
    const def = (ir.loops ?? []).find((l) => l.controller === node.id);
    map.set(node.id, { controller: node.id, id: def?.id ?? node.id, def: def ?? null, body: bodyNodesFor(node.id, edges, ir) });
  }
  return map;
}

function bodyNodesFor(controllerId, edges, ir) {
  const ids = new Set((ir.nodes ?? []).map((n) => n.id));
  const start = edges.filter((e) => e.from.node === controllerId && e.from.port === "body" && ids.has(e.to.node)).map((e) => e.to.node);
  const body = new Set();
  const queue = [...start];
  while (queue.length > 0) {
    const id = queue.shift();
    if (id === controllerId || body.has(id)) continue;
    body.add(id);
    for (const e of edges) {
      if (e.from.node === id && e.to.node !== controllerId && ids.has(e.to.node)) queue.push(e.to.node);
    }
  }
  return body;
}

function buildIndex(ir) {
  const nodes = new Map((ir.nodes ?? []).map((n) => [n.id, n]));
  const incoming = new Map();
  const outgoing = new Map();
  for (const n of ir.nodes ?? []) {
    incoming.set(n.id, []);
    outgoing.set(n.id, []);
  }
  const edges = sortedEdges(ir);
  for (const e of edges) {
    if (!incoming.has(e.to.node) || !outgoing.has(e.from.node)) continue;
    incoming.get(e.to.node).push(e);
    outgoing.get(e.from.node).push(e);
  }
  return { nodes, incoming, outgoing, edges };
}

/** 解析 join 策略字符串（all / any / quorum(n) / nth / nth(n)）。默认 all。 */
export function parseJoinStrategy(raw) {
  const s = typeof raw === "string" && raw.trim() ? raw.trim() : "all";
  if (s === "all" || s === "any" || s === "nth") return { kind: s === "nth" ? "quorum" : s, need: s === "nth" ? 1 : s === "any" ? 1 : Infinity };
  const q = /^quorum\(\s*(\d+)\s*\)$/.exec(s);
  if (q) return { kind: "quorum", need: Number(q[1]) };
  const nth = /^nth\(\s*(\d+)\s*\)$/.exec(s);
  if (nth) return { kind: "quorum", need: Number(nth[1]) };
  return { kind: "all", need: Infinity };
}

function joinStrategyOf(ir, node) {
  const raw = node.join?.strategy ?? node.strategy ?? (ir.joins ?? []).find((j) => j && (j.node === node.id || j.id === node.id))?.strategy;
  return parseJoinStrategy(raw);
}

/** 某条边从源节点看当前是否已送达/尚未决定/永久 inactive。 */
function signalForEdge(edge, state, index) {
  const src = state.nodes[edge.from.node];
  if (!src) return { status: "inactive" };
  const def = index.nodes.get(edge.from.node);
  if (!def) return { status: "inactive" };
  if (src.state === "completed") {
    if (def.kind === "branch") {
      return src.selectedPort === edge.from.port ? { status: "active", value: true } : { status: "inactive" };
    }
    if (def.kind === "loop") {
      if (src.output && Object.hasOwn(src.output, edge.from.port)) return { status: "active", value: src.output[edge.from.port] };
      return { status: "inactive" };
    }
    return { status: "active", value: src.output === undefined || src.output === null ? undefined : src.output[edge.from.port] };
  }
  if (def.kind === "loop" && src.state === "running") {
    const loop = state.loops?.[edge.from.node];
    if (loop && loop.phase === "running") {
      if (edge.from.port === "body") return { status: "active", value: loop.bodyValue };
      if (edge.from.port === "done") return { status: "pending" };
    }
    return { status: "pending" };
  }
  if (src.state === "failed" || src.state === "skipped" || src.state === "cancelled") return { status: "inactive" };
  return { status: "pending" };
}

/**
 * 收集一个普通节点当前的输入（只基于已 active 的入边；未到的边不出现）。
 * 返回 { inputs, active, pending, inactive, inactiveEdges }。
 */
export function nodeInputs(state, ir, nodeId, index = buildIndex(ir)) {
  const inputs = {};
  let active = 0;
  let pending = 0;
  let inactive = 0;
  const inactiveEdges = [];
  for (const e of index.incoming.get(nodeId) ?? []) {
    if (e.kind === "back-edge") continue; // 回边由 loop 控制器消费，不作为普通输入
    const sig = signalForEdge(e, state, index);
    if (sig.status === "active") {
      active += 1;
      inputs[e.to.port] = sig.value;
    } else if (sig.status === "pending") {
      pending += 1;
    } else {
      inactive += 1;
      inactiveEdges.push(e.id ?? edgeSortKey(e));
    }
  }
  return { inputs, active, pending, inactive, inactiveEdges };
}

function loopFeedback(controllerId, state, index) {
  const backEdges = (index.incoming.get(controllerId) ?? []).filter((e) => e.kind === "back-edge");
  for (const e of backEdges) {
    const src = state.nodes[e.from.node];
    if (src && src.state === "completed") return { edge: e, output: src.output };
  }
  return null;
}

function computeBodyValue(node, entry) {
  const inputProps = Object.keys(node?.schema?.input?.properties ?? {});
  const keys = Object.keys(entry ?? {});
  if (keys.length === 1) return entry[keys[0]];
  if (inputProps.length === 1) return entry[inputProps[0]];
  return { ...(entry ?? {}) };
}

/**
 * 下一个调度决策（纯函数）。
 * @returns {{ ready: string[], loopActions: object[], blocked: string[], running: string[], waiting: string[], complete: boolean }}
 */
export function next(state, ir) {
  const index = buildIndex(ir);
  const loops = buildLoopInfo(ir);
  const ready = [];
  const loopActions = [];
  const blocked = [];
  const running = [];
  const waiting = [];

  if (!state || state.status !== "running") {
    for (const node of sortedNodes(ir)) {
      const ns = state?.nodes?.[node.id];
      if (ns?.state === "running") running.push(node.id);
      else if (ns?.state === "waiting") waiting.push(node.id);
    }
    return { ready, loopActions, blocked, running, waiting, complete: state?.status === "completed" };
  }

  for (const node of sortedNodes(ir)) {
    const ns = state.nodes[node.id] ?? { state: "idle" };
    // 循环控制器由 loops 状态机驱动：它自身的 node.state 在环运行期间是 "running"，
    // 所以必须在通用 running 分支之前处理。
    if (node.kind === "loop") {
      if (ns.state === "completed" || ns.state === "failed" || ns.state === "cancelled" || ns.state === "skipped") continue;
      const info = loops.get(node.id);
      const loopState = state.loops?.[node.id];
      if (!loopState || loopState.phase === "idle") {
        const incoming = (index.incoming.get(node.id) ?? []).filter((e) => e.kind !== "back-edge");
        if (incoming.length === 0) {
          loopActions.push({ type: "loop-start", loopId: info?.id ?? node.id, controller: node.id, iteration: 1, entry: {} });
          continue;
        }
        let pending = 0;
        let inactive = 0;
        const entry = {};
        for (const e of incoming) {
          const sig = signalForEdge(e, state, index);
          if (sig.status === "active") entry[e.to.port] = sig.value;
          else if (sig.status === "pending") pending += 1;
          else inactive += 1;
        }
        if (inactive > 0) {
          blocked.push(node.id);
        } else if (pending === 0) {
          loopActions.push({ type: "loop-start", loopId: info?.id ?? node.id, controller: node.id, iteration: 1, entry });
        }
        continue;
      }
      if (loopState.phase === "running") {
        const fb = loopFeedback(node.id, state, index);
        if (!fb) continue;
        const def = info?.def;
        if (!def) continue;
        const scope = { ...(loopState.entry ?? {}), ...(fb.output && typeof fb.output === "object" && !Array.isArray(fb.output) ? fb.output : {}), feedback: fb.output, iteration: loopState.iteration };
        const termination = typeof def.termination === "string" ? def.termination : def.termination?.expression;
        const terminated = evaluateCondition(termination, scope);
        if (terminated) {
          loopActions.push({ type: "loop-finish", loopId: def.id, controller: node.id, iteration: loopState.iteration, feedback: fb.output });
        } else if (Number.isInteger(def.maxIterations) && def.maxIterations >= 1 && loopState.iteration >= def.maxIterations) {
          loopActions.push({ type: "loop-max-iterations", loopId: def.id, controller: node.id, iteration: loopState.iteration });
        } else {
          loopActions.push({ type: "loop-next", loopId: def.id, controller: node.id, iteration: loopState.iteration + 1 });
        }
      }
      continue;
    }
    if (ns.state === "running") {
      running.push(node.id);
      continue;
    }
    if (ns.state === "waiting") {
      waiting.push(node.id);
      continue;
    }
    if (ns.state !== "idle") continue;

    const incoming = index.incoming.get(node.id) ?? [];
    if (incoming.length === 0) {
      ready.push(node.id);
      continue;
    }
    for (const e of incoming) {
      if (e.kind === "back-edge") continue;
    }
    const normalIncoming = incoming.filter((e) => e.kind !== "back-edge");
    if (normalIncoming.length === 0) {
      ready.push(node.id);
      continue;
    }
    const collected = nodeInputs(state, ir, node.id, index);
    if (node.kind === "join") {
      const strat = joinStrategyOf(ir, node);
      if (strat.kind === "all") {
        if (collected.inactive > 0) blocked.push(node.id);
        else if (collected.pending === 0 && collected.active === normalIncoming.length) ready.push(node.id);
      } else if (strat.kind === "any") {
        if (collected.active >= 1) ready.push(node.id);
        else if (collected.inactive >= normalIncoming.length) blocked.push(node.id);
      } else {
        // quorum(n) / nth(n)
        if (collected.active >= strat.need) ready.push(node.id);
        else if (collected.active + collected.pending < strat.need) blocked.push(node.id);
      }
      continue;
    }
    // 普通节点（atom / branch / human_gate）：所有入边都必须 active
    if (collected.pending === 0 && collected.inactive === 0 && collected.active === normalIncoming.length) ready.push(node.id);
    else if (collected.inactive > 0) blocked.push(node.id);
  }

  const activeLoop = Object.values(state.loops ?? {}).some((l) => l && l.phase === "running");
  const outputDone = sortedNodes(ir).some((n) => isOutputNode(n) && state.nodes[n.id]?.state === "completed");
  // org 返工超限升级的人工裁决等待中：不算完成（直到 resumeGate 解除）
  const orgWaiting = state.org?.escalation?.status === "waiting";
  const complete = state.status === "running" && ready.length === 0 && loopActions.length === 0 && running.length === 0 && waiting.length === 0 && !activeLoop && outputDone && !orgWaiting;
  return { ready, loopActions, blocked, running, waiting, complete };
}
