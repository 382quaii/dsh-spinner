// runState（P2）：状态构造、快照/恢复与预算账本的纯数据部分。
// 状态只含可 JSON 序列化的数据（不含 Promise/函数/时钟），可直接作为 checkpoint 持久化。

import { sortedNodes } from "./scheduler.js";

export const TERMINAL_STATUSES = Object.freeze(["completed", "failed", "stopped", "budget-exhausted"]);

export function isTerminal(status) {
  return TERMINAL_STATUSES.includes(status);
}

export class RuntimeError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = "RuntimeError";
    this.code = code;
    Object.assign(this, extra);
  }
}

export function resolveBudget(ir, options = {}) {
  const base = ir?.contract?.budget ?? {};
  const override = options.budget && typeof options.budget === "object" ? options.budget : {};
  const lease = options.lease && typeof options.lease === "object" ? options.lease : {};
  const num = (...vals) => {
    for (const v of vals) if (v !== undefined && v !== null) return Number(v);
    return undefined;
  };
  return {
    tokens: num(override.tokens, lease.tokens, base.tokens) ?? 0,
    cost: num(override.cost, lease.cost, base.cost) ?? 0,
    wallMs: num(override.wallMs, lease.wallMs, base.wallMs) ?? 0,
    concurrency: Math.max(1, Math.floor(num(override.concurrency, lease.concurrency, 4)))
  };
}

export function createInitialState(ir, { runId, budget, startedAt }) {
  const nodes = {};
  for (const node of sortedNodes(ir)) {
    nodes[node.id] = { state: "idle" };
  }
  return {
    runId,
    formatVersion: 1,
    status: "running",
    startedAt,
    finishedAt: null,
    activeMs: 0,
    nodes,
    loops: {},
    usage: { total: { tokens: 0, cost: 0, calls: 0 }, loops: {}, nodes: {} },
    budget: { ...budget },
    iteration: 0,
    reason: null,
    error: null
  };
}

export function cloneState(state) {
  return structuredClone(state);
}

export function nowMs(clock) {
  try {
    const v = typeof clock === "function" ? clock() : Date.now();
    return Number.isFinite(v) ? v : Date.now();
  } catch {
    return Date.now();
  }
}
