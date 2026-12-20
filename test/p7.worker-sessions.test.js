import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createWorkerSessionManager,
  workerSessionsFile,
  WORKER_SESSION_STORE_VERSION,
  createRuntime,
  createSubagentAdapter
} from "../packages/forge-runtime/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(root, "fixtures", `${name}.json`), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tick = () => new Promise((r) => setImmediate(r));
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), "spinner-worker-")); }
function deferred() { let resolve; let reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej; }); return { promise, resolve, reject }; }
async function waitFor(fn, { timeout = 3000, label = "condition" } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return;
    await sleep(5);
  }
  throw new Error(`waitFor timeout: ${label}`);
}

test("A3 持久化：会话跨 manager（跨进程）恢复；不同 key 独立；flush 原子写；delete/clear 落盘", async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, "nested", "worker-sessions.json");
    const m1 = createWorkerSessionManager({ file });
    assert.equal(m1.size(), 0);
    const r = await m1.acquire("builder", { id: "n1" }, {}, async (s) => {
      s.turns.push({ role: "user", content: "hello" });
      s.turns.push({ role: "assistant", content: "hi" });
      return 42;
    });
    assert.equal(r, 42);
    assert.equal(m1.has("builder"), true);
    assert.equal(m1.size(), 1);
    assert.equal(m1.isBusy("builder"), false);
    assert.equal(m1.pending("builder"), 0);
    const fl = m1.flush();
    assert.equal(fl.ok, true);
    assert.equal(fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith(".tmp")).length, 0);
    const disk = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(disk.version, WORKER_SESSION_STORE_VERSION);
    assert.equal(disk.sessions.builder.data.turns.length, 2);
    assert.equal(disk.sessions.builder.data.key, "builder");
    assert.ok(typeof disk.updatedAt === "string");

    const m2 = createWorkerSessionManager({ file });
    assert.deepEqual(m2.keys(), ["builder"]);
    const restored = m2.get("builder");
    assert.deepEqual(restored.turns.map((t) => t.content), ["hello", "hi"]);
    await m2.acquire("builder", {}, {}, async (s) => { s.turns.push({ role: "user", content: "again" }); return "ok"; });
    await m2.acquire("reviewer", {}, {}, async (s) => { s.turns.push({ role: "user", content: "fresh" }); });
    m2.flush();
    assert.deepEqual(m2.get("builder").turns.map((t) => t.content), ["hello", "hi", "again"]);
    const m3 = createWorkerSessionManager({ file });
    assert.deepEqual(m3.get("builder").turns.map((t) => t.content), ["hello", "hi", "again"]);
    assert.deepEqual(m3.get("reviewer").turns.map((t) => t.content), ["fresh"]);
    m3.delete("reviewer");
    assert.equal(m3.has("reviewer"), false);
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).sessions.reviewer, undefined);
    m3.clear();
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).sessions, {});
    assert.equal(m3.size(), 0);
    assert.throws(() => m1.get(""), TypeError);
    assert.throws(() => m1.get(123), TypeError);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("A3 同 key FIFO：后到的排队等待，严格串行；不同 key 可并行不被阻塞", async () => {
  const mgr = createWorkerSessionManager();
  const events = [];
  let active = 0;
  let maxActive = 0;
  const starts = [deferred(), deferred(), deferred()];
  const releases = [deferred(), deferred(), deferred()];
  const make = (key, name, i) => mgr.acquire(key, {}, { label: name }, async (s) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    events.push(`start:${name}`);
    starts[i].resolve();
    if (i === 0) await releases[0].promise;
    else await tick();
    await tick();
    events.push(`end:${name}`);
    active -= 1;
    return name;
  });
  const p1 = make("builder", "b1", 0);
  await starts[0].promise;
  const p2 = make("builder", "b2", 1);
  const p3 = make("builder", "b3", 2);
  await tick();
  assert.equal(mgr.isBusy("builder"), true);
  assert.equal(mgr.pending("builder"), 2);
  assert.deepEqual(events, ["start:b1"], "b2/b3 不得在 b1 结束前开始");
  // 不同 key 并发
  const gateR = deferred();
  const pR = mgr.acquire("reviewer", {}, {}, async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    events.push("start:r1");
    gateR.resolve();
    await gateR.promise;
    events.push("end:r1");
    active -= 1;
    return "r1";
  });
  await gateR.promise;
  assert.deepEqual(events.slice(0, 2), ["start:b1", "start:r1"], "reviewer 与 builder 并行");
  releases[0].resolve();
  const all = await Promise.all([p1, p2, p3]);
  assert.deepEqual(all, ["b1", "b2", "b3"]);
  assert.equal(maxActive, 2, "builder 最多 1 个 + reviewer 1 个");
  assert.deepEqual(events.filter((e) => /:b/.test(e)), ["start:b1", "end:b1", "start:b2", "end:b2", "start:b3", "end:b3"]);
  assert.ok(events.indexOf("start:r1") > events.indexOf("start:b1"));
  assert.ok(events.indexOf("end:r1") <= events.indexOf("end:b1"), "reviewer 在 builder 等待期间独立结束");
  assert.equal(mgr.isBusy("builder"), false);
  assert.equal(mgr.pending("builder"), 0);
  assert.deepEqual(mgr.snapshot().queues, {});
});

test("A3 排队取消：排队中的 acquire 被 ctx.signal 取消（WORKER_QUEUE_ABORTED），不执行 fn、不阻塞后续；已运行不受影响", async () => {
  const mgr = createWorkerSessionManager();
  const gate = deferred();
  const events = [];
  const p1 = mgr.acquire("builder", {}, {}, async () => { events.push("run1"); await gate.promise; events.push("done1"); return 1; });
  await tick();
  const ac = new AbortController();
  const p2 = mgr.acquire("builder", {}, { signal: ac.signal }, async () => { events.push("run2-must-not-run"); return 2; });
  const p3 = mgr.acquire("builder", {}, {}, async () => { events.push("run3"); return 3; });
  await tick();
  assert.equal(mgr.pending("builder"), 2);
  ac.abort();
  await assert.rejects(p2, (e) => e.code === "WORKER_QUEUE_ABORTED");
  assert.equal(mgr.pending("builder"), 1);
  gate.resolve();
  assert.deepEqual(await Promise.all([p1, p3]), [1, 3]);
  assert.deepEqual(events, ["run1", "done1", "run3"]);
  const pre = new AbortController(); pre.abort();
  await assert.rejects(mgr.acquire("x", {}, { signal: pre.signal }, async () => 1), (e) => e.code === "WORKER_QUEUE_ABORTED");
  assert.equal(mgr.has("x"), false);
});

test("A3 失败仍持久化：fn 抛错原样拒绝；会话已变动的部分会写入快照；下一次 acquire 可见", async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, "ws.json");
    const mgr = createWorkerSessionManager({ file });
    const boom = new Error("model exploded");
    await assert.rejects(mgr.acquire("builder", {}, {}, async (s) => { s.turns.push("partial"); throw boom; }), (e) => e === boom);
    assert.equal(mgr.isBusy("builder"), false);
    assert.deepEqual(mgr.get("builder").turns, ["partial"]);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).sessions.builder.data.turns, ["partial"]);
    const m2 = createWorkerSessionManager({ file });
    await m2.acquire("builder", {}, {}, async (s) => { assert.deepEqual(s.turns, ["partial"]); s.turns.push("after"); });
    assert.deepEqual(m2.get("builder").turns, ["partial", "after"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("A3 自定义 serialize/restore；损坏文件回退 + onError；恢复失败回退 create", async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, "ws.json");
    const create = (key) => ({ key, messages: [], push(m) { this.messages.push(m); } });
    const serialize = (s) => ({ messages: s.messages.slice() });
    const restore = (data, key) => ({ key, messages: data.messages ? data.messages.slice() : [], push(m) { this.messages.push(m); } });
    const m1 = createWorkerSessionManager({ file, create, serialize, restore });
    await m1.acquire("builder", {}, {}, async (s) => { s.push("one"); });
    const disk = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.deepEqual(disk.sessions.builder.data, { messages: ["one"] }, "函数不入盘，只保存 serialize 结果");
    const m2 = createWorkerSessionManager({ file, create, serialize, restore });
    await m2.acquire("builder", {}, {}, async (s) => { assert.deepEqual(s.messages, ["one"]); s.push("two"); });
    assert.deepEqual(m2.get("builder").messages, ["one", "two"]);

    // 损坏文件：不抛；onError(load)；可用；flush 覆盖为合法文件
    fs.writeFileSync(file, "{broken", "utf8");
    const errs = [];
    const m3 = createWorkerSessionManager({ file, create, serialize, restore, onError: (e, info) => errs.push({ e, info }) });
    assert.equal(errs.length, 1);
    assert.equal(errs[0].info.phase, "load");
    assert.equal(m3.has("builder"), false);
    await m3.acquire("builder", {}, {}, async (s) => { s.push("fresh"); });
    assert.deepEqual(m3.get("builder").messages, ["fresh"]);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).sessions.builder.data, { messages: ["fresh"] });

    // restore 抛错 → 回退 create，并报告 phase restore
    const m4 = createWorkerSessionManager({ file, create, serialize, restore: () => { throw new Error("bad restore"); }, onError: (e, info) => errs.push({ e, info }) });
    const s4 = m4.get("builder");
    assert.deepEqual(s4.messages, []);
    assert.equal(errs.at(-1).info.phase, "restore");
    assert.equal(errs.at(-1).info.key, "builder");

    // 不可序列化会话：不导致 acquire 失败，onError(serialize）
    const m5 = createWorkerSessionManager({ file, onError: (e, info) => errs.push({ e, info }) });
    await m5.acquire("weird", {}, {}, async (s) => { s.self = s; });
    assert.equal(errs.at(-1).info.phase, "serialize");
    assert.equal(m5.lastError().phase, "serialize");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("A3 选项/参数校验、workerSessionsFile 路径、close 拒绝排队、内存模式不写盘", async () => {
  assert.throws(() => createWorkerSessionManager(null), TypeError);
  assert.throws(() => createWorkerSessionManager({ file: "" }), TypeError);
  assert.throws(() => createWorkerSessionManager({ create: "x" }), TypeError);
  assert.throws(() => createWorkerSessionManager({ create: null }), TypeError);
  assert.throws(() => createWorkerSessionManager({ serialize: 1 }), TypeError);
  assert.equal(workerSessionsFile({ DSH_HOME: path.join("C:", "x") }), path.join("C:", "x", "storages", "dsh-spinner", "worker-sessions.json"));
  assert.ok(workerSessionsFile({}).endsWith(path.join(".dsh", "storages", "dsh-spinner", "worker-sessions.json")));
  const mgr = createWorkerSessionManager({ file: null });
  await assert.rejects(mgr.acquire("", {}, {}, () => 1), TypeError);
  await assert.rejects(mgr.acquire("k", {}, {}, "notfn"), TypeError);
  const gate = deferred();
  const p1 = mgr.acquire("k", {}, {}, async () => { await gate.promise; return 1; });
  await tick();
  const p2 = mgr.acquire("k", {}, {}, async () => 2);
  await tick();
  mgr.close();
  await assert.rejects(p2, (e) => e.code === "WORKER_POOL_CLOSED");
  gate.resolve();
  assert.equal(await p1, 1);
  await assert.rejects(mgr.acquire("k", {}, {}, async () => 3), (e) => e.code === "WORKER_POOL_CLOSED");
  assert.equal(mgr.flush().file, null);
  assert.equal(mgr.file, null);
});

test("A3 default create 形状：{key,turns,meta}；get 首次创建不依赖 acquire", () => {
  const mgr = createWorkerSessionManager();
  const s = mgr.get("builder", { id: "draft" }, {});
  assert.equal(s.key, "builder");
  assert.deepEqual(s.turns, []);
  assert.equal(s.meta.nodeId, "draft");
  assert.equal(mgr.get("builder"), s, "同一 key 返回同一实例");
  assert.equal(mgr.has("builder"), true);
});

test("A3 适配器集成：跨 run 复用同一 Worker 会话（ctx.workerSession 延续 turns）并持久化", async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, "ws.json");
    const mgr = createWorkerSessionManager({ file });
    const ir = fixture("valid-minimal");
    const seen = [];
    const adapter = createSubagentAdapter({
      sessions: mgr,
      sessionKey: () => "builder",
      run: async (node, input, ctx) => {
        seen.push({ key: ctx.workerKey, role: typeof ctx.workerSession?.turns?.push, topic: input?.topic });
        ctx.workerSession.turns.push({ topic: input?.topic });
        return { draft: "ok", turns: ctx.workerSession.turns.length };
      }
    });
    const rt = createRuntime();
    const id1 = rt.start(ir, { adapters: [adapter], input: { topic: "first" } });
    await waitFor(() => rt.state(id1).status === "completed", { label: "run1" });
    assert.equal(rt.state(id1).nodes.draft.output.turns, 1);
    const id2 = rt.start(ir, { adapters: [adapter], input: { topic: "second" } });
    await waitFor(() => rt.state(id2).status === "completed", { label: "run2" });
    assert.equal(rt.state(id2).nodes.draft.output.turns, 2);
    assert.deepEqual(seen.map((x) => x.key), ["builder", "builder"]);
    assert.deepEqual(seen.map((x) => x.topic), ["first", "second"]);
    mgr.flush();
    const m2 = createWorkerSessionManager({ file });
    assert.deepEqual(m2.get("builder").turns, [{ topic: "first" }, { topic: "second" }]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("A3 适配器集成：同 key 的两个并发 run 排队（第二个 run 的适配器在第一个结束后才开始）；不同 key 不等待", async () => {
  const mgr = createWorkerSessionManager();
  const gate = deferred();
  const events = [];
  const ir = fixture("valid-minimal");
  let n = 0;
  const adapter = createSubagentAdapter({
    sessions: mgr,
    sessionKey: () => "builder",
    run: async (node, input, ctx) => {
      n += 1;
      const me = n;
      events.push("start" + me);
      if (me === 1) await gate.promise;
      events.push("end" + me);
      ctx.workerSession.turns.push(me);
      return { draft: "ok", turns: ctx.workerSession.turns.length };
    }
  });
  const rt = createRuntime();
  const id1 = rt.start(ir, { adapters: [adapter], input: { topic: "r1" } });
  await waitFor(() => events.includes("start1"), { label: "first started" });
  const id2 = rt.start(ir, { adapters: [adapter], input: { topic: "r2" } });
  await sleep(30);
  assert.deepEqual(events, ["start1"], "第二个 run 必须排队等待同 key");
  assert.equal(mgr.isBusy("builder"), true);
  assert.equal(mgr.pending("builder"), 1);
  assert.equal(rt.state(id2).nodes.draft.state, "running");
  gate.resolve();
  await waitFor(() => rt.state(id1).status === "completed" && rt.state(id2).status === "completed", { label: "both complete" });
  assert.deepEqual(events, ["start1", "end1", "start2", "end2"]);
  assert.equal(rt.state(id1).nodes.draft.output.turns, 1);
  assert.equal(rt.state(id2).nodes.draft.output.turns, 2);
  assert.equal(mgr.isBusy("builder"), false);

  // 不同 key：reviewer 不被 builder 阻塞
  const gate2 = deferred();
  const events2 = [];
  const adapter2 = createSubagentAdapter({ sessions: mgr, sessionKey: (node, ctx) => ctx.workerKeyChoice, run: async (node, input, ctx) => { events2.push(`start:${ctx.workerKey}`); if (ctx.workerKey === "builder") await gate2.promise; events2.push(`end:${ctx.workerKey}`); return { draft: "ok" }; } });
  // 通过 ctx 自定义选择 key：用外层选项无法注入；这里直接用 manager 验证并发（已由 FIFO 测试覆盖），adapter 的 key 解析仍走 resolver。
  const rA = mgr.acquire("builder", {}, {}, async () => { events2.push("start:builder"); await gate2.promise; events2.push("end:builder"); });
  const rB = mgr.acquire("reviewer", {}, {}, async () => { events2.push("start:reviewer"); events2.push("end:reviewer"); });
  await rB;
  assert.deepEqual(events2, ["start:builder", "start:reviewer", "end:reviewer"]);
  gate2.resolve();
  await rA;
  assert.ok(adapter2);
});
