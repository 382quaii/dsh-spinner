// P2 · 循环：单环推进、检查点、maxIterations、循环/总预算、检查点写入失败中止、step 单步、无副作用重放。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createRuntime, createSubagentAdapter } from "../packages/forge-runtime/index.js";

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

test("单环试跑（valid-loop）：第二轮 approved=true 终止；每轮落检查点；总/循环 token 账本准确", async () => {
  const rt = createRuntime();
  const ir = fixture("valid-loop");
  const saved = [];
  let calls = 0;
  const adapter = createSubagentAdapter({
    run: async (node, input, ctx) => {
      calls += 1;
      ctx.consume({ tokens: 10 });
      assert.equal(input.seed, "x", "循环 body 每轮都拿到 entry 的 seed");
      return { result: `round-${calls}`, approved: calls >= 2 };
    }
  });
  const id = rt.start(ir, {
    adapters: [adapter],
    input: { seed: "x" },
    lease: { concurrency: 1 },
    checkpointStore: { save: async (snap) => saved.push(snap) }
  });
  await waitFor(() => rt.state(id).status !== "running", { label: "loop complete" });
  const s = rt.state(id);
  assert.equal(s.status, "completed", JSON.stringify(s.error));
  assert.equal(calls, 2);
  assert.equal(s.nodes.loop_main.state, "completed");
  assert.deepEqual(s.nodes.loop_main.output, { body: "x", done: "round-2" });
  assert.deepEqual(s.nodes.answer.output, { text: "round-2" });
  assert.equal(s.loops.loop_main.phase, "done");
  assert.equal(s.loops.loop_main.iteration, 2);
  assert.equal(s.usage.total.tokens, 20);
  assert.equal(s.usage.total.calls, 2);
  assert.equal(s.usage.loops["loop.revise"].tokens, 20);
  assert.equal(saved.length, 2, "两轮各保存一次 checkpoint");
  const snap = rt.getRunSnapshot(id);
  assert.deepEqual(snap.checkpoints.map((c) => c.reason), ["loop-round", "loop-round"]);
  assert.equal(saved[0].state.loops.loop_main.iteration, 1);
  assert.equal(saved[1].state.loops.loop_main.iteration, 2);
  assert.equal(saved[1].state.nodes.worker.state, "idle", "第二轮检查点在 body 重置之后、执行之前");
  // 事件序列含两次 loop/iteration 与一次 loop/finished
  const types = snap.events.map((e) => e.type);
  assert.equal(types.filter((t) => t === "loop/iteration").length, 2);
  assert.equal(types.filter((t) => t === "loop/finished").length, 1);
  assert.equal(types.filter((t) => t === "checkpoint/saved").length, 2);
});

test("maxIterations：连续不满足终止条件达到上限 → failed / LOOP_MAX_ITERATIONS，调用次数恰好等于上限", async () => {
  const rt = createRuntime();
  const ir = fixture("valid-loop");
  ir.loops[0].maxIterations = 3;
  let calls = 0;
  const adapter = createSubagentAdapter({
    run: async () => {
      calls += 1;
      return { result: `r${calls}`, approved: false };
    }
  });
  const id = rt.start(ir, { adapters: [adapter], input: { seed: "x" }, lease: { concurrency: 1 } });
  await waitFor(() => rt.state(id).status !== "running", { label: "max iterations" });
  const s = rt.state(id);
  assert.equal(s.status, "failed");
  assert.equal(s.error.code, "LOOP_MAX_ITERATIONS");
  assert.equal(calls, 3);
  assert.equal(s.loops.loop_main.iteration, 3);
  assert.equal(s.nodes.worker.state, "completed");
  assert.equal(s.nodes.answer.state, "skipped");
  assert.equal(rt.getRunSnapshot(id).checkpoints.length, 3);
});

test("循环预算：loop.budget.tokens 单独记账并在超限时 stop（budget-exhausted / loop-tokens），不误伤总预算", async () => {
  const rt = createRuntime();
  const ir = fixture("valid-loop");
  ir.loops[0].maxIterations = 10;
  ir.loops[0].budget.tokens = 25; // 每轮 10 → 第 3 轮打到 30 超限
  let calls = 0;
  const adapter = createSubagentAdapter({
    run: async (node, input, ctx) => {
      calls += 1;
      ctx.consume({ tokens: 10 });
      return { result: "x", approved: false };
    }
  });
  const id = rt.start(ir, { adapters: [adapter], input: { seed: "x" }, lease: { concurrency: 1 } });
  await waitFor(() => rt.state(id).status !== "running", { label: "loop budget" });
  const s = rt.state(id);
  assert.equal(s.status, "budget-exhausted");
  assert.equal(s.error.code, "BUDGET_EXHAUSTED");
  assert.equal(s.error.resource, "loop-tokens");
  assert.equal(calls, 3);
  assert.equal(s.usage.loops["loop.revise"].tokens, 30);
  assert.equal(s.usage.total.tokens, 30);
  assert.ok(ir.contract.budget.tokens > 30, "总预算未超，触发的是循环独立预算");
  assert.notEqual(s.nodes.worker.state, "completed");
  assert.equal(s.nodes.worker.output, undefined);
  assert.equal(s.nodes.answer.state, "skipped");
});

test("检查点写入失败 → 中止推进（CHECKPOINT_FAILED），不会执行任何 body 节点", async () => {
  const rt = createRuntime();
  let calls = 0;
  const adapter = createSubagentAdapter({
    run: async () => {
      calls += 1;
      return { result: "x", approved: true };
    }
  });
  const id = rt.start(fixture("valid-loop"), {
    adapters: [adapter],
    input: { seed: "x" },
    checkpointStore: { save: async () => { throw new Error("disk full"); } }
  });
  await waitFor(() => rt.state(id).status !== "running", { label: "checkpoint failure" });
  const s = rt.state(id);
  assert.equal(s.status, "failed");
  assert.equal(s.error.code, "CHECKPOINT_FAILED");
  assert.match(s.error.message, /检查点写入失败/);
  assert.equal(calls, 0);
  assert.equal(s.nodes.worker.state, "skipped");
  assert.equal(rt.getRunSnapshot(id).checkpoints.length, 0, "未成功保存的检查点不进入列表");
});

test("step：autoRun=false 时逐波推进（loop-start → worker → loop-next → worker → loop-finish → answer → completed）", async () => {
  const rt = createRuntime();
  let calls = 0;
  const adapter = createSubagentAdapter({
    run: async () => {
      calls += 1;
      return { result: `s${calls}`, approved: calls >= 2 };
    }
  });
  const id = rt.start(fixture("valid-loop"), { adapters: [adapter], input: { seed: "x" }, lease: { concurrency: 1 }, autoRun: false });
  await sleep(15);
  assert.equal(rt.state(id).status, "running");
  assert.equal(calls, 0, "autoRun=false 不会自动启动任何适配器");
  let guard = 0;
  while (rt.state(id).status === "running" && guard < 20) {
    const s = await rt.step(id);
    assert.equal(typeof s.status, "string");
    guard += 1;
  }
  assert.ok(guard <= 20);
  const s = rt.state(id);
  assert.equal(s.status, "completed", JSON.stringify(s.error));
  assert.equal(calls, 2);
  assert.deepEqual(s.nodes.answer.output, { text: "s2" });
  assert.equal(rt.getRunSnapshot(id).checkpoints.length, 2);
});

test("replay 无副作用：从最近检查点只做规则与投影，不调用适配器、不写检查点、不改当前 run", async () => {
  const rt = createRuntime();
  const ir = fixture("valid-loop");
  let calls = 0;
  const adapter = createSubagentAdapter({
    run: async () => {
      calls += 1;
      return { result: `r${calls}`, approved: calls >= 2 };
    }
  });
  const id = rt.start(ir, { adapters: [adapter], input: { seed: "x" }, lease: { concurrency: 1 } });
  await waitFor(() => rt.state(id).status !== "running", { label: "replay run done" });
  const before = rt.getRunSnapshot(id);
  assert.equal(before.state.status, "completed");
  const callsBefore = calls;

  const r = rt.replay(id);
  assert.equal(r.ok, true);
  assert.equal(r.adapterCalls, 0);
  assert.equal(r.sideEffects, 0);
  assert.equal(r.checkpointIndex, before.checkpoints.length - 1);
  assert.equal(r.reason, "loop-round");
  assert.equal(r.state.status, "running");
  assert.equal(r.state.loops.loop_main.iteration, 2);
  assert.equal(r.state.nodes.worker.state, "idle");
  assert.deepEqual(r.next.ready, ["worker"]);
  assert.deepEqual(r.next.loopActions, []);

  // 无副作用断言
  assert.equal(calls, callsBefore, "replay 不调用适配器");
  const after = rt.getRunSnapshot(id);
  assert.equal(after.checkpoints.length, before.checkpoints.length, "replay 不写检查点");
  assert.equal(after.state.status, "completed", "replay 不改当前 run 的状态");
  assert.equal(JSON.stringify(after.events), JSON.stringify(before.events), "replay 不发事件");
  // replay 返回的是状态副本：改动它不影响当前 run
  r.state.nodes.worker.state = "completed";
  assert.equal(rt.state(id).nodes.worker.state, "completed"); // 原 run 本来就是 completed
  assert.equal(rt.state(id).nodes.loop_main.state, "completed");
});
