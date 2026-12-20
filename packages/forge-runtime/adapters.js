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
/**
 * Worker 会话池（P6）：让多个节点复用同一个「工人会话」（例如 builder / reviewer / researcher）。
 * 会话对象由调用方的 create(key, node, ctx) 构造（通常包装一个 DSH subagent 会话 / 连续对话句柄）；
 * 同一个 key 只 create 一次，之后 get 返回同一实例。并发控制 / 取消语义由会话实现负责。
 */
export function createWorkerSessionPool({ create } = {}) {
  if (typeof create !== "function") throw new TypeError("createWorkerSessionPool: 需要 create(key, node, ctx) 函数");
  const sessions = new Map();
  return {
    get(key, node, ctx) {
      if (!sessions.has(key)) sessions.set(key, create(key, node, ctx));
      return sessions.get(key);
    },
    has: (key) => sessions.has(key),
    keys: () => [...sessions.keys()],
    size: () => sessions.size,
    delete: (key) => sessions.delete(key),
    clear: () => sessions.clear()
  };
}

/** 解析节点的 worker/session key：显式 sessionKey(node,ctx) 优先，其次 node.sessionKey / node.worker / node.params.* / node.role。 */
export function resolveWorkerSessionKey(node, ctx, sessionKey) {
  try {
    if (typeof sessionKey === "function") {
      const k = sessionKey(node, ctx);
      if (typeof k === "string" && k) return k;
    }
  } catch {
    // 回调异常按未指定 key 处理
  }
  const candidates = [node?.sessionKey, node?.worker, node?.params?.sessionKey, node?.params?.worker, node?.role];
  for (const c of candidates) if (typeof c === "string" && c.trim().length > 0) return c.trim();
  return null;
}

export function createSubagentAdapter({ run, cancel, name = "subagent", sessions, sessionKey } = {}) {
  if (typeof run !== "function") throw new TypeError("createSubagentAdapter: 需要 run(node, input, ctx) 函数");
  if (sessions !== undefined && (typeof sessions?.get !== "function" || typeof sessions?.has !== "function")) {
    throw new TypeError("createSubagentAdapter: sessions 需要是 createWorkerSessionPool 返回的会话池");
  }
  return {
    name,
    canHandle(node) {
      return node?.impl === "subagent" || node?.kind === "llm" || node?.kind === "subagent";
    },
    async execute(node, input, ctx) {
      let execCtx = ctx;
      if (sessions) {
        const key = resolveWorkerSessionKey(node, ctx, sessionKey);
        if (key) {
          if (typeof sessions.acquire === "function") {
            // A3：持久化 + 同 key FIFO 排队的 Worker 管理器：整次 run 在独占租约里执行。
            return await sessions.acquire(key, node, ctx, async (session) => {
              const leasedCtx = { ...ctx, workerKey: key, workerSession: session };
              const result = await run(node, input, leasedCtx);
              return result === undefined ? {} : result;
            });
          }
          execCtx = { ...ctx, workerKey: key, workerSession: sessions.get(key, node, ctx) };
        }
      }
      const result = await run(node, input, execCtx);
      return result === undefined ? {} : result;
    },
    cancel(token, ctx) {
      if (typeof cancel === "function") cancel(token, ctx);
    }
  };
}

function adapterError(code, message, extra = {}) {
  const e = new Error(message);
  e.code = code;
  Object.assign(e, extra);
  return e;
}

function canHandleSafely(fn, node) {
  try {
    return fn(node) === true;
  } catch {
    return false;
  }
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** 从节点声明里解析要调用的工具名：node.tool / node.toolName / node.params.tool / node.params.name。 */
export function resolveToolName(node) {
  const candidates = [node?.tool, node?.toolName, node?.params?.tool, node?.params?.name];
  for (const c of candidates) if (typeof c === "string" && c.trim().length > 0) return c.trim();
  return null;
}

/**
 * tool 适配器（P3 完整版）：把节点调用委托给注入的 DSH 工具执行函数。
 *   createToolAdapter({ invoke: async (toolName, args, ctx) => result })
 * 兼容旧的最小工厂：createToolAdapter({ run: async (node, input, ctx) => result })。
 * 工具名：node.tool / node.toolName / node.params.tool / node.params.name；调用参数：node.toolArgs / node.arguments，否则整个 input。
 * 取消：运行时 abort ctx.signal / 调用本适配器 cancel(token, ctx)（会转发给注入的 cancel）。真实的 DSH 工具调用实现负责响应 ctx.signal。
 */
export function createToolAdapter({ invoke, run, cancel, canHandle, name = "tool" } = {}) {
  const invokeFn = typeof invoke === "function" ? invoke : null;
  const runFn = typeof run === "function" ? run : null;
  if (!invokeFn && !runFn) throw new TypeError("createToolAdapter: 需要 invoke(toolName, args, ctx) 或 run(node, input, ctx) 函数");
  const defaultMatch = (node) => node?.impl === "tool" || node?.kind === "tool";
  const match = typeof canHandle === "function" ? canHandle : defaultMatch;
  return {
    name,
    canHandle(node) {
      return canHandleSafely(match, node);
    },
    async execute(node, input, ctx) {
      if (runFn && !invokeFn) {
        // 旧式：run(node, input, ctx)
        const result = await runFn(node, input, ctx);
        return result === undefined ? {} : result;
      }
      const toolName = resolveToolName(node);
      if (!toolName) {
        throw adapterError("TOOL_NAME_MISSING", `tool 节点 ${node?.id ?? "?"} 缺少工具名：请在 node.tool / node.toolName / node.params.tool 中声明`);
      }
      const args = node?.toolArgs !== undefined ? node.toolArgs : node?.arguments !== undefined ? node.arguments : input ?? {};
      const result = await invokeFn(toolName, args, { ...(ctx ?? {}), node, input, signal: ctx?.signal, token: ctx?.token });
      return result === undefined ? {} : result;
    },
    cancel(token, ctx) {
      if (typeof cancel === "function") cancel(token, ctx);
    }
  };
}

function getInput(input, key) {
  if (!isPlainObject(input)) return undefined;
  return input[key];
}

function interpolateUrl(template, input) {
  return String(template).replace(/\{\{\s*([A-Za-z0-9_][A-Za-z0-9_.-]*)\s*\}\}/g, (_m, key) => {
    const val = getInput(input, key);
    return encodeURIComponent(val === undefined || val === null ? "" : String(val));
  });
}

function headersToObject(headers) {
  const out = {};
  if (!headers) return out;
  if (typeof headers.forEach === "function") {
    headers.forEach((value, key) => {
      out[String(key).toLowerCase()] = String(value);
    });
    return out;
  }
  if (typeof headers === "object") {
    for (const [k, v] of Object.entries(headers)) if (v !== undefined) out[k.toLowerCase()] = String(v);
  }
  return out;
}

function pickHttpConfig(node) {
  if (isPlainObject(node?.http)) return node.http;
  if (isPlainObject(node?.request)) return node.request;
  if (isPlainObject(node?.config?.http)) return node.config.http;
  return {};
}

/**
 * http 适配器（P3 完整版）：用注入的 fetchImpl（默认 globalThis.fetch）发请求；网络只在 execute 时发生。
 *
 * 每节点配置：node.http（或 node.request）= {
 *   method?: "GET"|"POST"|...（默认 GET）,
 *   url: string（必填；可为 {{输入端口}} 模板，替换时 URL 编码）,
 *   query?: { key: value | value[] }（或 queryFrom?: "<输入端口>"，取该输入对象）,
 *   headers?: { ... },
 *   bodyFrom?: "<输入端口>"（取该输入作 body）| body?: 任意 JSON 值（对象会自动 JSON 序列化并补 content-type）,
 *   responseType?: "auto"|"json"|"text"（默认 auto：content-type 含 json 或可解析 JSON 时给 body 对象 + json 字段，否则文本）,
 *   throwOnError?: boolean（默认 true：非 2xx 抛 HTTP_ERROR，带 status/response）,
 *   redirect?: RequestRedirect
 * }
 * 返回（节点输出对象）：{ status, ok, headers, body, json? , text? }。
 * 取消：ctx.signal 透传给 fetch（运行时 stop / timeout / 预算耗尽 abort 它）；不额外缓存或重试。
 * 错误码：HTTP_FETCH_UNAVAILABLE / HTTP_URL_MISSING / HTTP_URL_INVALID / HTTP_NETWORK / HTTP_ERROR / HTTP_INVALID_JSON / HTTP_BODY_READ_FAILED。
 */
export function createHttpAdapter({ fetchImpl, fetch: fetchOption, name = "http", canHandle, defaultHeaders, throwOnError = true } = {}) {
  const doFetch = typeof fetchImpl === "function" ? fetchImpl : typeof fetchOption === "function" ? fetchOption : typeof globalThis.fetch === "function" ? (...args) => globalThis.fetch(...args) : null;
  const defaultMatch = (node) => node?.impl === "http" || node?.kind === "http" || isPlainObject(node?.http);
  const match = typeof canHandle === "function" ? canHandle : defaultMatch;
  return {
    name,
    canHandle(node) {
      return canHandleSafely(match, node);
    },
    async execute(node, input, ctx) {
      const cfg = pickHttpConfig(node);
      if (!doFetch) throw adapterError("HTTP_FETCH_UNAVAILABLE", "当前环境没有可用的 fetch：请通过 createHttpAdapter({ fetchImpl }) 注入");
      let rawUrl = cfg.url;
      if ((typeof rawUrl !== "string" || rawUrl.trim() === "") && typeof input?.url === "string") rawUrl = input.url;
      if (typeof rawUrl !== "string" || rawUrl.trim() === "") throw adapterError("HTTP_URL_MISSING", `http 节点 ${node?.id ?? "?"} 缺少 url（node.http.url 或输入 url）`);
      let url;
      try {
        url = new URL(interpolateUrl(rawUrl.trim(), input));
      } catch (e) {
        throw adapterError("HTTP_URL_INVALID", `http 节点 ${node?.id ?? "?"} 的 url 不合法：${rawUrl}`);
      }
      const method = String(cfg.method ?? "GET").toUpperCase();
      const query = cfg.queryFrom ? getInput(input, cfg.queryFrom) : cfg.query;
      if (query !== undefined && query !== null) {
        if (!isPlainObject(query)) throw adapterError("HTTP_QUERY_INVALID", `http 节点 ${node?.id ?? "?"} 的 query 必须是对象`);
        for (const [k, v] of Object.entries(query)) {
          if (v === undefined || v === null) continue;
          const values = Array.isArray(v) ? v : [v];
          for (const item of values) {
            if (item === undefined || item === null) continue;
            url.searchParams.append(k, typeof item === "object" ? JSON.stringify(item) : String(item));
          }
        }
      }
      const headers = {};
      for (const [k, v] of Object.entries({ ...(defaultHeaders ?? {}), ...(cfg.headers ?? {}) })) {
        if (v !== undefined && v !== null) headers[k.toLowerCase()] = String(v);
      }
      let body;
      let bodyIsRaw = false;
      if (method !== "GET" && method !== "HEAD") {
        let raw;
        let hasRaw = false;
        if (typeof cfg.bodyFrom === "string" && cfg.bodyFrom.length > 0) {
          raw = getInput(input, cfg.bodyFrom);
          hasRaw = raw !== undefined;
        } else if (Object.hasOwn(cfg, "body")) {
          raw = cfg.body;
          hasRaw = raw !== undefined;
          bodyIsRaw = true;
        } else if (isPlainObject(input) && Object.hasOwn(input, "body")) {
          raw = input.body;
          hasRaw = raw !== undefined;
        }
        if (hasRaw) {
          if (typeof raw === "string" && bodyIsRaw) {
            body = raw;
          } else if (typeof raw === "string") {
            body = raw;
          } else {
            body = JSON.stringify(raw);
            if (!Object.hasOwn(headers, "content-type")) headers["content-type"] = "application/json";
          }
        }
      }
      if (!Object.hasOwn(headers, "accept")) headers.accept = cfg.responseType === "text" ? "text/plain" : "application/json";
      const init = { method, headers, ...(body !== undefined ? { body } : {}), ...(ctx?.signal ? { signal: ctx.signal } : {}), ...(cfg.redirect ? { redirect: cfg.redirect } : {}) };
      let res;
      try {
        res = await doFetch(url.toString(), init);
      } catch (e) {
        if (e?.name === "AbortError" || ctx?.signal?.aborted) throw adapterError("HTTP_ABORTED", "HTTP 请求被取消", { aborted: true });
        throw adapterError("HTTP_NETWORK", `HTTP 请求失败：${e?.message ?? e}`, { cause: e });
      }
      const status = Number(res?.status ?? 0);
      const ok = typeof res?.ok === "boolean" ? res.ok : status >= 200 && status < 300;
      const responseHeaders = headersToObject(res?.headers);
      let text = "";
      try {
        if (typeof res?.text === "function") text = await res.text();
        else if (typeof res?.body === "string") text = res.body;
      } catch (e) {
        throw adapterError("HTTP_BODY_READ_FAILED", `读取 HTTP 响应体失败：${e?.message ?? e}`);
      }
      const responseType = cfg.responseType ?? "auto";
      const contentType = responseHeaders["content-type"] ?? "";
      let parsedJson;
      let isJson = false;
      if (responseType !== "text" && text.trim() !== "") {
        if (responseType === "json" || responseType === "auto") {
          try {
            parsedJson = JSON.parse(text);
            isJson = true;
          } catch (e) {
            if (responseType === "json") throw adapterError("HTTP_INVALID_JSON", `HTTP 响应不是合法 JSON：${e?.message ?? e}`, { status });
          }
        }
      }
      void contentType;
      const result = { status, ok, headers: responseHeaders };
      if (isJson) {
        result.body = parsedJson;
        result.json = parsedJson;
      } else {
        result.body = text;
        result.text = text;
      }
      const shouldThrow = cfg.throwOnError !== undefined ? cfg.throwOnError === true : throwOnError === true;
      if (!ok && shouldThrow) throw adapterError("HTTP_ERROR", `HTTP ${status}：请求未成功`, { status, response: result, responseBody: result.body });
      return result;
    },
    cancel() {
      // fetch 的取消由 ctx.signal（运行时 token.cancel 触发 abort）完成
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
