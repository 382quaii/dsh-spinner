// P7 · A1：contractTests 真实重跑（可注入 runner）—— standalone + runtime 集成。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  createRuntime,
  createSubagentAdapter,
  runContractTests,
  collectContractTests,
  normalizeContractTestsOptions,
  normalizeContractTestOutcome,
  CONTRACT_TEST_ERROR_CODES,
  CONTRACT_TESTS_POLICIES,
  DEFAULT_CONTRACT_TEST_TIMEOUT_MS
} from "../packages/forge-runtime/index.js";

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
const passTest = { id: "t-pass", description: "draft 节点存在", assert: { type: "node-exists", match: { id: "draft" } } };
const passTest2 = { id: "t-pass-2", description: "draft 输出 text", assert: { type: "node-schema-required", node: "draft", direction: "output", fields: ["text"] } };
const passTest3 = { id: "t-pass-3", description: "输入到 draft 的边存在", assert: { type: "edge-exists", from: { node: "user_input", port: "topic" }, to: { node: "draft", port: "topic" } } };
const failTest = { id: "t-fail", description: "不存在的节点", assert: { type: "node-exists", match: { id: "nope" } } };
const withTests = (tests) => {
  const ir = fixture("valid-minimal");
  ir.contract.contractTests = tests;
  return ir;
};
const adapter = (calls = []) => createSubagentAdapter({ run: async (node) => { calls.push(node.id); return { text: "hello" }; } });

test("三个启动模板：builtin runner 重跑全部声明的 contractTests（无需模型/网络），逐项结果落报告", async () => {
  for (const name of ["feature-slice", "repair-review-merge", "research-brief"]) {
    const ir = template(name);
    const tests = collectContractTests(ir);
    assert.ok(tests.length >= 3, name);
    const report = await runContractTests(ir);
    assert.equal(report.ok, true, name);
    assert.equal(report.status, "passed");
    assert.equal(report.mode, "builtin");
    assert.equal(report.runnerName, "builtin");
    assert.equal(report.policy, "record");
    assert.equal(report.total, tests.length);
    assert.equal(report.passed, tests.length);
    assert.equal(report.failed + report.errored + report.timedOut + report.skipped + report.cancelled, 0);
    assert.equal(report.results.length, tests.length);
    assert.deepEqual(report.results.map((r) => r.id), tests.map((t) => t.id));
    for (const r of report.results) {
      assert.equal(r.ok, true);
      assert.equal(r.status, "pass");
      assert.equal(typeof r.reason, "string");
      assert.equal(typeof r.durationMs, "number");
      assert.equal(r.assertionType, tests.find((t) => t.id === r.id).assert.type);
    }
    assert.equal(report.gate.ok, true);
    assert.equal(report.gate.applicable, true);
    assert.equal(report.gate.blocking, false);
    assert.equal(report.gate.failedCount, 0);
    assert.equal(report.templateId, ir.manifest.id);
    assert.ok(report.finishedAt >= report.startedAt);
  }
});

test("结果归一化与计数：pass/fail/error/timeout/skipped/bad-result 各自归类，skipped 不算通过", async () => {
  const ids = ["pass", "false", "obj-err", "skipped", "throw", "undef", "timeout-out", "evidence"];
  const tests = ids.map((id) => ({ id, description: id, assert: { type: "ir-field", path: "x", equals: 1 } }));
  const ir = { manifest: { id: "tpl.synthetic" }, contract: { contractTests: tests } };
  const runner = (t) => {
    switch (t.id) {
      case "pass": return true;
      case "false": return false;
      case "obj-err": return { ok: false, reason: "断言不成立", error: { code: "E_ASSERT", message: "bad" } };
      case "skipped": return { skipped: true, reason: "不适用" };
      case "throw": throw Object.assign(new Error("boom"), { code: "E_BOOM" });
      case "undef": return undefined;
      case "timeout-out": return { status: "timeout", reason: "外部超时" };
      case "evidence": return { ok: true, evidence: { stdout: "ok", nested: { a: 1 } }, output: "raw output" };
      default: return true;
    }
  };
  const report = await runContractTests(ir, { runner });
  assert.equal(report.ok, false);
  assert.equal(report.status, "failed");
  assert.equal(report.total, ids.length);
  assert.equal(report.passed, 2);
  assert.equal(report.failed, 2);
  assert.equal(report.timedOut, 1);
  assert.equal(report.skipped, 1);
  assert.equal(report.errored, 2);
  const byId = Object.fromEntries(report.results.map((r) => [r.id, r]));
  assert.equal(byId.pass.status, "pass");
  assert.equal(byId.false.status, "fail");
  assert.equal(byId["obj-err"].status, "fail");
  assert.equal(byId["obj-err"].reason, "断言不成立");
  assert.equal(byId["obj-err"].error.code, "E_ASSERT");
  assert.equal(byId.skipped.status, "skipped");
  assert.equal(byId.skipped.ok, false);
  assert.equal(byId.throw.status, "error");
  assert.equal(byId.throw.error.code, "E_BOOM");
  assert.equal(byId.throw.reason, "boom");
  assert.equal(byId.undef.status, "error");
  assert.equal(byId.undef.error.code, CONTRACT_TEST_ERROR_CODES.BAD_RESULT);
  assert.equal(byId["timeout-out"].status, "timeout");
  assert.equal(byId.evidence.ok, true);
  assert.deepEqual(byId.evidence.evidence, { stdout: "ok", nested: { a: 1 } });
  assert.equal(byId.evidence.output, "raw output");
  assert.deepEqual(report.gate.failedIds, ["false", "obj-err", "skipped", "throw", "undef", "timeout-out"]);
  assert.equal(report.gate.failedCount, 6);
  assert.equal(report.gate.blocking, false, "policy=record 不阻断");
  // policy=fail 只改变 gate.blocking，不影响结果本身
  const reportFail = await runContractTests(ir, { runner, policy: "fail" });
  assert.equal(reportFail.gate.blocking, true);
  assert.equal(reportFail.gate.policy, "fail");
  // 归一化直接调用
  assert.deepEqual(normalizeContractTestOutcome(true), { status: "pass", ok: true });
  assert.equal(normalizeContractTestOutcome(false).status, "fail");
  assert.equal(normalizeContractTestOutcome({ pass: true }).ok, true);
  assert.equal(normalizeContractTestOutcome(42).error.code, CONTRACT_TEST_ERROR_CODES.BAD_RESULT);
});

test("注入 runner：函数 / {name,run} / {execute} 三种形式；ctx 带 ir/templateId/test/testIndex/timeoutMs/evaluate/context", async () => {
  const ir = template("feature-slice");
  const tests = collectContractTests(ir);
  const seen = [];
  const runner = {
    name: "fake-cli-runner",
    async run(test, ctx) {
      seen.push({ id: test.id, index: ctx.testIndex, sameIr: ctx.ir === ir, templateId: ctx.templateId, timeoutMs: ctx.timeoutMs, hasSignal: !!ctx.signal, context: ctx.context, eval: ctx.evaluate().ok, evaluateArg: typeof ctx.evaluate });
      assert.equal(typeof ctx.evaluate, "function");
      assert.equal(ctx.evaluate().ok, true, "注入 runner 仍可用 ctx.evaluate 做本地确定性断言");
      return { ok: true, evidence: { ran: test.id }, output: "line1\nline2" };
    }
  };
  const report = await runContractTests(ir, { runner, timeoutMs: 1234, context: { env: "ci" }, signal: new AbortController().signal });
  assert.equal(report.ok, true);
  assert.equal(report.mode, "injected");
  assert.equal(report.runnerName, "fake-cli-runner");
  assert.equal(report.passed, tests.length);
  assert.equal(seen.length, tests.length);
  assert.deepEqual(seen.map((s) => s.id), tests.map((t) => t.id));
  assert.ok(seen.every((s) => s.index >= 0 && s.sameIr && s.templateId === ir.manifest.id && s.timeoutMs === 1234 && s.hasSignal && s.eval === true && s.context.env === "ci" && s.evaluateArg === "function"));
  assert.deepEqual(report.results[0].evidence, { ran: tests[0].id });
  assert.equal(report.results[0].output, "line1\nline2");

  const fnReport = await runContractTests(ir, { runner: async function myRunner() { return true; } });
  assert.equal(fnReport.ok, true);
  assert.equal(fnReport.runnerName, "myRunner");
  const execReport = await runContractTests(ir, { runner: { name: "exec-obj", execute: async () => true } });
  assert.equal(execReport.ok, true);
  assert.equal(execReport.runnerName, "exec-obj");
  const anonymousReport = await runContractTests(ir, { runner: async () => true });
  assert.equal(anonymousReport.mode, "injected");
  assert.equal(anonymousReport.ok, true);
});

test("超时与取消：单条 test.timeoutMs 覆盖默认；超时后继续后续测试；AbortSignal 取消剩余测试", async () => {
  const ir = {
    manifest: { id: "tpl.slow" },
    contract: {
      contractTests: [
        { id: "slow", description: "慢", assert: {} },
        { id: "fast", description: "快", assert: {} },
        { id: "slow-override", description: "单条短超时", timeoutMs: 10, assert: {} }
      ]
    }
  };
  const report = await runContractTests(ir, {
    timeoutMs: 25,
    runner: async (t) => {
      if (t.id === "fast") return true;
      await sleep(t.id === "slow" ? 120 : 80);
      return true;
    }
  });
  assert.equal(report.ok, false);
  assert.equal(report.status, "failed");
  assert.equal(report.timedOut, 2);
  assert.equal(report.passed, 1);
  const byId = Object.fromEntries(report.results.map((r) => [r.id, r]));
  assert.equal(byId.slow.status, "timeout");
  assert.equal(byId.slow.error.code, CONTRACT_TEST_ERROR_CODES.TIMEOUT);
  assert.equal(byId.fast.status, "pass");
  assert.equal(byId["slow-override"].status, "timeout");

  const ac = new AbortController();
  let calls = 0;
  const cancelled = await runContractTests(ir, {
    signal: ac.signal,
    timeoutMs: 1000,
    runner: async () => {
      calls += 1;
      ac.abort("user-stop");
      return true;
    }
  });
  assert.equal(calls, 1, "abort 后剩余测试不再调用 runner");
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.cancelled, 3);
  assert.equal(cancelled.passed, 0);
  assert.ok(cancelled.results.every((r) => r.status === "cancelled" && r.error.code === CONTRACT_TEST_ERROR_CODES.ABORTED));

  const pre = new AbortController();
  pre.abort();
  const preReport = await runContractTests(ir, { signal: pre.signal, runner: async () => { throw new Error("should not run"); } });
  assert.equal(preReport.cancelled, 3);
  assert.equal(preReport.ok, false);
});

test("选项校验与边界：默认值 / enabled:false / 非法 policy、timeoutMs、runner 均拒绝；0 条声明返回 none", async () => {
  assert.deepEqual(normalizeContractTestsOptions(undefined), { enabled: true, runner: null, runnerName: "builtin", timeoutMs: DEFAULT_CONTRACT_TEST_TIMEOUT_MS, policy: "record" });
  assert.equal(normalizeContractTestsOptions(false).enabled, false);
  assert.equal(normalizeContractTestsOptions(true).enabled, true);
  assert.equal(normalizeContractTestsOptions({ enabled: false, policy: "fail" }).enabled, false);
  assert.equal(normalizeContractTestsOptions({ timeoutMs: 0 }).timeoutMs, 0);
  assert.equal(normalizeContractTestsOptions({ runner: () => true }).runnerName, "runner");
  assert.equal(normalizeContractTestsOptions({ runner: { name: "r1", run() {} } }).runnerName, "r1");
  assert.equal(normalizeContractTestsOptions({ runner: { name: "r2", execute() {} } }).runnerName, "r2");
  assert.throws(() => normalizeContractTestsOptions("yes"), /contractTests 选项/);
  assert.throws(() => normalizeContractTestsOptions({ policy: "ignore" }), /policy/);
  assert.throws(() => normalizeContractTestsOptions({ timeoutMs: -1 }), /timeoutMs/);
  assert.throws(() => normalizeContractTestsOptions({ timeoutMs: NaN }), /timeoutMs/);
  assert.throws(() => normalizeContractTestsOptions({ timeoutMs: Infinity }), /timeoutMs/);
  assert.throws(() => normalizeContractTestsOptions({ runner: {} }), /runner/);
  assert.throws(() => normalizeContractTestsOptions({ runner: 42 }), /runner/);
  assert.deepEqual([...CONTRACT_TESTS_POLICIES], ["record", "fail"]);

  const none = await runContractTests({ contract: {} });
  assert.equal(none.ok, false, "没有声明不算通过");
  assert.equal(none.status, "none");
  assert.equal(none.total, 0);
  assert.equal(none.gate.applicable, false);
  assert.equal(none.gate.blocking, false);
  assert.deepEqual(none.results, []);
  await assert.rejects(() => runContractTests({ contract: {} }, { policy: "nope" }), /policy/);
  await assert.rejects(() => runContractTests({ contract: {} }, { timeoutMs: -5 }), /timeoutMs/);
  await assert.rejects(() => runContractTests({ contract: {} }, { runner: {} }), /runner/);
});

test("runtime 集成：默认 record 策略下 builtin 重跑通过，结果写入 runState 且事件在节点之前", async () => {
  const calls = [];
  const rt = createRuntime();
  const events = [];
  const ir = withTests([passTest, passTest2, passTest3]);
  const id = rt.start(ir, { adapters: [adapter(calls)], input: { topic: "hi" }, onEvent: (e) => events.push(e) });
  await waitFor(() => rt.state(id).status === "completed", { label: "completed" });
  const s = rt.state(id);
  assert.equal(s.status, "completed");
  assert.deepEqual(calls, ["draft"]);
  assert.equal(s.contractTests.status, "passed");
  assert.equal(s.contractTests.ok, true);
  assert.equal(s.contractTests.total, 3);
  assert.equal(s.contractTests.passed, 3);
  assert.equal(s.contractTests.policy, "record");
  assert.equal(s.contractTests.mode, "builtin");
  assert.equal(s.contractTests.gate.ok, true);
  assert.equal(s.contractTests.gate.blocking, false);
  assert.equal(s.contractTests.templateId, ir.manifest.id);
  assert.equal(s.contractTests.results.length, 3);
  const types = events.map((e) => e.type);
  assert.equal(types[0], "run/started");
  assert.ok(types.indexOf("contractTests/started") > 0);
  assert.equal(types.filter((t) => t === "contractTests/result").length, 3);
  const finishIdx = types.indexOf("contractTests/finished");
  const firstNodeIdx = types.indexOf("node/started");
  assert.ok(finishIdx > 0 && firstNodeIdx > finishIdx, "contractTests 必须先于所有节点完成");
  const finished = events[finishIdx];
  assert.equal(finished.ok, true);
  assert.equal(finished.total, 3);
  assert.equal(finished.gate.ok, true);
  // getRunSnapshot 也带 contractTests 与事件（可审计）
  const snap = rt.getRunSnapshot(id);
  assert.equal(snap.state.contractTests.status, "passed");
  assert.equal(snap.events.filter((e) => e.type === "contractTests/result").length, 3);
  // 外部修改 snapshot 不影响运行态
  snap.state.contractTests.results[0].status = "fail";
  assert.equal(rt.state(id).contractTests.results[0].status, "pass");
});

test("runtime 集成：失败默认只记录（record）——run 仍完成，gate 可读 failedIds，不偷偷当通过", async () => {
  const rt = createRuntime();
  const events = [];
  const ir = withTests([passTest, failTest, passTest3]);
  const id = rt.start(ir, { adapters: [adapter()], input: { topic: "hi" }, onEvent: (e) => events.push(e) });
  await waitFor(() => rt.state(id).status === "completed", { label: "completed despite record failure" });
  const s = rt.state(id);
  assert.equal(s.status, "completed");
  assert.equal(s.contractTests.status, "failed");
  assert.equal(s.contractTests.ok, false);
  assert.equal(s.contractTests.total, 3);
  assert.equal(s.contractTests.passed, 2);
  assert.equal(s.contractTests.failed, 1);
  assert.deepEqual(s.contractTests.gate.failedIds, ["t-fail"]);
  assert.equal(s.contractTests.gate.failedCount, 1);
  assert.equal(s.contractTests.gate.ok, false);
  assert.equal(s.contractTests.gate.blocking, false);
  assert.equal(s.contractTests.policy, "record");
  const failedResult = s.contractTests.results.find((r) => r.id === "t-fail");
  assert.equal(failedResult.status, "fail");
  assert.match(failedResult.reason, /nope/);
  const finish = events.find((e) => e.type === "contractTests/finished");
  assert.equal(finish.ok, false);
  assert.equal(finish.gate.blocking, false);
  // 节点仍然执行完成
  assert.equal(s.nodes.draft.state, "completed");
  assert.equal(s.nodes.answer.state, "completed");
});

test("runtime 集成：policy=fail 阻断并失败（CONTRACT_TESTS_FAILED）——不启动任何节点，错误带 failedIds", async () => {
  const rt = createRuntime();
  const events = [];
  const calls = [];
  const ir = withTests([passTest, failTest, passTest3]);
  const id = rt.start(ir, { adapters: [adapter(calls)], input: { topic: "hi" }, onEvent: (e) => events.push(e), contractTests: { policy: "fail" } });
  await waitFor(() => rt.state(id).status === "failed", { label: "failed by contract tests" });
  const s = rt.state(id);
  assert.equal(s.status, "failed");
  assert.equal(s.error.code, "CONTRACT_TESTS_FAILED");
  assert.deepEqual(s.error.failedIds, ["t-fail"]);
  assert.equal(s.error.failedCount, 1);
  assert.equal(s.error.policy, "fail");
  assert.match(s.error.message, /2\/3/);
  assert.equal(s.contractTests.status, "failed");
  assert.equal(s.contractTests.gate.blocking, true);
  assert.equal(s.contractTests.policy, "fail");
  assert.equal(calls.length, 0, "被阻断后不得调用任何适配器");
  for (const n of Object.values(s.nodes)) assert.equal(n.state, "skipped");
  const types = events.map((e) => e.type);
  assert.equal(types.includes("node/started"), false);
  assert.equal(types.includes("contractTests/finished"), true);
  assert.equal(types.at(-1), "run/finished");
  assert.equal(events.at(-1).status, "failed");
  assert.equal(events.at(-1).error.code, "CONTRACT_TESTS_FAILED");
});

test("runtime 集成：no-declared / disabled 不偷偷通过也不阻断；autoRun:false 时首次 step 先跑 contractTests；注入 runner 生效", async () => {
  // 未声明
  const rt0 = createRuntime();
  const ev0 = [];
  const id0 = rt0.start(fixture("valid-minimal"), { adapters: [adapter()], input: { topic: "hi" }, onEvent: (e) => ev0.push(e) });
  await waitFor(() => rt0.state(id0).status === "completed");
  assert.equal(rt0.state(id0).contractTests.status, "not-declared");
  assert.equal(rt0.state(id0).contractTests.total, 0);
  assert.equal(rt0.state(id0).contractTests.gate.applicable, false);
  assert.equal(ev0.some((e) => e.type.startsWith("contractTests/")), false);

  // 显式关闭
  const rt1 = createRuntime();
  const ev1 = [];
  const id1 = rt1.start(withTests([passTest, failTest, passTest3]), { adapters: [adapter()], input: { topic: "hi" }, onEvent: (e) => ev1.push(e), contractTests: false });
  await waitFor(() => rt1.state(id1).status === "completed");
  assert.equal(rt1.state(id1).contractTests.status, "disabled");
  assert.equal(rt1.state(id1).contractTests.policy, "record");
  assert.equal(ev1.some((e) => e.type.startsWith("contractTests/")), false);

  // autoRun:false + step 先跑测试
  const rt2 = createRuntime();
  const seenRunner = [];
  const id2 = rt2.start(withTests([failTest, passTest, passTest3]), {
    adapters: [adapter()], input: { topic: "hi" }, autoRun: false,
    contractTests: { policy: "record", timeoutMs: 500, runnerName: "ci-checker", runner: async (test, ctx) => { seenRunner.push({ id: test.id, tid: ctx.templateId, evaluated: ctx.evaluate().ok }); return test.id !== "t-fail"; } }
  });
  let s2 = rt2.state(id2);
  assert.equal(s2.contractTests.status, "pending");
  assert.equal(s2.nodes.draft.state, "idle");
  await rt2.step(id2);
  s2 = rt2.state(id2);
  assert.equal(s2.contractTests.status, "failed");
  assert.equal(s2.contractTests.mode, "injected");
  assert.equal(s2.contractTests.runnerName, "ci-checker");
  assert.equal(s2.contractTests.gate.blocking, false);
  assert.equal(s2.contractTests.results.find((r) => r.id === "t-fail").status, "fail");
  assert.equal(seenRunner.length, 3);
  assert.ok(seenRunner.every((x) => x.tid === rt2.state(id2).contractTests.templateId && typeof x.evaluated === "boolean"));
  assert.equal(s2.nodes.user_input.state, "completed", "step 在测试之后继续推进了一个系统节点");
  await rt2.step(id2);
  assert.equal(rt2.state(id2).nodes.draft.state, "completed", "下一次 step 执行 draft 适配器节点");
  rt2.stop(id2);
});

test("runtime 集成：contractTests 运行中 stop → 取消测试并停止 run，不产生 CONTRACT_TESTS_FAILED", async () => {
  const rt = createRuntime();
  const events = [];
  const ir = withTests([passTest, passTest2, passTest3]);
  const id = rt.start(ir, {
    adapters: [adapter()], input: { topic: "hi" }, onEvent: (e) => events.push(e),
    contractTests: { policy: "fail", timeoutMs: 5000, runner: async (test, ctx) => new Promise((resolve, reject) => { ctx.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { code: "CONTRACT_TEST_ABORTED" }))); }) }
  });
  await waitFor(() => rt.state(id).contractTests.status === "running", { label: "contract tests running" });
  rt.stop(id, { reason: "user-cancel" });
  await sleep(15);
  const s = rt.state(id);
  assert.equal(s.status, "stopped");
  assert.equal(s.reason, "user-cancel");
  assert.equal(s.error, null);
  assert.equal(s.contractTests.status, "cancelled");
  assert.equal(s.contractTests.ok, false);
  assert.equal(s.contractTests.cancelled, 3);
  assert.equal(s.nodes.draft.state, "skipped");
  assert.equal(events.some((e) => e.type === "run/finished" && e.status === "failed"), false);
  const types = events.map((e) => e.type);
  assert.ok(types.includes("run/finished"));
  assert.equal(events.filter((e) => e.type === "run/finished").length, 1);
});
