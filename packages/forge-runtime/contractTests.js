// contractTests 真实重跑（P7 · A1）：可注入 runner 执行模板声明的契约测试，产出可审计的逐项结果。
// 默认 builtin runner 只做本地确定性断言求值（evaluateAssertion），不联网、不调模型、不起子进程；
// 真实外部执行（命令 / 模型 / 脚本）必须由调用方注入 runner（函数或 {name, run/execute} 对象）。
// 本模块只负责「执行 + 归一化结果 + 超时/取消」；写入 runState/audit 与门禁由 runtime 负责。

import { evaluateAssertion } from "../forge-authoring/validate-template.js";

export const CONTRACT_TESTS_POLICIES = Object.freeze(["record", "fail"]);
export const DEFAULT_CONTRACT_TEST_TIMEOUT_MS = 5000;
export const CONTRACT_TEST_ERROR_CODES = Object.freeze({
  TIMEOUT: "CONTRACT_TEST_TIMEOUT",
  ABORTED: "CONTRACT_TEST_ABORTED",
  RUNNER_ERROR: "CONTRACT_TEST_ERROR",
  BAD_RESULT: "CONTRACT_TEST_BAD_RESULT"
});
const MAX_EVIDENCE_CHARS = 4000;

/** 收集 IR 声明的 contractTests（contract.contractTests；与 validateTemplate 读取位置一致）。 */
export function collectContractTests(ir) {
  const tests = ir?.contract?.contractTests;
  return Array.isArray(tests) ? tests : [];
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function safeValue(v) {
  if (v === undefined) return undefined;
  try {
    const text = JSON.stringify(v);
    if (text === undefined) return String(v);
    if (text.length > MAX_EVIDENCE_CHARS) return text.slice(0, MAX_EVIDENCE_CHARS) + "…[truncated]";
    return JSON.parse(text);
  } catch {
    return String(v);
  }
}

function messageOf(err) {
  return String(err?.message ?? err ?? "unknown error");
}

/**
 * 归一化 contractTests 运行时选项。
 * raw: undefined/null/true → 默认开启（有声明则跑）；false → 关闭；对象 {enabled?, runner?, timeoutMs?, policy?, runnerName?}
 */
export function normalizeContractTestsOptions(raw) {
  const base = { enabled: true, runner: null, runnerName: "builtin", timeoutMs: DEFAULT_CONTRACT_TEST_TIMEOUT_MS, policy: "record" };
  if (raw === undefined || raw === null || raw === true) return base;
  if (raw === false) return { ...base, enabled: false };
  if (!isPlainObject(raw)) throw new TypeError("contractTests 选项必须是 false | true | 对象");
  const out = { ...base };
  out.enabled = raw.enabled !== false;
  const policy = raw.policy ?? "record";
  if (!CONTRACT_TESTS_POLICIES.includes(policy)) throw new TypeError(`contractTests.policy 只能是 ${CONTRACT_TESTS_POLICIES.join(" | ")}`);
  out.policy = policy;
  const timeoutMs = raw.timeoutMs === undefined ? DEFAULT_CONTRACT_TEST_TIMEOUT_MS : Number(raw.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) throw new TypeError("contractTests.timeoutMs 必须是 ≥ 0 的有限数字（0 = 不超时）");
  out.timeoutMs = timeoutMs;
  if (raw.runner !== undefined && raw.runner !== null) {
    const r = raw.runner;
    const valid = typeof r === "function" || (isPlainObject(r) && (typeof r.run === "function" || typeof r.execute === "function"));
    if (!valid) throw new TypeError("contractTests.runner 必须是函数或 { name?, run(test, ctx) / execute(test, ctx) } 对象");
    out.runner = r;
    out.runnerName = typeof raw.runnerName === "string" && raw.runnerName ? raw.runnerName : (typeof r === "function" ? (r.name || "injected") : (r.name || "injected"));
  }
  return out;
}

/** 把 runner 的返回值归一化成 { status, ok, reason, error?, evidence?, output? }。 */
export function normalizeContractTestOutcome(raw) {
  if (raw === true) return { status: "pass", ok: true };
  if (raw === false) return { status: "fail", ok: false, reason: "未通过" };
  if (isPlainObject(raw)) {
    if (raw.skipped === true || raw.status === "skipped") {
      return { status: "skipped", ok: false, reason: typeof raw.reason === "string" && raw.reason ? raw.reason : "skipped" };
    }
    const ok = raw.ok === true || raw.pass === true || raw.status === "pass" || raw.status === "passed";
    let status;
    if (ok) status = "pass";
    else if (raw.status === "timeout") status = "timeout";
    else if (raw.status === "error") status = "error";
    else status = "fail";
    const out = { status, ok: status === "pass", reason: typeof raw.reason === "string" ? raw.reason : typeof raw.message === "string" ? raw.message : undefined };
    if (!out.reason) delete out.reason;
    if (raw.error !== undefined) {
      if (isPlainObject(raw.error)) out.error = { code: typeof raw.error.code === "string" ? raw.error.code : CONTRACT_TEST_ERROR_CODES.RUNNER_ERROR, message: messageOf(raw.error) };
      else out.error = { code: CONTRACT_TEST_ERROR_CODES.RUNNER_ERROR, message: messageOf(raw.error) };
    }
    if (raw.evidence !== undefined) out.evidence = safeValue(raw.evidence);
    if (raw.output !== undefined) out.output = safeValue(raw.output);
    return out;
  }
  return {
    status: "error",
    ok: false,
    reason: `runner 返回值非法（需要 boolean 或 { ok, reason, evidence }），实际为 ${raw === undefined ? "undefined" : typeof raw}`,
    error: { code: CONTRACT_TEST_ERROR_CODES.BAD_RESULT, message: "invalid runner result" }
  };
}

function validateRunnerArg(runner) {
  if (runner === undefined || runner === null) return null;
  if (typeof runner === "function") return (test, ctx) => runner(test, ctx);
  if (isPlainObject(runner) && typeof runner.run === "function") return (test, ctx) => runner.run(test, ctx);
  if (isPlainObject(runner) && typeof runner.execute === "function") return (test, ctx) => runner.execute(test, ctx);
  throw new TypeError("contractTests.runner 必须是函数或 { run(test, ctx) / execute(test, ctx) } 对象");
}

function runWithTimeout(invoke, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    let onAbort = null;
    const cleanup = () => {
      if (timer !== null) clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener("abort", onAbort);
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };
    if (signal) {
      if (signal.aborted) {
        const e = new Error("contract test aborted");
        e.code = CONTRACT_TEST_ERROR_CODES.ABORTED;
        finish(reject, e);
        return;
      }
      onAbort = () => {
        const e = new Error("contract test aborted");
        e.code = CONTRACT_TEST_ERROR_CODES.ABORTED;
        finish(reject, e);
      };
      signal.addEventListener("abort", onAbort, { once: true });
    }
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        const e = new Error(`contract test 超时（${timeoutMs}ms）`);
        e.code = CONTRACT_TEST_ERROR_CODES.TIMEOUT;
        finish(reject, e);
      }, timeoutMs);
    }
    Promise.resolve().then(invoke).then(
      (value) => finish(resolve, value),
      (err) => finish(reject, err)
    );
  });
}

/**
 * 重跑 contractTests。
 * @param {object} ir
 * @param {object} [options] {
 *   runner?: Function | {name?, run|execute},
 *   timeoutMs?: number (默认 5000；0 = 不超时；单条 test.timeoutMs 可覆盖),
 *   policy?: "record" | "fail",
 *   signal?: AbortSignal,
 *   clock?: () => number,
 *   templateId?: string,
 *   onResult?: (result, index) => void,
 *   context?: object (传给 runner ctx.context)
 * }
 * @returns {Promise<object>} report { ok, status, mode, runnerName, policy, total, passed, failed, errored, timedOut, skipped, cancelled, startedAt, finishedAt, durationMs, results, gate, error }
 */
export async function runContractTests(ir, options = {}) {
  const clock = typeof options.clock === "function" ? options.clock : Date.now;
  const policy = options.policy ?? "record";
  if (!CONTRACT_TESTS_POLICIES.includes(policy)) throw new TypeError(`contractTests.policy 只能是 ${CONTRACT_TESTS_POLICIES.join(" | ")}`);
  const timeoutMs = options.timeoutMs === undefined ? DEFAULT_CONTRACT_TEST_TIMEOUT_MS : Number(options.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) throw new TypeError("contractTests.timeoutMs 必须是 ≥ 0 的有限数字");
  const injected = options.runner !== undefined && options.runner !== null;
  const runnerFn = validateRunnerArg(options.runner);
  const signal = options.signal;
  const tests = collectContractTests(ir);
  const templateId = options.templateId ?? ir?.manifest?.id ?? null;
  const startedAt = clock();
  const results = [];
  const counts = { pass: 0, fail: 0, error: 0, timeout: 0, skipped: 0, cancelled: 0 };
  const runOne = async (test, index) => {
    const id = typeof test?.id === "string" && test.id ? test.id : `contractTests[${index}]`;
    const description = typeof test?.description === "string" ? test.description : "";
    const assertionType = isPlainObject(test?.assert) && typeof test.assert.type === "string" ? test.assert.type : null;
    const t0 = clock();
    if (signal && signal.aborted) {
      return { id, index, description, assertionType, status: "cancelled", ok: false, reason: "run 已停止，测试未执行", durationMs: 0, error: { code: CONTRACT_TEST_ERROR_CODES.ABORTED, message: "contract test aborted" } };
    }
    const invoke = () => {
      if (runnerFn) {
        const ctx = {
          ir,
          templateId,
          test,
          testIndex: index,
          timeoutMs: timeoutMs,
          signal,
          context: options.context,
          evaluate: (assertion = test?.assert) => evaluateAssertion(ir, assertion)
        };
        return runnerFn(test, ctx);
      }
      return evaluateAssertion(ir, test?.assert);
    };
    const perTestTimeout = Number.isFinite(Number(test?.timeoutMs)) && Number(test.timeoutMs) >= 0 ? Number(test.timeoutMs) : timeoutMs;
    try {
      const raw = await runWithTimeout(invoke, perTestTimeout, signal);
      const outcome = normalizeContractTestOutcome(raw);
      const result = { id, index, description, assertionType, status: outcome.status, ok: outcome.ok, durationMs: Math.max(0, clock() - t0) };
      if (outcome.reason !== undefined) result.reason = outcome.reason;
      if (outcome.error !== undefined) result.error = outcome.error;
      if (outcome.evidence !== undefined) result.evidence = outcome.evidence;
      if (outcome.output !== undefined) result.output = outcome.output;
      return result;
    } catch (err) {
      const code = typeof err?.code === "string" ? err.code : CONTRACT_TEST_ERROR_CODES.RUNNER_ERROR;
      if (code === CONTRACT_TEST_ERROR_CODES.TIMEOUT) {
        return { id, index, description, assertionType, status: "timeout", ok: false, reason: messageOf(err), durationMs: Math.max(0, clock() - t0), error: { code, message: messageOf(err) } };
      }
      if (code === CONTRACT_TEST_ERROR_CODES.ABORTED || (signal && signal.aborted)) {
        return { id, index, description, assertionType, status: "cancelled", ok: false, reason: "run 已停止，测试被取消", durationMs: Math.max(0, clock() - t0), error: { code: CONTRACT_TEST_ERROR_CODES.ABORTED, message: messageOf(err) } };
      }
      return { id, index, description, assertionType, status: "error", ok: false, reason: messageOf(err), durationMs: Math.max(0, clock() - t0), error: { code, message: messageOf(err) } };
    }
  };

  for (let i = 0; i < tests.length; i += 1) {
    const result = await runOne(tests[i], i);
    results.push(result);
    counts[result.status] = (counts[result.status] ?? 0) + 1;
    if (typeof options.onResult === "function") {
      try {
        options.onResult(result, i);
      } catch {
        // 监听器异常不影响测试执行
      }
    }
  }

  const finishedAt = clock();
  const total = tests.length;
  const passed = counts.pass;
  const ok = total > 0 && passed === total;
  const status = total === 0 ? "none" : counts.cancelled > 0 && passed < total ? "cancelled" : ok ? "passed" : "failed";
  const failedIds = results.filter((r) => r.status !== "pass").map((r) => r.id);
  const gate = { ok, policy, applicable: total > 0, blocking: policy === "fail" && total > 0 && !ok, failedIds, failedCount: failedIds.length };
  return {
    ok,
    status,
    mode: injected ? "injected" : "builtin",
    runnerName: injected ? (typeof options.runnerName === "string" && options.runnerName ? options.runnerName : typeof options.runner === "function" ? options.runner.name || "injected" : options.runner.name || "injected") : "builtin",
    policy,
    templateId,
    total,
    passed,
    failed: counts.fail,
    errored: counts.error,
    timedOut: counts.timeout,
    skipped: counts.skipped,
    cancelled: counts.cancelled,
    startedAt,
    finishedAt,
    durationMs: Math.max(0, finishedAt - startedAt),
    results,
    gate,
    error: null
  };
}
