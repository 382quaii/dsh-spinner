// P6 runtime 增强：bounds.retries / retryDelayMs 自动重试（含超时重试）、activeMs 活跃时长（排除暂停）。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createRuntime, createSubagentAdapter, createWorkerSessionPool, resolveWorkerSessionKey } from "../packages/forge-runtime/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const fixture = (name) => read(`fixtures/${name}.json`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(predicate, { timeout = 4000, interval = 2, label = "condition" } = {}) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error(`waitFor 超时：${label}`);
    await sleep(interval);
  }
}

function baseAdapter(overrides = {}) {
  return createSubagentAdapter({
    run: async (node, input, ctx) => {
      if (overrides.run) return overrides.run(node, input, ctx);
      if (node.id === "start") return { task: "T" };
      return { result: `${node.id} ok` };
    }
  });
}

test("bounds.retries：节点失败后自动重试，attempts/retryCount 与 node/retry 事件正确，最终成功", async () => {
  const ir = fixture("join-default");
  const workerA = ir.nodes.find((n) => n.id === "worker_a");
  workerA.bounds = { ...(workerA.bounds ?? {}), retries: 2, retryDelayMs: 5, retryAi: true };
  const rt = createRuntime();
  const events = [];
  let callsA = 0;
  const adapter = baseAdapter({
    run: async (node) => {
      if (node.id === "start") return { task: "T" };
      if (node.id === "worker_a") {
        callsA += 1;
        if (callsA <= 2) throw Object.assign(new Error(`boom ${callsA}`), { code: "WORKER_TEMP" });
        return { result: "A-after-retry" };
      }
      return { result: `${node.id} ok` };
    }
  });
  const id = rt.start(ir, { adapters: [adapter], onEvent: (e) => events.push(e), lease: { concurrency: 4 } });
  await waitFor(() => rt.state(id).status === "completed", { label: "run completed after retries" });
  const s = rt.state(id);
  assert.equal(s.status, "completed");
  assert.equal(callsA, 3, "首次尝试 + 2 次重试 = 3 次");
  assert.equal(s.nodes.worker_a.attempts, 3);
  assert.equal(s.nodes.worker_a.retryCount, 2);
  assert.equal(s.nodes.worker_a.state, "completed");
  assert.equal(s.nodes.worker_a.error, undefined);
  const retries = events.filter((e) => e.type === "node/retry" && e.nodeId === "worker_a");
  assert.equal(retries.length, 2);
  assert.equal(retries[0].attempt, 1);
  assert.equal(retries[0].nextAttempt, 2);
  assert.equal(retries[0].retry, 1);
  assert.equal(retries[0].maxRetries, 2);
  assert.equal(retries[0].delayMs, 5);
  assert.equal(retries[0].error.code, "WORKER_TEMP");
  assert.equal(retries[1].attempt, 2);
  const starts = events.filter((e) => e.type === "node/started" && e.nodeId === "worker_a");
  assert.equal(starts.length, 3);
  assert.equal(starts[2].attempt, 3);
  // 调用计数：start 1 + worker_a 3 + worker_b 1 + merge? join 是系统节点不计 calls；answer output 系统节点
  assert.equal(s.usage.total.calls, 5);
  assert.equal(s.nodes.answer.state, "completed");
});

test("bounds.retries 用尽：总尝试次数 = retries+1，run failed 且错误为最后一次失败原因", async () => {
  const ir = fixture("join-default");
  const workerA = ir.nodes.find((n) => n.id === "worker_a");
  workerA.bounds = { ...(workerA.bounds ?? {}), retries: 1, retryAi: true };
  const rt = createRuntime();
  const events = [];
  let callsA = 0;
  const adapter = baseAdapter({
    run: async (node) => {
      if (node.id === "start") return { task: "T" };
      if (node.id === "worker_a") {
        callsA += 1;
        throw Object.assign(new Error(`still broken ${callsA}`), { code: "WORKER_TEMP" });
      }
      return { result: `${node.id} ok` };
    }
  });
  const id = rt.start(ir, { adapters: [adapter], onEvent: (e) => events.push(e), lease: { concurrency: 4 } });
  await waitFor(() => ["failed", "stopped", "completed", "budget-exhausted"].includes(rt.state(id).status), { label: "terminal" });
  const s = rt.state(id);
  assert.equal(s.status, "failed");
  assert.equal(callsA, 2);
  assert.equal(s.nodes.worker_a.attempts, 2);
  assert.equal(s.nodes.worker_a.retryCount, 1);
  assert.equal(s.nodes.worker_a.state, "failed");
  assert.equal(s.nodes.worker_a.error.code, "WORKER_TEMP");
  assert.match(s.nodes.worker_a.error.message, /still broken 2/);
  assert.equal(s.error.code, "WORKER_TEMP");
  assert.equal(s.error.nodeId, "worker_a");
  assert.equal(events.filter((e) => e.type === "node/retry").length, 1);
  assert.equal(events.filter((e) => e.type === "node/failed" && e.nodeId === "worker_a").length, 1);
});

test("超时也重试：TIMEOUT 后第二次尝试成功；取消/停止不触发重试", async () => {
  const ir = fixture("join-default");
  const workerA = ir.nodes.find((n) => n.id === "worker_a");
  workerA.bounds = { ...(workerA.bounds ?? {}), retries: 1, timeoutMs: 15, retryAi: true };
  const rt = createRuntime();
  const events = [];
  let callsA = 0;
  const adapter = baseAdapter({
    run: async (node) => {
      if (node.id === "start") return { task: "T" };
      if (node.id === "worker_a") {
        callsA += 1;
        if (callsA === 1) return await new Promise(() => {}); // 永不 resolve → 首轮 TIMEOUT
        return { result: "A-second" };
      }
      return { result: `${node.id} ok` };
    }
  });
  const id = rt.start(ir, { adapters: [adapter], onEvent: (e) => events.push(e), lease: { concurrency: 4 } });
  await waitFor(() => rt.state(id).status === "completed", { label: "completed after timeout retry" });
  const s = rt.state(id);
  assert.equal(callsA, 2);
  assert.equal(s.nodes.worker_a.attempts, 2);
  assert.equal(s.nodes.worker_a.retryCount, 1);
  const r = events.find((e) => e.type === "node/retry" && e.nodeId === "worker_a");
  assert.ok(r);
  assert.equal(r.error.code, "TIMEOUT");

  // 外部 stop 不触发重试
  const ir2 = fixture("join-default");
  ir2.nodes.find((n) => n.id === "worker_a").bounds = { retries: 3, retryAi: true };
  const rt2 = createRuntime();
  let calls2 = 0;
  const adapter2 = baseAdapter({
    run: async (node) => {
      if (node.id === "start") return { task: "T" };
      if (node.id === "worker_a") {
        calls2 += 1;
        await new Promise((resolve, reject) => {
          const t = setTimeout(resolve, 1000);
          if (t.unref) t.unref();
        });
        return { result: "late" };
      }
      return { result: `${node.id} ok` };
    }
  });
  const id2 = rt2.start(ir2, { adapters: [adapter2], lease: { concurrency: 4 } });
  await waitFor(() => calls2 === 1 && rt2.state(id2).nodes.worker_a.state === "running", { label: "worker_a running" });
  rt2.stop(id2, { reason: "user-stop" });
  await sleep(20);
  assert.equal(rt2.state(id2).status, "stopped");
  assert.equal(calls2, 1, "被 stop 取消的节点不得重试");
  assert.notEqual(rt2.state(id2).nodes.worker_a.state, "completed");
});

test("activeMs：只统计运行时间，暂停时长从 activeMs 扣除并累计到 pausedMs；wallMs 仍按墙钟", async () => {
  const ir = fixture("valid-minimal");
  const rt = createRuntime();
  let now = 1000;
  let runId = null;
  let pausedSnapshot = null;
  const adapter = createSubagentAdapter({
    run: async (node) => {
      if (node.id === "draft") {
        now += 100; // 运行 100ms
        assert.equal(rt.pause(runId), true);
        now += 50; // 暂停 50ms
        pausedSnapshot = rt.state(runId);
        assert.equal(rt.resume(runId), true);
        now += 20; // 恢复后再运行 20ms
        return { draft: "ok" };
      }
      return { answer: "done" };
    }
  });
  runId = rt.start(ir, { adapters: [adapter], clock: () => now });
  assert.ok(runId);
  await waitFor(() => rt.state(runId).status === "completed", { label: "valid-minimal completed" });
  const s = rt.state(runId);
  assert.equal(s.status, "completed");
  assert.equal(pausedSnapshot.status, "paused");
  assert.equal(pausedSnapshot.activeMs, 100, "暂停时 activeMs 不含暂停时间");
  assert.equal(pausedSnapshot.pausedAt, 1100);
  assert.equal(s.startedAt, 1000);
  assert.equal(s.finishedAt, 1170);
  assert.equal(s.pausedMs, 50);
  assert.equal(s.activeMs, 120, "1170-1000-50=120");
  assert.equal(s.pausedAt, null);
  // 再查一次：终态 activeMs 不再随墙钟变化
  now += 999;
  assert.equal(rt.state(runId).activeMs, 120);
});

test("activeMs：暂停中停止 → activeMs 冻结在暂停前；checkpoint/state 均带准确 activeMs", async () => {
  const ir = fixture("valid-minimal");
  const rt = createRuntime();
  let now = 5000;
  let runId = null;
  let release = null;
  const gate = new Promise((resolve) => { release = resolve; });
  const adapter = createSubagentAdapter({
    run: async (node) => {
      if (node.id === "draft") {
        now += 80;
        assert.equal(rt.pause(runId), true);
        now += 1000; // 暂停中过了很久
        const cp = await rt.checkpoint(runId, "paused-cp");
        assert.equal(cp.state.activeMs, 80);
        assert.equal(cp.state.pausedMs, 0);
        release();
        await gate;
        return { draft: "x" };
      }
      return { answer: "done" };
    }
  });
  runId = rt.start(ir, { adapters: [adapter], clock: () => now });
  await waitFor(() => rt.state(runId).status === "paused", { label: "paused" });
  await waitFor(() => rt.state(runId).pausedAt !== null, { label: "pausedAt" });
  // 在暂停中停止：activeMs 应等于暂停前活跃时间 80（不含 now-startedAt=1080）
  now += 500;
  const stopped = rt.stop(runId, { reason: "user-stop" });
  assert.equal(stopped.status, "stopped");
  assert.equal(stopped.activeMs, 80);
  assert.equal(stopped.pausedMs, 1000 + 500);
});

test("Worker 会话复用：同 sessionKey 的多个节点复用同一会话对象；重试也复用；池可清空", async () => {
  assert.throws(() => createWorkerSessionPool({}), /需要 create/);
  let created = 0;
  const pool = createWorkerSessionPool({
    create: (key) => { created += 1; return { key, history: [], call: 0 }; }
  });
  const seen = [];
  const rt = createRuntime();
  let callsA = 0;
  const adapter = createSubagentAdapter({
    sessions: pool,
    sessionKey: (node) => (node.id === "worker_a" || node.id === "worker_b" ? "builder" : node.id === "start" ? "lead" : null),
    run: async (node, input, ctx) => {
      seen.push({ id: node.id, key: ctx.workerKey ?? null, session: ctx.workerSession ?? null });
      if (node.id === "start") return { task: "T" };
      if (node.id === "worker_a") {
        callsA += 1;
        if (callsA === 1) throw Object.assign(new Error("flaky"), { code: "FLAKY" });
        return { result: "A" };
      }
      return { result: "B" };
    }
  });
  const ir = fixture("join-default");
  ir.nodes.find((n) => n.id === "worker_a").bounds = { retries: 1, retryAi: true };
  const id = rt.start(ir, { adapters: [adapter], lease: { concurrency: 4 } });
  await waitFor(() => rt.state(id).status === "completed", { label: "completed with shared sessions" });
  assert.equal(created, 2, "lead 与 builder 各创建一个会话");
  assert.deepEqual(pool.keys().sort(), ["builder", "lead"]);
  assert.equal(pool.size(), 2);
  const aCalls = seen.filter((x) => x.id === "worker_a");
  assert.equal(aCalls.length, 2, "worker_a 失败重试一次");
  assert.equal(aCalls[0].key, "builder");
  assert.equal(aCalls[0].session, aCalls[1].session, "重试复用同一个 builder 会话");
  const bCall = seen.find((x) => x.id === "worker_b");
  assert.equal(bCall.key, "builder");
  assert.equal(bCall.session, aCalls[0].session, "worker_a 与 worker_b 共享 builder 会话");
  assert.equal(seen.find((x) => x.id === "start").key, "lead");
  assert.equal(resolveWorkerSessionKey({ worker: " w1 " }), "w1");
  assert.equal(resolveWorkerSessionKey({ sessionKey: "s", role: "r" }), "s");
  assert.equal(resolveWorkerSessionKey({ role: "reviewer" }), "reviewer");
  assert.equal(resolveWorkerSessionKey({ id: "x" }), null);
  assert.equal(resolveWorkerSessionKey({}, {}, () => "fn-key"), "fn-key");
  assert.equal(resolveWorkerSessionKey({}, {}, () => { throw new Error("x"); }), null);
  assert.equal(pool.delete("builder"), true);
  assert.deepEqual(pool.keys(), ["lead"]);
  pool.clear();
  assert.equal(pool.size(), 0);

  // 不传 sessions 的旧用法：ctx 不含 workerKey/workerSession，行为完全兼容
  const plain = createSubagentAdapter({ run: async (node, input, ctx) => ({ hasWorker: "workerKey" in ctx }) });
  const out = await plain.execute({ id: "a" }, {}, {});
  assert.equal(out.hasWorker, false);
  assert.throws(() => createSubagentAdapter({ run: async () => ({}), sessions: {} }), /会话池/);
});

test("retry 策略：subagent 默认不因抛错重试（AI 质量靠评审/返工）；程序节点(tool/http/自定义非 AI)才按 bounds.retries 重试", async () => {
  // AI 节点：即使配置了 bounds.retries 且抛错，也默认不重试（不把「将就的产出」当成功，也不重复烧 token）
  const irAI = fixture("join-default");
  const aiNode = irAI.nodes.find((n) => n.id === "worker_a");
  aiNode.bounds = { retries: 3 };
  let aiCalls = 0;
  let retryEvents = 0;
  const aiAdapter = createSubagentAdapter({
    run: async (node) => {
      if (node.id === "start") return { task: "T" };
      if (node.id === "worker_a") { aiCalls += 1; throw Object.assign(new Error("ai provider error"), { code: "AI_BOOM" }); }
      return { result: "ok" };
    }
  });
  const rtAI = createRuntime();
  const idAI = rtAI.start(irAI, { adapters: [aiAdapter], onEvent: (e) => { if (e.type === "node/retry") retryEvents += 1; }, lease: { concurrency: 4 } });
  await waitFor(() => rtAI.state(idAI).status === "failed", { label: "ai run failed without retry" });
  const sAI = rtAI.state(idAI);
  assert.equal(aiCalls, 1, "subagent 默认只尝试一次");
  assert.equal(retryEvents, 0);
  assert.equal(sAI.nodes.worker_a.attempts, 1);
  assert.equal(sAI.nodes.worker_a.retryCount, 0);
  assert.equal(sAI.error.code, "AI_BOOM");

  // 程序节点（impl=tool，由 tool/http/自定义程序适配器执行）：bounds.retries 生效
  const irProg = fixture("join-default");
  const progNode = irProg.nodes.find((n) => n.id === "worker_a");
  progNode.impl = "tool";
  progNode.bounds = { retries: 2 };
  let progCalls = 0;
  const programAdapter = {
    name: "tool",
    canHandle: (node) => node.id === "worker_a" && node.impl === "tool",
    async execute() {
      progCalls += 1;
      if (progCalls <= 2) throw Object.assign(new Error(`proc fail ${progCalls}`), { code: "PROC_TEMP" });
      return { result: "P" };
    }
  };
  const rtP = createRuntime();
  const idP = rtP.start(irProg, { adapters: [programAdapter, baseAdapter()], lease: { concurrency: 4 } });
  await waitFor(() => rtP.state(idP).status === "completed", { label: "program node retried to success" });
  const sP = rtP.state(idP);
  assert.equal(progCalls, 3, "程序节点 1 次 + 2 次重试");
  assert.equal(sP.nodes.worker_a.attempts, 3);
  assert.equal(sP.nodes.worker_a.retryCount, 2);
});
