// P2 · forge-runtime 核心：并行、join 策略、暂停/恢复、停止、预算、onError 降级、调度确定性。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  createRuntime,
  createInitialState,
  resolveBudget,
  createSubagentAdapter,
  parseJoinStrategy
} from "../packages/forge-runtime/index.js";
import { next, nodeInputs } from "../packages/forge-runtime/scheduler.js";
import { validateIR } from "../packages/core-contracts/validate.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const fixture = (name) => read(`fixtures/${name}.json`);
const template = (name) => read(`templates/${name}.json`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(predicate, { timeout = 3000, interval = 2, label = "condition" } = {}) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error(`waitFor 超时：${label}`);
    await sleep(interval);
  }
}

function finalStatus(rt, id) {
  return rt.state(id).status;
}

test("并行：两个 worker 同时运行（lease.concurrency=4 时实测并发 2），join 汇总后输出到 output 节点", async () => {
  const rt = createRuntime();
  const events = [];
  let active = 0;
  let maxActive = 0;
  const adapter = createSubagentAdapter({
    run: async (node, input) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      try {
        if (node.id === "start") return { task: "T" };
        await sleep(10);
        return { result: `${node.id}(${input.task})` };
      } finally {
        active -= 1;
      }
    }
  });
  const id = rt.start(fixture("join-default"), { adapters: [adapter], onEvent: (e) => events.push(e), lease: { concurrency: 4 } });
  await waitFor(() => finalStatus(rt, id) === "completed");
  const s = rt.state(id);
  assert.equal(s.status, "completed");
  assert.equal(s.error, null);
  assert.equal(maxActive, 2, "worker_a 与 worker_b 应并发执行");
  assert.deepEqual(s.nodes.merge.output.merged, { left: "worker_a(T)", right: "worker_b(T)" });
  assert.deepEqual(s.nodes.answer.output, { text: s.nodes.merge.output.merged });
  assert.equal(s.usage.total.calls, 3);
  const started = events.filter((e) => e.type === "node/started").map((e) => e.nodeId);
  assert.ok(started.includes("worker_a") && started.includes("worker_b"));
  assert.deepEqual(events.at(-1).type, "run/finished");
  assert.equal(events.at(-1).status, "completed");
});

test("join 策略：quorum(1) 不等慢分支；all 必须等齐；parseJoinStrategy 支持 any / quorum(n) / nth", async () => {
  assert.deepEqual(parseJoinStrategy(undefined), { kind: "all", need: Infinity });
  assert.deepEqual(parseJoinStrategy("any"), { kind: "any", need: 1 });
  assert.deepEqual(parseJoinStrategy("quorum(2)"), { kind: "quorum", need: 2 });
  assert.deepEqual(parseJoinStrategy("nth(1)"), { kind: "quorum", need: 1 });
  assert.deepEqual(parseJoinStrategy("all"), { kind: "all", need: Infinity });

  const ir = fixture("join-default");
  delete ir.joins;
  ir.nodes.find((n) => n.id === "merge").join = { strategy: "quorum(1)" };
  const rt = createRuntime();
  const events = [];
  const adapter = createSubagentAdapter({
    run: async (node) => {
      if (node.id === "start") return { task: "T" };
      if (node.id === "worker_a") return { result: "A" };
      await sleep(30);
      return { result: "B" };
    }
  });
  const id = rt.start(ir, { adapters: [adapter], onEvent: (e) => events.push(e), lease: { concurrency: 4 } });
  await waitFor(() => finalStatus(rt, id) === "completed");
  const idxMergeStart = events.findIndex((e) => e.type === "node/started" && e.nodeId === "merge");
  const idxSlowDone = events.findIndex((e) => e.type === "node/finished" && e.nodeId === "worker_b");
  assert.ok(idxMergeStart >= 0 && idxSlowDone >= 0);
  assert.ok(idxMergeStart < idxSlowDone, "quorum(1)：merge 应在慢分支 worker_b 完成之前就启动");
  const s = rt.state(id);
  // 单输出端口的 join 直接把已到达的输入值作为输出；left 先到 → merged === "A"
  assert.equal(s.nodes.merge.output.merged, "A");
  assert.equal(s.nodes.answer.output.text, "A");
});

test("暂停/恢复：暂停后不再启动新节点，运行中的节点仍可完成；resume 后继续并完成", async () => {
  const rt = createRuntime();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const calls = [];
  const adapter = createSubagentAdapter({
    run: async (node, input) => {
      calls.push(node.id);
      if (node.id === "draft") {
        await gate;
        return { text: `ok:${input.topic}` };
      }
      return { text: "unexpected" };
    }
  });
  const id = rt.start(fixture("valid-minimal"), { adapters: [adapter], input: { topic: "hi" } });
  await waitFor(() => rt.state(id).nodes.draft.state === "running");
  assert.equal(rt.pause(id), true);
  assert.equal(rt.state(id).status, "paused");
  release();
  await waitFor(() => rt.state(id).nodes.draft.state === "completed");
  await sleep(20);
  let s = rt.state(id);
  assert.equal(s.status, "paused", "暂停状态下运行中的节点完成不应触发后续调度");
  assert.equal(s.nodes.answer.state, "idle");
  assert.equal(rt.pause(id), false, "已暂停时 pause 返回 false");
  assert.equal(rt.resume(id), true);
  await waitFor(() => finalStatus(rt, id) === "completed");
  s = rt.state(id);
  assert.equal(s.nodes.answer.state, "completed");
  assert.deepEqual(s.nodes.answer.output, { text: "ok:hi" });
  assert.deepEqual(calls, ["draft"]);
});

test("停止：取消信号送达运行中的适配器，未启动节点标记为 skipped，终态后不再写入成功", async () => {
  const rt = createRuntime();
  const events = [];
  const cancelled = [];
  const adapter = createSubagentAdapter({
    run: async (node, input, ctx) => {
      if (node.id === "start") return { task: "T" };
      return await new Promise((_, reject) => {
        ctx.signal.addEventListener("abort", () => reject(new Error("aborted by stop")));
      });
    },
    cancel: (token) => cancelled.push(token.nodeId)
  });
  const id = rt.start(fixture("join-default"), { adapters: [adapter], onEvent: (e) => events.push(e), lease: { concurrency: 4 } });
  await waitFor(() => {
    const s = rt.state(id);
    return s.nodes.worker_a?.state === "running" && s.nodes.worker_b?.state === "running";
  });
  const stopped = rt.stop(id, { reason: "user-stop" });
  assert.equal(stopped.status, "stopped");
  assert.equal(stopped.reason, "user-stop");
  await waitFor(() => rt.state(id).nodes.worker_a.state !== "running" && rt.state(id).nodes.worker_b.state !== "running");
  const s = rt.state(id);
  assert.deepEqual([...cancelled].sort(), ["worker_a", "worker_b"]);
  assert.equal(s.nodes.merge.state, "skipped");
  assert.equal(s.nodes.answer.state, "skipped");
  assert.notEqual(s.nodes.worker_a.state, "completed");
  assert.notEqual(s.nodes.worker_b.state, "completed");
  assert.equal(s.nodes.worker_a.output, undefined);
  // 幂等：再次 stop 不改变结果
  assert.equal(rt.stop(id).status, "stopped");
});

test("预算：ctx.consume 把总 tokens 打到超预算 → budget-exhausted；超限节点不计为成功，后续节点不再启动", async () => {
  const rt = createRuntime();
  const ir = fixture("valid-minimal");
  ir.contract.budget.tokens = 50;
  const adapter = createSubagentAdapter({
    run: async (node, input, ctx) => {
      const okBudget = ctx.consume({ tokens: 100 });
      assert.equal(okBudget, false);
      return { text: "should not count" };
    }
  });
  const id = rt.start(ir, { adapters: [adapter], input: { topic: "x" } });
  await waitFor(() => finalStatus(rt, id) === "budget-exhausted");
  const s = rt.state(id);
  assert.equal(s.status, "budget-exhausted");
  assert.equal(s.error.code, "BUDGET_EXHAUSTED");
  assert.equal(s.error.resource, "tokens");
  assert.equal(s.usage.total.tokens, 100);
  assert.notEqual(s.nodes.draft.state, "completed");
  assert.equal(s.nodes.draft.output, undefined);
  assert.equal(s.nodes.answer.state, "skipped");
});

test("预算：wallMs 用注入时钟判定；onError=default 的节点失败时采用 defaultOutput 降级并继续图", async () => {
  // wallMs
  let now = 1000;
  const rt = createRuntime();
  const slow = createSubagentAdapter({
    run: async (node) => {
      now += 5000;
      return { text: "done-before-clock-check" };
    }
  });
  const wallIr = fixture("valid-minimal");
  wallIr.contract.budget.wallMs = 2000;
  const id1 = rt.start(wallIr, { adapters: [slow], input: { topic: "x" }, clock: () => now });
  await waitFor(() => finalStatus(rt, id1) !== "running" && finalStatus(rt, id1) !== "paused");
  const s1 = rt.state(id1);
  assert.equal(s1.status, "budget-exhausted");
  assert.equal(s1.error.resource, "wallMs");
  assert.ok(s1.nodes.draft.state === "completed"); // 已完成的不回写为失败
  assert.equal(s1.nodes.answer.state, "skipped"); // 后续节点不再启动（终态统一记 skipped）

  // onError: default
  const r2 = createRuntime();
  const ir = fixture("valid-minimal");
  ir.nodes.find((n) => n.id === "draft").onError = "default";
  ir.nodes.find((n) => n.id === "draft").defaultOutput = { text: "fallback-text" };
  assert.equal(validateIR(ir).ok, true, JSON.stringify(validateIR(ir).errors));
  const failing = createSubagentAdapter({
    run: async () => {
      throw new Error("adapter exploded");
    }
  });
  const id2 = r2.start(ir, { adapters: [failing], input: { topic: "x" } });
  await waitFor(() => finalStatus(r2, id2) === "completed");
  const s2 = r2.state(id2);
  assert.equal(s2.nodes.draft.state, "completed");
  assert.equal(s2.nodes.draft.fallback, true);
  assert.equal(s2.nodes.draft.output.text, "fallback-text");
  assert.equal(s2.nodes.draft.error.message, "adapter exploded");
  assert.deepEqual(s2.nodes.answer.output, { text: "fallback-text" });

  // 没有 onError=default 的失败会让整个 run failed
  const r3 = createRuntime();
  const id3 = r3.start(fixture("valid-minimal"), { adapters: [failing], input: { topic: "x" } });
  await waitFor(() => finalStatus(r3, id3) === "failed");
  assert.equal(r3.state(id3).error.code, "ADAPTER_FAILED");
});

test("调度器 next 是纯函数且输入顺序无关：打乱 nodes / edges 后决策相同、nodeInputs 相同、不改状态与 IR", () => {
  const ir = fixture("join-default");
  const budget = resolveBudget(ir, {});
  const state = createInitialState(ir, { runId: "r1", budget, startedAt: 0 });
  state.nodes.start = { state: "completed", output: { task: "T" } };
  const stateBefore = JSON.stringify(state);
  const irBefore = JSON.stringify(ir);
  const a = next(state, ir);
  assert.deepEqual(a.ready, ["worker_a", "worker_b"]);
  assert.deepEqual(a.loopActions, []);
  assert.equal(a.complete, false);
  assert.deepEqual(nodeInputs(state, ir, "worker_a").inputs, { task: "T" });

  const shuffled = structuredClone(ir);
  shuffled.nodes.reverse();
  shuffled.edges.reverse();
  const b = next(state, shuffled);
  assert.deepEqual(b, a);
  assert.deepEqual(nodeInputs(state, shuffled, "worker_a").inputs, { task: "T" });
  assert.equal(JSON.stringify(state), stateBefore, "next 不得修改 state");
  assert.equal(JSON.stringify(ir), irBefore, "next 不得修改 ir");
  // 非 running 状态不产生动作
  assert.deepEqual(next({ ...state, status: "paused" }, ir).ready, []);
  assert.deepEqual(next({ ...state, status: "completed" }, ir).complete, true);
});

test("真实模板试跑（无需模型）：feature-slice 验收通过 → merge → report；验收失败 → 跳过 merge 走失败出口", async () => {
  const outputs = {
    clarify: { requirements: "R", open_questions: "" },
    write_contract: { contract_doc: "DOC" },
    implement: { change_summary: "SUM", patch_ref: "PATCH" },
    write_tests: { test_report: "TESTS", test_count: 3, tests_passed: true },
    acceptance_check: { accepted: true, reason: "ok" },
    merge: { merge_result: "MERGED-OK" }
  };
  const mk = (accepted) => {
    const ir = template("feature-slice");
    const called = [];
    const adapter = createSubagentAdapter({
      run: async (node) => {
        if (node.id === "acceptance_check") return { accepted, reason: accepted ? "ok" : "failed" };
        called.push(node.id);
        return structuredClone(outputs[node.id] ?? {});
      }
    });
    return { ir, adapter, called };
  };

  const rt = createRuntime();
  const pass = mk(true);
  const id1 = rt.start(pass.ir, { adapters: [pass.adapter], input: { request: "add feature" }, lease: { concurrency: 4 } });
  await waitFor(() => finalStatus(rt, id1) === "completed", { label: "feature-slice pass" });
  let s = rt.state(id1);
  assert.equal(s.status, "completed");
  assert.equal(s.nodes.route_accept.selectedPort, "pass");
  assert.equal(s.nodes.merge.state, "completed");
  assert.equal(s.nodes.report.output.text, "MERGED-OK");
  assert.ok(pass.called.includes("merge"));
  assert.equal(s.nodes.merge.output.merged, undefined);
  assert.equal(s.nodes.merge.output.merge_result, "MERGED-OK");
  assert.deepEqual(s.nodes.final_join.output, { final_text: "MERGED-OK" });

  const fail = mk(false);
  const id2 = rt.start(fail.ir, { adapters: [fail.adapter], input: { request: "add feature" }, lease: { concurrency: 4 } });
  await waitFor(() => finalStatus(rt, id2) === "completed", { label: "feature-slice fail" });
  s = rt.state(id2);
  assert.equal(s.status, "completed");
  assert.equal(s.nodes.route_accept.selectedPort, "fail");
  assert.equal(s.nodes.merge.state, "skipped");
  assert.equal(fail.called.includes("merge"), false, "验收失败时 merge 适配器绝不能被调用");
  assert.equal(s.nodes.final_join.state, "completed");
  assert.deepEqual(s.nodes.final_join.output, { final_text: "未交付：契约缺失或验收未通过" }); // 显式 outputMapping 给出可读原因
  assert.equal(s.nodes.report.output.text, "未交付：契约缺失或验收未通过");
});

test("验收补充：静态死锁在 start 前被拒绝（FORGE_E_DEADLOCK）；并行耗时≈最慢节点而非串行求和", async () => {
  const rt = createRuntime();
  assert.throws(
    () => rt.start(fixture("deadlock"), { adapters: [] }),
    (e) => e.code === "FORGE_E_DEADLOCK" && Array.isArray(e.diagnostics) && e.diagnostics.some((d) => d.code === "FORGE_E_DEADLOCK")
  );
  assert.equal(rt.listRuns().length, 0, "被拒绝的 start 不产生 run");

  // start 立即完成，worker_a / worker_b 各 60ms 并行；串行至少 120ms，并行约 60–80ms
  const adapter = createSubagentAdapter({
    run: async (node) => {
      if (node.id === "start") return { task: "T" };
      await sleep(60);
      return { result: node.id };
    }
  });
  const r2 = createRuntime();
  const t0 = Date.now();
  const id = r2.start(fixture("join-default"), { adapters: [adapter], lease: { concurrency: 4 } });
  await waitFor(() => finalStatus(r2, id) === "completed");
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 110, `并行耗时 ${elapsed}ms 应明显小于串行下界 120ms`);
});
