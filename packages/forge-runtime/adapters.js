// 适配器（P2：先覆盖 subagent 与 human_gate；tool/http 适配器留给 P3，但接口对用户自定义适配器开放）。
// 适配器契约：{ name?, canHandle(node), execute(node, input, ctx) → output, cancel(token?) }。
// 运行时绝不自己调模型 / 起子进程；subagent 适配器把这件事交给注入的 runner。

export const ADAPTER_KIND_BY_IMPL = Object.freeze({
  subagent: "subagent",
  tool: "tool",
  http: "http",
  human_gate: "human_gate",
  gate: "human_gate"
});

export const ADAPTER_KIND_BY_NODE_KIND = Object.freeze({
  llm: "subagent",
  tool: "tool",
  http: "http",
  human_gate: "human_gate"
});

/** 系统内置、不需要外部适配器的节点种类/impl。 */
export function isSystemNode(node) {
  if (!node) return false;
  if (node.kind === "join" || node.kind === "branch" || node.kind === "loop") return true;
  if (node.impl === "user_input" || node.impl === "output") return true;
  return false;
}

export function recommendedAdapterKind(node) {
  if (!node) return null;
  if (node.kind === "human_gate") return "human_gate";
  if (node.kind === "atom") {
    if (node.impl === "user_input" || node.impl === "output") return "runtime";
    return ADAPTER_KIND_BY_IMPL[node.impl] ?? (node.impl ? node.impl : null);
  }
  return ADAPTER_KIND_BY_NODE_KIND[node.kind] ?? ADAPTER_KIND_BY_IMPL[node.impl] ?? null;
}

/**
 * 规范化适配器集合：接受数组、Map 或 {name: adapter} 对象。
 * 保留用户提供的顺序（同一节点多个可处理时先到先得）；每个必须是对象且 canHandle/execute 为函数。
 */
export function normalizeAdapters(adapters) {
  let list = [];
  if (Array.isArray(adapters)) list = adapters.slice();
  else if (adapters instanceof Map) list = [...adapters.values()];
  else if (adapters && typeof adapters === "object") list = Object.values(adapters);
  const out = [];
  for (const [i, a] of list.entries()) {
    if (!a || typeof a.canHandle !== "function" || typeof a.execute !== "function") {
      throw new TypeError(`adapters[${i}] 不满足适配器契约：需要 canHandle(node) 与 execute(node, input, ctx)`);
    }
    out.push(a);
  }
  return out;
}

/** 找到第一个能处理该节点的适配器；找不到返回 null。 */
export function resolveAdapter(node, adapters) {
  for (const a of adapters) {
    let ok = false;
    try {
      ok = a.canHandle(node) === true;
    } catch {
      ok = false;
    }
    if (ok) return a;
  }
  return null;
}

/**
 * subagent 适配器工厂：把「调用子代理」交给注入的 runner。
 * @param {{ run: (node, input, ctx) => any|Promise<any>, cancel?: (token, ctx) => void, name?: string }} options
 */
export function createSubagentAdapter({ run, cancel, name = "subagent" } = {}) {
  if (typeof run !== "function") throw new TypeError("createSubagentAdapter: 需要 run(node, input, ctx) 函数");
  return {
    name,
    canHandle(node) {
      return node?.impl === "subagent" || node?.kind === "llm" || node?.kind === "subagent";
    },
    async execute(node, input, ctx) {
      const result = await run(node, input, ctx);
      return result === undefined ? {} : result;
    },
    cancel(token, ctx) {
      if (typeof cancel === "function") cancel(token, ctx);
    }
  };
}

/**
 * tool 适配器工厂（P3 的完整 tool 适配器先用这个最小版本；P2 只把接口留在契约里）。
 */
export function createToolAdapter({ run, cancel, name = "tool" } = {}) {
  if (typeof run !== "function") throw new TypeError("createToolAdapter: 需要 run(node, input, ctx) 函数");
  return {
    name,
    canHandle(node) {
      return node?.impl === "tool" || node?.kind === "tool";
    },
    async execute(node, input, ctx) {
      const result = await run(node, input, ctx);
      return result === undefined ? {} : result;
    },
    cancel(token, ctx) {
      if (typeof cancel === "function") cancel(token, ctx);
    }
  };
}

/**
 * human_gate 适配器（P2 内置）：execute 通过 ctx.requestHumanGate(node, input) 进入等待，
 * 直到外部调用 runtime.resumeGate(runId, { eventId, data }) 为止。
 */
export function createHumanGateAdapter({ name = "human_gate" } = {}) {
  return {
    name,
    canHandle(node) {
      return node?.kind === "human_gate" || node?.impl === "human_gate";
    },
    async execute(node, input, ctx) {
      const data = await ctx.requestHumanGate(node, input);
      return data && typeof data === "object" && !Array.isArray(data) ? data : { value: data };
    },
    cancel() {
      // 取消由运行时通过 gate waiter 的 reject 完成
    }
  };
}
