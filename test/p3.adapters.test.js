// P3 · 完整 tool / http 适配器：工厂校验、参数/工具名解析、请求构造与响应解析、错误码、取消、运行时集成。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  createRuntime,
  createToolAdapter,
  createHttpAdapter,
  createSubagentAdapter,
  resolveToolName
} from "../packages/forge-runtime/index.js";
import { validateIR } from "../packages/core-contracts/validate.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(root, `fixtures/${name}.json`), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(predicate, { timeout = 3000, interval = 2, label = "condition" } = {}) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error(`waitFor 超时：${label}`);
    await sleep(interval);
  }
}

function fakeResponse({ status = 200, body = "", headers = {} } = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const map = {};
  for (const [k, v] of Object.entries(headers)) map[k.toLowerCase()] = String(v);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (k) => map[String(k).toLowerCase()] ?? null,
      forEach: (cb) => { for (const [k, v] of Object.entries(map)) cb(v, k); }
    },
    text: async () => text
  };
}
const ctxOf = (signal) => ({ signal, token: { nodeId: "n" } });

// ---------------------------------------------------------------------------
// tool adapter
// ---------------------------------------------------------------------------

test("createToolAdapter：没有 invoke/run 抛 TypeError；resolveToolName 按 tool / toolName / params.tool / params.name 解析", () => {
  assert.throws(() => createToolAdapter({}), TypeError);
  assert.throws(() => createToolAdapter(), TypeError);
  assert.equal(resolveToolName({ tool: "a", toolName: "b" }), "a");
  assert.equal(resolveToolName({ toolName: "b" }), "b");
  assert.equal(resolveToolName({ params: { tool: "c" } }), "c");
  assert.equal(resolveToolName({ params: { name: "d" } }), "d");
  assert.equal(resolveToolName({ params: { name: "  " } }), null);
  assert.equal(resolveToolName({}), null);
});

test("createToolAdapter：canHandle 默认只接 impl=tool / kind=tool；自定义 canHandle 生效且异常不外泄", () => {
  const a = createToolAdapter({ invoke: async () => ({}) });
  assert.equal(a.name, "tool");
  assert.equal(a.canHandle({ impl: "tool" }), true);
  assert.equal(a.canHandle({ kind: "tool" }), true);
  assert.equal(a.canHandle({ impl: "subagent" }), false);
  assert.equal(a.canHandle(null), false);
  const b = createToolAdapter({ invoke: async () => ({}), canHandle: (node) => node.id === "special" });
  assert.equal(b.canHandle({ id: "special", impl: "subagent" }), true);
  assert.equal(b.canHandle({ id: "other", impl: "tool" }), false);
  const c = createToolAdapter({ invoke: async () => ({}), canHandle: () => { throw new Error("bad predicate"); } });
  assert.equal(c.canHandle({ impl: "tool" }), false);
});

test("createToolAdapter：invoke(toolName, args, ctx) 收到解析出的工具名、toolArgs 或整个 input、透传 signal/token/node", async () => {
  const ac = new AbortController();
  const seen = [];
  const adapter = createToolAdapter({
    invoke: async (toolName, args, ctx) => {
      seen.push({ toolName, args, signal: ctx.signal, token: ctx.token, nodeId: ctx.nodeId, hasNode: !!ctx.node, hasInput: !!ctx.input });
      return { results: [{ n: 1 }] };
    }
  });
  const node = { id: "search", kind: "atom", impl: "tool", tool: "web_search", toolArgs: { q: "x", limit: 3 } };
  const ctx = ctxOf(ac.signal);
  const out = await adapter.execute(node, { ignored: true }, ctx);
  assert.deepEqual(out, { results: [{ n: 1 }] });
  assert.deepEqual(seen[0].toolName, "web_search");
  assert.deepEqual(seen[0].args, { q: "x", limit: 3 });
  assert.equal(seen[0].signal, ac.signal);
  assert.equal(seen[0].token, ctx.token);
  assert.equal(seen[0].hasNode, true);
  assert.equal(seen[0].hasInput, true);
  // 没有 toolArgs/arguments 时整个 input 作为 args
  const a2 = createToolAdapter({ invoke: async (toolName, args) => { assert.equal(toolName, "calc"); assert.deepEqual(args, { a: 1, b: 2 }); return { value: 3 }; } });
  assert.deepEqual(await a2.execute({ id: "c", kind: "atom", impl: "tool", tool: "calc" }, { a: 1, b: 2 }, ctx), { value: 3 });
  // 节点未声明工具名 → TOOL_NAME_MISSING
  const a3 = createToolAdapter({ invoke: async () => ({}) });
  await assert.rejects(a3.execute({ id: "no_name", impl: "tool" }, {}, ctx), (e) => e.code === "TOOL_NAME_MISSING");
});

test("createToolAdapter：旧式 run(node,input,ctx) 仍兼容；cancel 转发；返回 undefined 归一为 {}", async () => {
  const seen = [];
  const old = createToolAdapter({
    run: async (node, input, ctx) => {
      seen.push(`${node.id}:${input.x}:${typeof ctx.consume}`);
      return undefined;
    },
    cancel: (token, ctx) => seen.push(`cancel:${token.nodeId}:${ctx ? "ctx" : "noctx"}`)
  });
  assert.deepEqual(await old.execute({ id: "old", impl: "tool" }, { x: 1 }, { consume: () => true }), {});
  old.cancel({ nodeId: "old" }, {});
  assert.deepEqual(seen, ["old:1:function", "cancel:old:ctx"]);
});

test("tool 适配器运行时集成：atom impl=tool 正常完成并把结果交给 output；invoke 抛错 → run failed 带自定义 code", async () => {
  const ir = fixture("valid-minimal");
  const draft = ir.nodes.find((n) => n.id === "draft");
  draft.impl = "tool";
  draft.tool = "summarize";
  assert.equal(validateIR(ir).ok, true, JSON.stringify(validateIR(ir).errors));
  const rt = createRuntime();
  const adapter = createToolAdapter({
    invoke: async (toolName, args) => {
      assert.equal(toolName, "summarize");
      return { text: `tool:${args.topic}` };
    }
  });
  assert.equal(adapter.canHandle(draft), true);
  const id = rt.start(ir, { adapters: [adapter], input: { topic: "hi" } });
  await waitFor(() => rt.state(id).status !== "running", { label: "tool runtime" });
  let s = rt.state(id);
  assert.equal(s.status, "completed", JSON.stringify(s.error));
  assert.equal(s.nodes.draft.output.text, "tool:hi");
  assert.equal(s.nodes.answer.output.text, "tool:hi");

  const failing = createToolAdapter({ invoke: async () => { const e = new Error("tool exploded"); e.code = "TOOL_FAILED"; throw e; } });
  const failingIr = fixture("valid-minimal");
  failingIr.nodes.find((n) => n.id === "draft").impl = "tool";
  failingIr.nodes.find((n) => n.id === "draft").tool = "boom";
  const rt2 = createRuntime();
  const id2 = rt2.start(failingIr, { adapters: [failing], input: { topic: "hi" } });
  await waitFor(() => rt2.state(id2).status !== "running", { label: "tool failure" });
  const s2 = rt2.state(id2);
  assert.equal(s2.status, "failed");
  assert.equal(s2.error.code, "TOOL_FAILED");
  assert.equal(s2.nodes.draft.state, "failed");
  assert.equal(s2.nodes.draft.error.code, "TOOL_FAILED");
});

test("tool 适配器取消：运行时 stop → ctx.signal abort + 自定义 cancel(token, ctx) 被调用，节点记 cancelled", async () => {
  const rt = createRuntime();
  const events = [];
  let cancelArgs = null;
  const adapter = createToolAdapter({
    invoke: async (toolName, args, ctx) => {
      return await new Promise((_, reject) => {
        ctx.signal.addEventListener("abort", () => reject(new Error("aborted")));
      });
    },
    cancel: (token, ctx) => { cancelArgs = { reason: token.cancelReason, hasCtx: !!ctx }; }
  });
  const ir = fixture("valid-minimal");
  ir.nodes.find((n) => n.id === "draft").impl = "tool";
  ir.nodes.find((n) => n.id === "draft").tool = "hang";
  const id = rt.start(ir, { adapters: [adapter], input: { topic: "x" } });
  await waitFor(() => rt.state(id).nodes.draft.state === "running", { label: "tool running" });
  rt.stop(id, { reason: "user-stop" });
  await waitFor(() => rt.state(id).nodes.draft.state !== "running", { label: "tool cancelled" });
  const s = rt.state(id);
  assert.equal(s.nodes.draft.state, "cancelled");
  assert.equal(s.nodes.draft.output, undefined);
  assert.deepEqual(cancelArgs, { reason: "stopped", hasCtx: true });
});

// ---------------------------------------------------------------------------
// http adapter
// ---------------------------------------------------------------------------

test("createHttpAdapter：canHandle 接 impl=http / kind=http / 带 node.http；可注入 fetchImpl 且不触网", async () => {
  const calls = [];
  const adapter = createHttpAdapter({ fetchImpl: async (url, init) => { calls.push([url, init]); return fakeResponse({ body: { ok: 1 }, headers: { "content-type": "application/json" } }); } });
  assert.equal(adapter.name, "http");
  assert.equal(adapter.canHandle({ impl: "http" }), true);
  assert.equal(adapter.canHandle({ kind: "http" }), true);
  assert.equal(adapter.canHandle({ kind: "atom", impl: "subagent", http: { url: "https://x" } }), true);
  assert.equal(adapter.canHandle({ impl: "subagent" }), false);
  const out = await adapter.execute({ id: "h", impl: "http", http: { url: "https://api.test/x" } }, {}, ctxOf(new AbortController().signal));
  assert.equal(out.status, 200);
  assert.equal(calls.length, 1);
});

test("http GET：URL 模板（编码）+ 既有 query + query 对象 + headers + signal；JSON 响应解析为 body/json", async () => {
  const ac = new AbortController();
  let captured;
  const adapter = createHttpAdapter({
    fetchImpl: async (url, init) => {
      captured = { url, init };
      return fakeResponse({ status: 200, body: { id: 1, name: "n" }, headers: { "content-type": "application/json; charset=utf-8", "x-request": "r1" } });
    }
  });
  const node = {
    id: "get_item",
    impl: "http",
    http: {
      method: "get",
      url: "https://api.test/items/{{topic}}?fixed=1",
      query: { q: "a b", tag: ["x", "y"], skip: undefined },
      headers: { "X-Test": "yes" }
    }
  };
  const out = await adapter.execute(node, { topic: "hello world" }, ctxOf(ac.signal));
  assert.equal(captured.url, "https://api.test/items/hello%20world?fixed=1&q=a+b&tag=x&tag=y");
  assert.equal(captured.init.method, "GET");
  assert.equal(captured.init.body, undefined);
  assert.equal(captured.init.headers["x-test"], "yes");
  assert.equal(captured.init.headers.accept, "application/json");
  assert.equal(captured.init.signal, ac.signal);
  assert.equal(out.status, 200);
  assert.equal(out.ok, true);
  assert.deepEqual(out.body, { id: 1, name: "n" });
  assert.deepEqual(out.json, { id: 1, name: "n" });
  assert.equal(out.headers["x-request"], "r1");
  assert.equal(out.text, undefined);
});

test("http POST：bodyFrom 自动 JSON 序列化并补 content-type；显式 body 字符串保持原文；queryFrom 取输入对象", async () => {
  const seen = [];
  const adapter = createHttpAdapter({ fetchImpl: async (url, init) => { seen.push({ url, init }); return fakeResponse({ body: { echoed: true }, headers: { "content-type": "application/json" } }); } });
  const input = { payload: { a: 1, b: [2] }, query: { page: 2 }, raw: "plain-text" };
  await adapter.execute({ id: "p", impl: "http", http: { method: "POST", url: "https://api.test/echo", bodyFrom: "payload" } }, input, ctxOf(new AbortController().signal));
  assert.equal(seen[0].init.method, "POST");
  assert.equal(seen[0].init.body, '{"a":1,"b":[2]}');
  assert.equal(seen[0].init.headers["content-type"], "application/json");
  await adapter.execute({ id: "p2", impl: "http", http: { method: "PUT", url: "https://api.test/raw", body: "plain-text", headers: { "Content-Type": "text/plain" } } }, {}, ctxOf(new AbortController().signal));
  assert.equal(seen[1].init.body, "plain-text");
  assert.equal(seen[1].init.headers["content-type"], "text/plain");
  await adapter.execute({ id: "p3", impl: "http", http: { method: "GET", url: "https://api.test/list", queryFrom: "query" } }, input, ctxOf(new AbortController().signal));
  assert.equal(seen[2].url, "https://api.test/list?page=2");
  assert.equal(seen[2].init.body, undefined);
});

test("http 响应：非 JSON / text/plain → body=text、text 字段；responseType=text 不解析 JSON；responseType=json 解析失败 → HTTP_INVALID_JSON", async () => {
  const textAdapter = createHttpAdapter({ fetchImpl: async () => fakeResponse({ body: "hello", headers: { "content-type": "text/plain" } }) });
  const out = await textAdapter.execute({ id: "t", impl: "http", http: { url: "https://api.test/t" } }, {}, ctxOf(new AbortController().signal));
  assert.equal(out.body, "hello");
  assert.equal(out.text, "hello");
  assert.equal(out.json, undefined);

  const jsonBodyAdapter = createHttpAdapter({ fetchImpl: async () => fakeResponse({ body: '{"a":1}', headers: { "content-type": "application/json" } }) });
  const asText = await jsonBodyAdapter.execute({ id: "t2", impl: "http", http: { url: "https://api.test/t2", responseType: "text" } }, {}, ctxOf(new AbortController().signal));
  assert.equal(asText.body, '{"a":1}');
  assert.equal(asText.text, '{"a":1}');
  assert.equal(asText.json, undefined);

  const badJsonAdapter = createHttpAdapter({ fetchImpl: async () => fakeResponse({ body: "not json", headers: { "content-type": "application/json" } }) });
  await assert.rejects(badJsonAdapter.execute({ id: "t3", impl: "http", http: { url: "https://api.test/t3", responseType: "json" } }, {}, ctxOf(new AbortController().signal)), (e) => e.code === "HTTP_INVALID_JSON");
  const autoFallback = await badJsonAdapter.execute({ id: "t4", impl: "http", http: { url: "https://api.test/t4" } }, {}, ctxOf(new AbortController().signal));
  assert.equal(autoFallback.body, "not json");
  assert.equal(autoFallback.text, "not json");
});

test("http 错误路径：非 2xx 默认 HTTP_ERROR（带 status/response）；throwOnError=false 返回 ok:false；网络失败 HTTP_NETWORK；缺 url / 非法 url / 无 fetch 各自报错", async () => {
  const notFound = createHttpAdapter({ fetchImpl: async () => fakeResponse({ status: 404, body: { error: "nope" }, headers: { "content-type": "application/json" } }) });
  await assert.rejects(notFound.execute({ id: "e", impl: "http", http: { url: "https://api.test/missing" } }, {}, ctxOf(new AbortController().signal)), (e) => e.code === "HTTP_ERROR" && e.status === 404 && e.response.ok === false && e.responseBody.error === "nope");
  const lenient = createHttpAdapter({ fetchImpl: async () => fakeResponse({ status: 500, body: "boom" }), throwOnError: false });
  const r = await lenient.execute({ id: "e2", impl: "http", http: { url: "https://api.test/fail" } }, {}, ctxOf(new AbortController().signal));
  assert.equal(r.ok, false);
  assert.equal(r.status, 500);
  assert.equal(r.body, "boom");

  const net = createHttpAdapter({ fetchImpl: async () => { throw new TypeError("socket hang up"); } });
  await assert.rejects(net.execute({ id: "n", impl: "http", http: { url: "https://api.test/x" } }, {}, ctxOf(new AbortController().signal)), (e) => e.code === "HTTP_NETWORK");

  const a = createHttpAdapter({ fetchImpl: async () => fakeResponse({}) });
  await assert.rejects(a.execute({ id: "u", impl: "http", http: {} }, {}, ctxOf(new AbortController().signal)), (e) => e.code === "HTTP_URL_MISSING");
  await assert.rejects(a.execute({ id: "u2", impl: "http", http: { url: "not a url" } }, {}, ctxOf(new AbortController().signal)), (e) => e.code === "HTTP_URL_INVALID");
  await assert.rejects(a.execute({ id: "u3", impl: "http", http: { url: "https://api.test/q", query: "nope" } }, {}, ctxOf(new AbortController().signal)), (e) => e.code === "HTTP_QUERY_INVALID");

  const orig = globalThis.fetch;
  try {
    globalThis.fetch = undefined;
    const noFetch = createHttpAdapter({});
    await assert.rejects(noFetch.execute({ id: "nf", impl: "http", http: { url: "https://api.test/x" } }, {}, ctxOf(new AbortController().signal)), (e) => e.code === "HTTP_FETCH_UNAVAILABLE");
  } finally {
    globalThis.fetch = orig;
  }
});

test("http 适配器运行时集成：成功后输出进入 output 节点；stop 时 abort signal 且节点记 cancelled", async () => {
  const ir = fixture("valid-minimal");
  const draft = ir.nodes.find((n) => n.id === "draft");
  draft.impl = "http";
  draft.http = { method: "GET", url: "https://api.test/reply?topic={{topic}}" };
  assert.equal(validateIR(ir).ok, true, JSON.stringify(validateIR(ir).errors));
  let captured;
  const adapter = createHttpAdapter({
    fetchImpl: async (url, init) => {
      captured = { url, init };
      return fakeResponse({ body: "HTTP-TEXT", headers: { "content-type": "text/plain" } });
    }
  });
  const rt = createRuntime();
  const id = rt.start(ir, { adapters: [adapter], input: { topic: "hi there" } });
  await waitFor(() => rt.state(id).status !== "running", { label: "http runtime" });
  let s = rt.state(id);
  assert.equal(s.status, "completed", JSON.stringify(s.error));
  assert.equal(captured.url, "https://api.test/reply?topic=hi%20there");
  assert.equal(s.nodes.draft.output.status, 200);
  assert.equal(s.nodes.draft.output.body, "HTTP-TEXT");
  assert.equal(s.nodes.answer.output.text, "HTTP-TEXT");

  // stop 取消：fetch 等待 abort
  let signalSeen;
  const pending = createHttpAdapter({
    fetchImpl: (url, init) => {
      signalSeen = init.signal;
      return new Promise((_, reject) => {
        init.signal.addEventListener("abort", () => { const e = new Error("aborted"); e.name = "AbortError"; reject(e); });
      });
    }
  });
  const rt2 = createRuntime();
  const stopIr = fixture("valid-minimal");
  const sd = stopIr.nodes.find((n) => n.id === "draft");
  sd.impl = "http";
  sd.http = { method: "GET", url: "https://api.test/slow" };
  const id2 = rt2.start(stopIr, { adapters: [pending], input: { topic: "x" } });
  await waitFor(() => rt2.state(id2).nodes.draft.state === "running" && signalSeen, { label: "http pending" });
  rt2.stop(id2, { reason: "user-stop" });
  await waitFor(() => rt2.state(id2).nodes.draft.state !== "running", { label: "http stopped" });
  const s2 = rt2.state(id2);
  assert.equal(s2.nodes.draft.state, "cancelled");
  assert.equal(signalSeen.aborted, true);
  assert.equal(s2.nodes.draft.output, undefined);
});

test("http 超时 + onError=default：bounds.timeoutMs 触发 TIMEOUT，降级为 defaultOutput 并继续图（不是 cancelled）", async () => {
  const ir = fixture("valid-minimal");
  const draft = ir.nodes.find((n) => n.id === "draft");
  draft.impl = "http";
  draft.http = { url: "https://api.test/hang" };
  draft.bounds = { timeoutMs: 15 };
  draft.onError = "default";
  draft.defaultOutput = { text: "http-fallback" };
  assert.equal(validateIR(ir).ok, true, JSON.stringify(validateIR(ir).errors));
  const adapter = createHttpAdapter({ fetchImpl: () => new Promise(() => {}) });
  const rt = createRuntime();
  const id = rt.start(ir, { adapters: [adapter], input: { topic: "x" } });
  await waitFor(() => rt.state(id).status !== "running", { timeout: 2000, label: "http timeout fallback" });
  const s = rt.state(id);
  assert.equal(s.status, "completed", JSON.stringify(s.error));
  assert.equal(s.nodes.draft.state, "completed");
  assert.equal(s.nodes.draft.fallback, true);
  assert.equal(s.nodes.draft.error.code, "TIMEOUT");
  assert.deepEqual(s.nodes.draft.output, { text: "http-fallback" });
  assert.equal(s.nodes.answer.output.text, "http-fallback");
});

test("planWiring 能识别注入的 tool / http 适配器对象（不只 human_gate）", () => {
  const adapter = createSubagentAdapter({ run: async () => ({}) });
  const ir = fixture("valid-minimal");
  const draft = ir.nodes.find((n) => n.id === "draft");
  draft.impl = "tool";
  draft.tool = "calc";
  const rt = createRuntime();
  const toolAdapter = createToolAdapter({ invoke: async () => ({}) });
  // runtime.start 默认 requireWired：只给 tool 适配器就应能通过接线检查（draft 是 tool，answer/user_input 是系统节点）
  const id = rt.start(ir, { adapters: [toolAdapter], input: { topic: "x" } });
  assert.equal(typeof id, "string");
  // http 版本同理
  const ir2 = fixture("valid-minimal");
  const d2 = ir2.nodes.find((n) => n.id === "draft");
  d2.impl = "http";
  d2.http = { url: "https://api.test/x" };
  const rt2 = createRuntime();
  const httpAdapter = createHttpAdapter({ fetchImpl: async () => fakeResponse({ body: "ok" }) });
  assert.throws(() => rt2.start(ir2, { adapters: [adapter], input: { topic: "x" } }), (e) => e.code === "UNWIRED_NODES");
  const id2 = rt2.start(ir2, { adapters: [httpAdapter], input: { topic: "x" } });
  assert.equal(typeof id2, "string");
});
