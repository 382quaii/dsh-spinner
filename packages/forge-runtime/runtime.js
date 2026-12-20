// forge-runtime 引擎（P2）：调度循环 + 节点执行（系统节点/适配器）+ runState/检查点 + human_gate 恢复 + 预算。
// 运行时只做图调度与状态机；不调用模型、不起子进程、不写外部系统——这些全部交给注入的适配器。
// 公开契约见主规范 §4.2：start / pause / resume / step / stop / state / checkpoint / resumeGate / replay。

import { validateIR } from "../core-contracts/validate.js";
import { next, nodeInputs, buildLoopInfo, sortedNodes, isOutputNode } from "./scheduler.js";
import { evaluateCondition } from "./expr.js";
import { createInitialState, cloneState, resolveBudget, nowMs, RuntimeError, isTerminal } from "./runState.js";
import { normalizeAdapters, resolveAdapter, createHumanGateAdapter } from "./adapters.js";
import { planWiring } from "./autoWire.js";
import { evaluateOutputMapping } from "./mapping.js";
import { validateOrg } from "../core-contracts/validate-org.js";
import { createOrgState, orgRoleForNode } from "../forge-org/state.js";
import { tallyCouncilVotes } from "../forge-org/council.js";
import { normalizeOrgWiring, initOrgWiringState, hasPendingOrgGate, classifyHumanDecision } from "./orgWiring.js";
import { flattenIR, hasBlockNodes } from "../forge-authoring/flatten.js";
import { normalizeContractTestsOptions, runContractTests, collectContractTests } from "./contractTests.js";
import { normalizeTokenDeviationOptions, resolveTokenEstimates, buildTokenDeviationReport } from "./tokenDeviation.js";

let SEQ = 0;

function newRunId() {
  SEQ += 1;
  return `run-${Date.now().toString(36)}-${SEQ}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorInfo(err, fallbackCode = "ADAPTER_FAILED") {
  return {
    code: typeof err?.code === "string" ? err.code : fallbackCode,
    message: String(err?.message ?? err ?? "unknown error")
  };
}

function normalizeOutput(output) {
  if (output === undefined || output === null) return {};
  if (typeof output === "object" && !Array.isArray(output)) return output;
  return { value: output };
}

function computeBodyValue(node, entry) {
  const inputProps = Object.keys(node?.schema?.input?.properties ?? {});
  const keys = Object.keys(entry ?? {});
  if (keys.length === 1) return entry[keys[0]];
  if (inputProps.length === 1) return entry[inputProps[0]];
  return { ...(entry ?? {}) };
}

function computeLoopDoneOutput(node, feedback, entry, bodyValue) {
  const props = Object.keys(node?.schema?.output?.properties ?? {});
  const out = {};
  const fb = feedback && typeof feedback === "object" && !Array.isArray(feedback) ? feedback : {};
  const fallback = () => {
    for (const k of ["done", "text", "result", "value", "merged", "answer"]) if (fb[k] !== undefined) return fb[k];
    if (typeof feedback === "string" || typeof feedback === "number" || typeof feedback === "boolean") return feedback;
    for (const k of Object.keys(entry ?? {})) return entry[k];
    return undefined;
  };
  for (const p of props) {
    if (p === "body") {
      out[p] = bodyValue;
    } else if (p in fb) {
      out[p] = fb[p];
    } else {
      out[p] = fallback();
    }
  }
  if (props.length === 0) out.done = fallback();
  return out;
}

/**
 * 创建运行时实例。所有方法也可通过默认单例（index.js 的具名导出）调用。
 * defaults: { adapters, clock, onEvent, checkpointStore, lease, budget, autoRun, requireWired, input }
 */
export function createRuntime(defaults = {}) {
  const runs = new Map();

  const builtinHumanGate = createHumanGateAdapter();

  function resolveRunOptions(options) {
    const o = { ...defaults, ...(options ?? {}) };
    return {
      adapters: normalizeAdapters([...(Array.isArray(o.adapters) ? o.adapters : []), builtinHumanGate]),
      clock: typeof o.clock === "function" ? o.clock : undefined,
      onEvent: typeof o.onEvent === "function" ? o.onEvent : null,
      checkpointStore: o.checkpointStore && typeof o.checkpointStore.save === "function" ? o.checkpointStore : o.checkpointStore && typeof o.checkpointStore === "function" ? { save: o.checkpointStore } : null,
      lease: o.lease ?? {},
      budget: o.budget ?? {},
      autoRun: o.autoRun !== false,
      requireWired: o.requireWired !== false,
      input: o.input && typeof o.input === "object" ? structuredClone(o.input) : {},
      now: o.now,
      contractTests: normalizeContractTestsOptions(o.contractTests),
      tokenDeviation: normalizeTokenDeviationOptions(o.tokenDeviation)
      ,orgWiring: normalizeOrgWiring(o.orgWiring)
    };
  }

  function getRun(runId) {
    const run = runs.get(runId);
    if (!run) throw new RuntimeError("RUN_NOT_FOUND", `未找到 runId=${runId}`);
    return run;
  }

  function emit(run, event) {
    const evt = { ...event, runId: run.runId, at: run.clock() };
    run.events.push(evt);
    if (run.onEvent) {
      try {
        run.onEvent(evt);
      } catch {
        // 监听器异常不影响调度
      }
    }
    return evt;
  }

  // ---- activeMs：只统计「运行中」的时间，暂停时长累计到 pausedMs 后扣除（wallMs 预算仍按墙钟含暂停计算） ----
  function computeActiveMs(run) {
    const end = run.state.finishedAt !== null && run.state.finishedAt !== undefined ? run.state.finishedAt : run.clock();
    let paused = run.state.pausedMs ?? 0;
    if (run.state.status === "paused" && Number.isFinite(run.state.pausedAt)) paused += Math.max(0, run.clock() - run.state.pausedAt);
    return Math.max(0, end - run.state.startedAt - paused);
  }
  function freezeActiveMs(run) {
    const active = computeActiveMs(run);
    if (run.state.status === "paused" && Number.isFinite(run.state.pausedAt)) {
      run.state.pausedMs = (run.state.pausedMs ?? 0) + Math.max(0, run.clock() - run.state.pausedAt);
      run.state.pausedAt = null;
    }
    run.state.activeMs = active;
    return active;
  }

  function settleRun(run, status, extra = {}) {
    if (isTerminal(run.state.status)) return false;
    freezeActiveMs(run);
    run.state.status = status;
    run.state.finishedAt = run.clock();
    run.state.activeMs = computeActiveMs(run);
    // 终态时仍未激活的节点统一记为 skipped（未执行、也不计为成功）
    for (const ns of Object.values(run.state.nodes)) {
      if (ns.state === "idle") ns.state = "skipped";
    }
    if (extra.reason !== undefined) run.state.reason = extra.reason;
    if (extra.error !== undefined) run.state.error = extra.error;
    emit(run, { type: "run/finished", status, ...(extra.reason !== undefined ? { reason: extra.reason } : {}), ...(extra.error ? { error: extra.error } : {}) });
    return true;
  }

  function failRun(run, code, message, extra = {}) {
    return settleRun(run, "failed", { error: { code, message, ...extra } });
  }

  // ---- budget ----
  function budgetExceeded(run, resource, message) {
    if (isTerminal(run.state.status)) return;
    freezeActiveMs(run);
    run.state.status = "budget-exhausted";
    run.state.finishedAt = run.clock();
    run.state.activeMs = computeActiveMs(run);
    run.state.error = { code: "BUDGET_EXHAUSTED", resource, message };
    for (const ns of Object.values(run.state.nodes)) {
      if (ns.state === "idle") ns.state = "skipped";
    }
    emit(run, { type: "budget/exhausted", resource, message });
    emit(run, { type: "run/finished", status: "budget-exhausted", error: run.state.error });
    cancelRunning(run, "budget-exhausted");
  }

  function consume(run, nodeId, usage = {}) {
    const tokens = Number(usage.tokens) || 0;
    const cost = Number(usage.cost) || 0;
    // 每次适配器实际执行已在 launchAdapterNode 里计过 1 次 calls；这里只在调用方显式传 calls 时累加。
    const calls = usage.calls === undefined ? 0 : Number(usage.calls) || 0;
    const total = run.state.usage.total;
    total.tokens += tokens;
    total.cost += cost;
    total.calls += calls;
    // A2：按节点聚合实际 usage（供 token 偏差实测）；提示词/补全 token 可选（适配器上报）。
    const nodes = run.state.usage.nodes ?? (run.state.usage.nodes = {});
    const nu = nodes[nodeId] ?? (nodes[nodeId] = { tokens: 0, cost: 0, calls: 0, promptTokens: 0, completionTokens: 0, hasPromptTokens: false });
    nu.tokens += tokens;
    nu.cost += cost;
    nu.calls += calls;
    if (usage.promptTokens !== undefined && usage.promptTokens !== null) {
      const pt = Number(usage.promptTokens);
      if (Number.isFinite(pt) && pt >= 0) {
        nu.promptTokens += pt;
        nu.hasPromptTokens = true;
      }
    }
    if (usage.completionTokens !== undefined && usage.completionTokens !== null) {
      const ct = Number(usage.completionTokens);
      if (Number.isFinite(ct) && ct >= 0) nu.completionTokens += ct;
    }
    refreshTokenDeviation(run);
    for (const loopId of run.nodeLoops.get(nodeId) ?? []) {
      if (!run.state.usage.loops[loopId]) run.state.usage.loops[loopId] = { tokens: 0, cost: 0, calls: 0 };
      run.state.usage.loops[loopId].tokens += tokens;
      run.state.usage.loops[loopId].cost += cost;
      run.state.usage.loops[loopId].calls += calls;
    }
    const b = run.state.budget;
    if (b.tokens > 0 && total.tokens > b.tokens) {
      budgetExceeded(run, "tokens", `总 token 用量 ${total.tokens} 超过预算 ${b.tokens}`);
      return false;
    }
    if (b.cost > 0 && total.cost > b.cost) {
      budgetExceeded(run, "cost", `总成本 ${total.cost} 超过预算 ${b.cost}`);
      return false;
    }
    for (const loopId of run.nodeLoops.get(nodeId) ?? []) {
      const def = run.loopDefs.get(loopId);
      const lb = def?.budget;
      const used = run.state.usage.loops[loopId];
      if (lb && lb.tokens !== undefined && lb.tokens > 0 && used.tokens > lb.tokens) {
        budgetExceeded(run, "loop-tokens", `循环 ${loopId} 的 token 用量 ${used.tokens} 超过循环预算 ${lb.tokens}`);
        return false;
      }
      if (lb && lb.cost !== undefined && lb.cost > 0 && used.cost > lb.cost) {
        budgetExceeded(run, "loop-cost", `循环 ${loopId} 的成本 ${used.cost} 超过循环预算 ${lb.cost}`);
        return false;
      }
    }
    return true;
  }

  function checkWallBudget(run) {
    if (isTerminal(run.state.status)) return true;
    const b = run.state.budget;
    if (b.wallMs > 0 && run.clock() - run.state.startedAt >= b.wallMs) {
      budgetExceeded(run, "wallMs", `运行时长超过预算 ${b.wallMs}ms`);
      return false;
    }
    return true;
  }

  function checkLoopBudgetBeforeRound(run, controller) {
    const info = run.loopInfo.get(controller);
    const lb = info?.def?.budget;
    if (!lb) return true;
    const used = run.state.usage.loops[info.id] ?? { tokens: 0, cost: 0 };
    if (lb.tokens !== undefined && lb.tokens > 0 && used.tokens > lb.tokens) {
      budgetExceeded(run, "loop-tokens", `循环 ${info.id} 的 token 用量 ${used.tokens} 超过循环预算 ${lb.tokens}`);
      return false;
    }
    if (lb.wallMs !== undefined && lb.wallMs > 0) {
      const elapsed = run.clock() - (run.state.loops[controller]?.startedAt ?? run.state.startedAt);
      if (elapsed >= lb.wallMs) {
        budgetExceeded(run, "loop-wallMs", `循环 ${info.id} 的运行时长 ${elapsed}ms 超过循环预算 ${lb.wallMs}ms`);
        return false;
      }
    }
    return true;
  }

  // ---- checkpoint ----
  async function persistCheckpoint(run, reason, triggerNodeId) {
    const seq = run.checkpoints.length + 1;
    run.state.activeMs = computeActiveMs(run);
    const snapshot = {
      schemaVersion: 1,
      runId: run.runId,
      seq,
      reason,
      ...(triggerNodeId ? { nodeId: triggerNodeId } : {}),
      createdAt: run.clock(),
      state: cloneState(run.state)
    };
    if (run.checkpointStore) {
      try {
        await run.checkpointStore.save(cloneState(snapshot));
      } catch (e) {
        failRun(run, "CHECKPOINT_FAILED", `检查点写入失败，按规范中止推进：${e?.message ?? e}`);
        return null;
      }
    }
    run.checkpoints.push(snapshot);
    emit(run, { type: "checkpoint/saved", seq, reason, ...(triggerNodeId ? { nodeId: triggerNodeId } : {}) });
    return snapshot;
  }

  // ---- token / cancel ----
  function cancelRunning(run, reason) {
    for (const { token } of run.running.values()) {
      try {
        token.cancel(reason);
      } catch {
        // 取消回调异常不阻断其它节点
      }
    }
    // 尚未被取走的 gate 等待也一并取消
    for (const [eventId, waiter] of [...run.gateWaiters.entries()]) {
      run.gateWaiters.delete(eventId);
      try {
        waiter.reject(new RuntimeError("CANCELLED", `human_gate 被取消（${reason}）`));
      } catch {
        // ignore
      }
    }
  }

  // ---- adapter node execution ----
/**
 * 是否 AI 驱动的节点（subagent / llm）。bounds.retries 默认只给「程序节点」（tool/http/自定义非 AI 适配器）：
 * AI 不会因为输出不理想而抛错，重试同一任务通常只会换一份「将就」的结果；AI 质量靠 org 评审 / 返工 / gate。
 * 若确实要对 AI 做传输层重试（例如上游 429/超时），在节点上显式声明 bounds.retryAi === true 或 retryPolicy === "always"。
 */
function isAiBackedNode(node, adapter) {
  const name = String(adapter?.name ?? "").toLowerCase();
  if (name === "subagent" || name === "llm" || name === "ai") return true;
  const impl = String(node?.impl ?? "").toLowerCase();
  const kind = String(node?.kind ?? "").toLowerCase();
  return impl === "subagent" || impl === "llm" || kind === "llm" || kind === "subagent";
}

function launchAdapterNode(run, node, adapter, isRetry = false) {
    const ns = run.state.nodes[node.id];
    if (!isRetry) ns.retryCount = 0;
    ns.state = "running";
    ns.startedAt = run.clock();
    ns.attempts = (ns.attempts ?? 0) + 1;
    run.state.usage.total.calls += 1;
    for (const loopId of run.nodeLoops.get(node.id) ?? []) {
      if (!run.state.usage.loops[loopId]) run.state.usage.loops[loopId] = { tokens: 0, cost: 0, calls: 0 };
      run.state.usage.loops[loopId].calls += 1;
    }
    delete ns.error;
    delete ns.gate;
    emit(run, { type: "node/started", nodeId: node.id, kind: node.kind, impl: node.impl ?? null, attempt: ns.attempts });
    const inputs = nodeInputs(run.state, run.ir, node.id).inputs;
    ns.inputs = structuredClone(inputs);

    const abort = new AbortController();
    const token = {
      runId: run.runId,
      nodeId: node.id,
      cancelled: false,
      cancelReason: null,
      signal: abort.signal,
      hooks: [],
      cancel(reason = "cancelled") {
        if (this.cancelled) return;
        this.cancelled = true;
        this.cancelReason = reason;
        try {
          abort.abort(reason);
        } catch {
          // ignore
        }
        try {
          if (typeof adapter.cancel === "function") adapter.cancel(this, ctx);
        } catch {
          // 适配器取消失败不影响状态机
        }
        for (const hook of this.hooks.splice(0)) {
          try {
            hook(reason);
          } catch {
            // ignore
          }
        }
      }
    };
    const ctx = {
      runId: run.runId,
      nodeId: node.id,
      role: orgRoleForNode(run.state, node),
      token,
      signal: token.signal,
      state: () => cloneState(run.state),
      consume: (usage) => consume(run, node.id, usage),
      requestHumanGate: (n, input) => requestHumanGate(run, n, input, token),
      emit: (evt) => emit(run, { ...evt, nodeId: node.id })
    };
    run.tokens.set(node.id, token);

    const bounds = node.bounds && typeof node.bounds === "object" ? node.bounds : {};
    const timeoutMs = Number.isFinite(Number(bounds.timeoutMs)) && Number(bounds.timeoutMs) > 0 ? Number(bounds.timeoutMs) : 0;
    // bounds.retries = 首次尝试之外允许的重试次数（总尝试次数 = retries + 1）；bounds.retryDelayMs 可选延迟。
    const retryAi = bounds.retryAi === true || node?.retryPolicy === "always";
    const retryAllowed = !isAiBackedNode(node, adapter) || retryAi;
    const maxRetries = retryAllowed ? Math.max(0, Math.floor(Number(bounds.retries) || 0)) : 0;
    const retryDelayMs = Math.max(0, Number(bounds.retryDelayMs) || 0);

    const p = (async () => {
      let timer = null;
      try {
        const work = Promise.resolve().then(() => adapter.execute(node, inputs, ctx));
        let raw;
        if (timeoutMs > 0) {
          raw = await Promise.race([
            work,
            new Promise((_, reject) => {
              timer = setTimeout(() => {
                token.cancel("timeout");
                reject(new RuntimeError("TIMEOUT", `节点 ${node.id} 超过 bounds.timeoutMs=${timeoutMs}`));
              }, timeoutMs);
              if (typeof timer.unref === "function") timer.unref();
            })
          ]);
        } else {
          raw = await work;
        }
        if (timer) clearTimeout(timer);
        // 终态 / 被取消：绝不写 success
        if (token.cancelled || run.state.status === "stopped") {
          ns.state = token.cancelReason === "stopped" || run.state.status === "stopped" ? "cancelled" : "cancelled";
          ns.finishedAt = run.clock();
          emit(run, { type: "node/cancelled", nodeId: node.id, reason: token.cancelReason ?? "cancelled" });
          return;
        }
        if (run.state.status === "budget-exhausted") {
          ns.state = "failed";
          ns.finishedAt = run.clock();
          ns.error = { code: "BUDGET_EXHAUSTED", message: "预算耗尽，节点结果不计为成功" };
          emit(run, { type: "node/failed", nodeId: node.id, error: ns.error });
          return;
        }
        ns.state = "completed";
        ns.output = normalizeOutput(raw);
        ns.finishedAt = run.clock();
        emit(run, { type: "node/finished", nodeId: node.id, output: ns.output });
      } catch (e) {
        if (timer) clearTimeout(timer);
        if (run.state.status === "budget-exhausted") {
          ns.state = "failed";
          ns.error = { code: "BUDGET_EXHAUSTED", message: "预算耗尽" };
          ns.finishedAt = run.clock();
          emit(run, { type: "node/failed", nodeId: node.id, error: ns.error });
          return;
        }
        // 超时（cancelReason="timeout"）不是外部取消：交给下面的 onError/失败分支处理（TIMEOUT）
        const cancelledByCaller = run.state.status === "stopped" || (token.cancelled && token.cancelReason !== "timeout");
        if (cancelledByCaller) {
          ns.state = "cancelled";
          ns.finishedAt = run.clock();
          emit(run, { type: "node/cancelled", nodeId: node.id, reason: token.cancelReason ?? "cancelled" });
          return;
        }
        // onError: default + defaultOutput → 降级为默认输出
        if (node.onError === "default" && node.defaultOutput !== undefined) {
          ns.state = "completed";
          ns.output = normalizeOutput(structuredClone(node.defaultOutput));
          ns.finishedAt = run.clock();
          ns.fallback = true;
          ns.error = errorInfo(e);
          emit(run, { type: "node/finished", nodeId: node.id, output: ns.output, fallback: true, error: ns.error });
          return;
        }
        // 自动重试：仅对「普通失败 / TIMEOUT」生效；外部取消、预算耗尽、onError=default 不重试。
        // 重试在同一个逻辑节点内进行：attempts 累加，retryCount 是本轮重试次数，run.running 保持占位。
        const canRetry = run.state.status === "running" && (ns.retryCount ?? 0) < maxRetries;
        if (canRetry) {
          ns.retryCount = (ns.retryCount ?? 0) + 1;
          ns.error = errorInfo(e);
          ns.state = "retrying";
          emit(run, { type: "node/retry", nodeId: node.id, attempt: ns.attempts, nextAttempt: ns.attempts + 1, retry: ns.retryCount, maxRetries, error: ns.error, delayMs: retryDelayMs });
          if (retryDelayMs > 0) {
            await sleep(retryDelayMs);
            while (run.state.status === "paused") await sleep(10);
          }
          if (run.state.status === "running") {
            // 新尝试会覆盖 run.running 条目；本函数的 finally 通过 token 身份判断，不会误删新条目。
            launchAdapterNode(run, node, adapter, true);
          } else if (run.state.status === "stopped") {
            ns.state = "cancelled";
            ns.finishedAt = run.clock();
            emit(run, { type: "node/cancelled", nodeId: node.id, reason: "stopped" });
          } else if (run.state.status === "budget-exhausted") {
            ns.state = "failed";
            ns.finishedAt = run.clock();
            emit(run, { type: "node/failed", nodeId: node.id, error: { code: "BUDGET_EXHAUSTED", message: "预算耗尽，重试取消" } });
          }
          return;
        }
        ns.state = "failed";
        ns.finishedAt = run.clock();
        ns.error = errorInfo(e);
        emit(run, { type: "node/failed", nodeId: node.id, error: ns.error });
        failRun(run, ns.error.code, `节点 ${node.id} 失败：${ns.error.message}`, { nodeId: node.id });
      } finally {
        if (timer) clearTimeout(timer);
        if (run.running.get(node.id)?.token === token) run.running.delete(node.id);
        if (run.tokens.get(node.id) === token) run.tokens.delete(node.id);
      }
    })();
    run.running.set(node.id, { promise: p, token });
  }

  function requestHumanGate(run, node, input, token) {
    return new Promise((resolve, reject) => {
      run.gateSeq += 1;
      const eventId = `${run.runId}:gate:${node.id}:${run.gateSeq}`;
      const ns = run.state.nodes[node.id];
      ns.state = "waiting";
      ns.gate = {
        eventId,
        question: node.question ?? "",
        ...(node.maxAsks !== undefined ? { maxAsks: node.maxAsks } : {}),
        ...(node.requiredParams !== undefined ? { requiredParams: node.requiredParams } : {}),
        ...(node.resumeSchema !== undefined ? { resumeSchema: node.resumeSchema } : {}),
        input: structuredClone(input ?? {})
      };
      ns.waitingFor = eventId;
      run.gateWaiters.set(eventId, {
        eventId,
        nodeId: node.id,
        resolve: (data) => resolve(data),
        reject: (err) => reject(err)
      });
      token.hooks.push((reason) => reject(new RuntimeError("CANCELLED", `human_gate 被取消（${reason}）`)));
      emit(run, { type: "node/waiting", nodeId: node.id, gate: ns.gate });
    });
  }

  // ---- system nodes ----
  function runSystemNode(run, node) {
    const ns = run.state.nodes[node.id];
    ns.state = "running";
    ns.startedAt = run.clock();
    ns.attempts = (ns.attempts ?? 0) + 1;
    emit(run, { type: "node/started", nodeId: node.id, kind: node.kind, impl: node.impl ?? null });
    const collected = nodeInputs(run.state, run.ir, node.id);
    const inputs = collected.inputs;
    ns.inputs = structuredClone(inputs);
    try {
      if (node.impl === "user_input") {
        ns.output = normalizeOutput(structuredClone(run.initialInput ?? {}));
      } else if (isOutputNode(node)) {
        ns.output = structuredClone(inputs);
      } else if (node.kind === "branch") {
        let selected = null;
        for (const c of Array.isArray(node.cases) ? node.cases : []) {
          if (evaluateCondition(c.condition, inputs)) {
            selected = c.port;
            break;
          }
        }
        if (selected === null) selected = node.elsePort ?? null;
        if (selected === null) throw new RuntimeError("BRANCH_NO_MATCH", `分支 ${node.id} 没有任何 case 命中且没有 elsePort`);
        ns.selectedPort = selected;
        ns.output = { [selected]: true };
      } else if (node.kind === "join") {
        if (node.outputMapping !== undefined) {
          // 显式映射优先：键必须是输出端口，表达式非法 → 节点失败 JOIN_MAPPING_INVALID（不静默产出 undefined）
          const props = Object.keys(node.schema?.output?.properties ?? {});
          const mappingKeys = node.outputMapping && typeof node.outputMapping === "object" ? Object.keys(node.outputMapping) : [];
          if (props.length > 0) {
            const unknown = mappingKeys.filter((k) => !props.includes(k));
            if (unknown.length > 0) throw new RuntimeError("JOIN_MAPPING_INVALID", `节点 ${node.id} 的 outputMapping 含未声明的输出端口：${unknown.join("、")}`);
            const missing = props.filter((p) => !mappingKeys.includes(p));
            if (missing.length > 0) throw new RuntimeError("JOIN_MAPPING_INVALID", `节点 ${node.id} 的 outputMapping 缺少输出端口：${missing.join("、")}`);
          }
          ns.output = evaluateOutputMapping(node.outputMapping, inputs);
        } else {
          // 兜底最小语义（兼容无 outputMapping 的旧 IR / fixtures）
          const props = Object.keys(node.schema?.output?.properties ?? {});
          const out = {};
          for (const p of props) {
            if (p in inputs) out[p] = inputs[p];
          }
          if (Object.keys(out).length === 0) {
            if (props.length === 1) {
              const values = Object.values(inputs);
              out[props[0]] = values.length === 1 ? values[0] : structuredClone(inputs);
            } else {
              Object.assign(out, structuredClone(inputs));
            }
          }
          ns.output = out;
        }
      } else {
        throw new RuntimeError("UNSUPPORTED_SYSTEM_NODE", `节点 ${node.id} 不是系统节点，也不应由系统路径执行`);
      }
      ns.state = "completed";
      ns.finishedAt = run.clock();
      emit(run, { type: "node/finished", nodeId: node.id, output: ns.output });
    } catch (e) {
      ns.state = "failed";
      ns.error = errorInfo(e);
      ns.finishedAt = run.clock();
      emit(run, { type: "node/failed", nodeId: node.id, error: ns.error });
      failRun(run, ns.error.code, `节点 ${node.id} 失败：${ns.error.message}`, { nodeId: node.id });
    }
  }

  // ---- loop actions ----
  async function applyLoopAction(run, action) {
    const node = run.nodeMap.get(action.controller);
    const ns = run.state.nodes[action.controller];
    if (!node || !ns) return;
    if (action.type === "loop-start") {
      ns.state = "running";
      ns.startedAt = run.clock();
      ns.attempts = (ns.attempts ?? 0) + 1;
      const bodyValue = computeBodyValue(node, action.entry);
      run.state.loops[action.controller] = { phase: "running", iteration: 1, entry: structuredClone(action.entry ?? {}), bodyValue, startedAt: run.clock() };
      run.state.iteration = (run.state.iteration ?? 0) + 1;
      emit(run, { type: "loop/iteration", loopId: action.loopId, nodeId: action.controller, iteration: 1 });
      await persistCheckpoint(run, "loop-round", action.controller);
      return;
    }
    if (action.type === "loop-next") {
      if (!checkLoopBudgetBeforeRound(run, action.controller)) return;
      const loop = run.state.loops[action.controller];
      if (!loop) return;
      loop.iteration = action.iteration;
      loop.bodyValue = computeBodyValue(node, loop.entry);
      loop.phase = "running";
      const info = run.loopInfo.get(action.controller);
      for (const id of info?.body ?? []) {
        const bns = run.state.nodes[id];
        if (!bns) continue;
        bns.state = "idle";
        delete bns.output;
        delete bns.selectedPort;
        delete bns.error;
        delete bns.fallback;
        delete bns.startedAt;
        delete bns.finishedAt;
      }
      run.state.iteration = (run.state.iteration ?? 0) + 1;
      emit(run, { type: "loop/iteration", loopId: action.loopId, nodeId: action.controller, iteration: action.iteration });
      await persistCheckpoint(run, "loop-round", action.controller);
      return;
    }
    if (action.type === "loop-finish") {
      const loop = run.state.loops[action.controller];
      const entry = loop?.entry ?? {};
      const bodyValue = loop?.bodyValue;
      const out = computeLoopDoneOutput(node, action.feedback, entry, bodyValue);
      if (loop) loop.phase = "done";
      ns.state = "completed";
      ns.output = out;
      ns.finishedAt = run.clock();
      delete ns.selectedPort;
      emit(run, { type: "loop/finished", loopId: action.loopId, nodeId: action.controller, iteration: action.iteration, output: out });
      emit(run, { type: "node/finished", nodeId: action.controller, output: out });
      return;
    }
    if (action.type === "loop-max-iterations") {
      const info = run.loopInfo.get(action.controller);
      failRun(run, "LOOP_MAX_ITERATIONS", `循环 ${info?.id ?? action.loopId} 达到 maxIterations=${info?.def?.maxIterations} 仍未满足终止条件`, { nodeId: action.controller, loopId: info?.id ?? action.loopId });
      ns.state = "failed";
      ns.error = { code: "LOOP_MAX_ITERATIONS", message: "超过最大迭代次数" };
    }
  }

  // ---- launching ready nodes ----
  function launchReady(run, ids) {
    for (const id of ids) {
      const node = run.nodeMap.get(id);
      const ns = run.state.nodes[id];
      if (!node || !ns || ns.state !== "idle") continue;
      const system = node.kind === "branch" || node.kind === "join" || node.impl === "user_input" || isOutputNode(node);
      if (system) {
        runSystemNode(run, node);
      } else {
        const adapter = resolveAdapter(node, run.adapters);
        if (!adapter) {
          ns.state = "failed";
          ns.error = { code: "ADAPTER_NOT_FOUND", message: `没有可处理节点 ${id} 的适配器` };
          emit(run, { type: "node/failed", nodeId: id, error: ns.error });
          failRun(run, "ADAPTER_NOT_FOUND", ns.error.message, { nodeId: id });
          return false;
        }
        launchAdapterNode(run, node, adapter);
      }
    }
    return true;
  }

  // ---- contractTests 真实重跑（P7 · A1）：模板声明的契约测试在 run 启动前（首个节点前）执行一次 ----
  function initialContractTestsState(ir, opts) {
    const declared = collectContractTests(ir).length;
    const status = !opts.enabled ? "disabled" : declared === 0 ? "not-declared" : "pending";
    return {
      status,
      templateId: ir?.manifest?.id ?? null,
      mode: opts.runner ? "injected" : "builtin",
      runnerName: opts.runnerName,
      policy: opts.policy,
      total: declared,
      passed: 0,
      failed: 0,
      errored: 0,
      timedOut: 0,
      skipped: 0,
      cancelled: 0,
      ok: false,
      startedAt: null,
      finishedAt: null,
      durationMs: 0,
      results: [],
      gate: { applicable: opts.enabled && declared > 0, ok: false, blocking: false, policy: opts.policy, failedIds: [], failedCount: 0 },
      error: null
    };
  }

  /**
   * 执行 contractTests（每个 run 只执行一次；幂等）。返回 false 表示 run 已终结/被政策阻断，驱动循环不得再启动节点。
   * policy="record"（默认）：失败只记录结果 + gate 可读；不偷偷当通过。policy="fail"：任何非 pass 即 failRun(CONTRACT_TESTS_FAILED)。
   */
  function ensureContractTests(run) {
    if (run.contractTestsPromise) return run.contractTestsPromise;
    const s = run.state.contractTests;
    if (!s || s.status !== "pending") return Promise.resolve(true);
    const opts = run.contractTestsOptions;
    run.contractTestsPromise = (async () => {
      s.status = "running";
      s.startedAt = run.clock();
      const ac = typeof AbortController === "function" ? new AbortController() : null;
      run.contractTestsAbort = ac;
      emit(run, { type: "contractTests/started", templateId: s.templateId, total: s.total, mode: s.mode, runnerName: s.runnerName, policy: s.policy });
      let report;
      try {
        report = await runContractTests(run.ir, {
          runner: opts.runner ?? undefined,
          runnerName: opts.runnerName,
          timeoutMs: opts.timeoutMs,
          policy: opts.policy,
          signal: ac ? ac.signal : undefined,
          clock: run.clock,
          templateId: s.templateId,
          onResult: (r) => emit(run, {
            type: "contractTests/result",
            id: r.id,
            status: r.status,
            ok: r.ok,
            reason: r.reason ?? null,
            durationMs: r.durationMs,
            assertionType: r.assertionType ?? null,
            ...(r.error ? { error: r.error } : {})
          })
        });
      } catch (e) {
        report = {
          ok: false, status: "failed", mode: opts.runner ? "injected" : "builtin", runnerName: opts.runnerName, policy: opts.policy, templateId: s.templateId,
          total: s.total, passed: 0, failed: 0, errored: s.total, timedOut: 0, skipped: 0, cancelled: 0,
          startedAt: s.startedAt, finishedAt: run.clock(), durationMs: Math.max(0, run.clock() - s.startedAt), results: [],
          gate: { ok: false, policy: opts.policy, applicable: true, blocking: opts.policy === "fail", failedIds: [], failedCount: 0 },
          error: { code: "CONTRACT_TESTS_ERROR", message: String(e?.message ?? e) }
        };
      }
      run.contractTestsAbort = null;
      Object.assign(s, {
        status: report.status, mode: report.mode, runnerName: report.runnerName, policy: report.policy, ok: report.ok, total: report.total,
        passed: report.passed, failed: report.failed, errored: report.errored, timedOut: report.timedOut, skipped: report.skipped, cancelled: report.cancelled,
        startedAt: report.startedAt, finishedAt: report.finishedAt, durationMs: report.durationMs, results: report.results, gate: report.gate, error: report.error ?? null
      });
      emit(run, { type: "contractTests/finished", ok: s.ok, status: s.status, total: s.total, passed: s.passed, failed: s.failed, errored: s.errored, timedOut: s.timedOut, skipped: s.skipped, cancelled: s.cancelled, policy: s.policy, durationMs: s.durationMs, gate: s.gate });
      if (isTerminal(run.state.status)) return false;
      if (!s.ok && s.gate.blocking) {
        const ids = s.gate.failedIds || [];
        failRun(run, "CONTRACT_TESTS_FAILED", `契约测试未通过（${s.passed}/${s.total}）：${ids.slice(0, 6).join("、")}${ids.length > 6 ? "…" : ""}`, { failedIds: ids, failedCount: ids.length, policy: s.policy });
        return false;
      }
      return true;
    })();
    return run.contractTestsPromise;
  }

  function refreshTokenDeviation(run) {
    const opts = run.tokenDeviationOptions;
    if (!opts || !opts.enabled) return;
    run.state.tokenDeviation = buildTokenDeviationReport({
      enabled: true,
      templateId: run.ir?.manifest?.id ?? null,
      dialect: opts.dialect,
      targetTolerance: opts.target,
      estimates: run.tokenDeviationEstimates,
      usageNodes: run.state.usage.nodes
    });
  }

  // ---- main loop ----
  async function drive(runId) {
    const run = getRun(runId);
    if (run.driving) return run.drivePromise;
    run.driving = true;
    run.drivePromise = (async () => {
      try {
        if (run.state.contractTests?.status === "pending") {
          const proceed = await ensureContractTests(run);
          if (!proceed) return;
        }
        while (true) {
          if (run.state.status !== "running") break;
          if (!checkWallBudget(run)) break;
          if (run.orgWiring?.enabled) syncOrg(run);
          // 审批 / 平票裁决是「流程闸门」：等待期间不再启动后续节点；escalation 只阻断完成（图可继续跑完）。
          if (run.state.org?.approval?.status === "waiting" || run.state.org?.tally?.status === "waiting") break;
          const plan = next(run.state, run.ir);
          if (plan.loopActions.length > 0) {
            for (const action of plan.loopActions) {
              await applyLoopAction(run, action);
              if (run.state.status !== "running") break;
            }
            continue;
          }
          if (plan.ready.length > 0) {
            const capacity = run.state.budget.concurrency - run.running.size;
            if (capacity > 0) {
              launchReady(run, plan.ready.slice(0, capacity));
              continue;
            }
          }
          if (run.running.size > 0) {
            await Promise.race([...run.running.values()].map((r) => r.promise));
            continue;
          }
          if (plan.waiting.length > 0) break; // 等待 human_gate 的 resumeGate
          if (hasPendingOrgGate(run.state)) break; // escalation / approval / council tally 等人工裁决等待中
          if (run.state.status !== "running") break;
          if (plan.ready.length > 0) break; // 安全兜底：容量不可用但也没有 running（不应发生）
          if (plan.complete) {
            settleRun(run, "completed");
          } else {
            failRun(run, "NO_PROGRESS", "没有可激活的节点、没有运行中的节点、也没有等待中的 human_gate");
          }
          break;
        }
      } catch (e) {
        if (!isTerminal(run.state.status)) failRun(run, typeof e?.code === "string" ? e.code : "RUNTIME_ERROR", String(e?.message ?? e));
      } finally {
        run.driving = false;
      }
    })();
    return run.drivePromise;
  }

  // ---- public API ----
  function start(ir, options = {}) {
    const validation = validateIR(ir);
    if (!validation.ok) {
      const first = validation.errors[0];
      const err = new RuntimeError(first.code, `IR 校验未通过（${validation.errors.length} 个错误）：${first.message}`, { diagnostics: validation.errors });
      throw err;
    }
    const o = resolveRunOptions(options);
    // 三层抽象：block/coarse 节点在执行前展开为原子子图（运行时只调度原子/系统节点）。
    const flatRes = hasBlockNodes(ir) ? flattenIR(ir) : null;
    if (flatRes && !flatRes.ok) {
      throw new RuntimeError("FORGE_E_FLATTEN_FAILED", `块展开失败（${flatRes.errors.length} 个错误）：${flatRes.errors[0]?.message ?? ""}`, { diagnostics: flatRes.errors });
    }
    const execIr = flatRes ? flatRes.ir : ir;
    if (o.requireWired) {
      const wiringPlan = planWiring(execIr, { adapters: o.adapters, concurrency: o.lease?.concurrency ?? 4 });
      if (!wiringPlan.canRun) {
        const msg = wiringPlan.unwired.map((u) => `${u.nodeId}: ${u.reason}`).join("；");
        throw new RuntimeError("UNWIRED_NODES", `存在未接线节点，拒绝启动：${msg}`, { wiringPlan });
      }
    }
    const runId = newRunId();
    const clock = () => nowMs(o.clock ?? (o.now !== undefined ? () => o.now : undefined));
    const startedAt = clock();
    const budget = resolveBudget(ir, { budget: o.budget, lease: o.lease });
    const state = createInitialState(execIr, { runId, budget, startedAt });
    if (ir.org && typeof ir.org === "object") state.org = createOrgState(ir.org);
    const orgWiring = o.orgWiring;
    if (state.org && orgWiring.enabled) initOrgWiringState(state.org);
    state.contractTests = initialContractTestsState(ir, o.contractTests);
    const tdOptions = o.tokenDeviation;
    const tdEstimates = tdOptions.enabled ? resolveTokenEstimates(ir, tdOptions) : { ok: false, error: { code: "TOKEN_DEVIATION_DISABLED", message: "tokenDeviation 已禁用" } };
    state.tokenDeviation = buildTokenDeviationReport({ enabled: tdOptions.enabled, templateId: ir.manifest?.id ?? null, dialect: tdOptions.dialect, targetTolerance: tdOptions.target, estimates: tdEstimates, usageNodes: state.usage.nodes });
    const loopInfo = buildLoopInfo(execIr);
    const loopDefs = new Map();
    for (const info of loopInfo.values()) loopDefs.set(info.id, info.def);
    const nodeLoops = new Map();
    for (const [controller, info] of loopInfo) {
      for (const id of info.body) {
        if (!nodeLoops.has(id)) nodeLoops.set(id, []);
        nodeLoops.get(id).push(info.id);
      }
      if (!nodeLoops.has(controller)) nodeLoops.set(controller, []);
      nodeLoops.get(controller).push(info.id);
    }
    const run = {
      runId,
      ir: execIr,
      sourceIr: ir,
      state,
      adapters: o.adapters,
      onEvent: o.onEvent,
      checkpointStore: o.checkpointStore,
      clock,
      initialInput: o.input,
      autoRun: o.autoRun,
      requireWired: o.requireWired,
      nodeMap: new Map((execIr.nodes ?? []).map((n) => [n.id, n])),
      loopInfo,
      loopDefs,
      nodeLoops,
      running: new Map(),
      tokens: new Map(),
      gateWaiters: new Map(),
      gateSeq: 0,
      checkpoints: [],
      events: [],
      driving: false,
      drivePromise: null,
      contractTestsOptions: o.contractTests,
      contractTestsPromise: null,
      contractTestsAbort: null,
      tokenDeviationOptions: tdOptions,
      tokenDeviationEstimates: tdEstimates,
      orgWiring,
      initialState: orgWiring.enabled && state.org ? cloneState(state) : null
    };
    runs.set(runId, run);
    emit(run, { type: "run/started", manifestId: ir.manifest?.id ?? null, status: "running" });
    if (o.autoRun) queueMicrotask(() => void drive(runId));
    return runId;
  }

  function state(runId) {
    const run = getRun(runId);
    const s = cloneState(run.state);
    s.activeMs = computeActiveMs(run);
    return s;
  }

  function pause(runId) {
    const run = getRun(runId);
    if (run.state.status !== "running") return false;
    run.state.status = "paused";
    run.state.pausedAt = run.clock();
    run.state.pausedMs = run.state.pausedMs ?? 0;
    run.state.activeMs = computeActiveMs(run);
    emit(run, { type: "run/paused" });
    return true;
  }

  function resume(runId) {
    const run = getRun(runId);
    if (run.state.status !== "paused") return false;
    if (Number.isFinite(run.state.pausedAt)) run.state.pausedMs = (run.state.pausedMs ?? 0) + Math.max(0, run.clock() - run.state.pausedAt);
    run.state.status = "running";
    run.state.pausedAt = null;
    run.state.activeMs = computeActiveMs(run);
    emit(run, { type: "run/resumed" });
    if (run.autoRun) queueMicrotask(() => void drive(runId));
    return true;
  }

  function stop(runId, { reason = "user-stop" } = {}) {
    const run = getRun(runId);
    if (isTerminal(run.state.status)) return cloneState(run.state);
    try {
      if (run.contractTestsAbort) run.contractTestsAbort.abort("stopped");
    } catch {
      // ignore abort errors
    }
    cancelRunning(run, "stopped");
    for (const ns of Object.values(run.state.nodes)) {
      if (ns.state === "idle") ns.state = "skipped";
    }
    settleRun(run, "stopped", { reason });
    return cloneState(run.state);
  }

  async function checkpoint(runId, reason = "manual") {
    const run = getRun(runId);
    return persistCheckpoint(run, reason);
  }

  function resumeGate(runId, { eventId, data } = {}) {
    const run = getRun(runId);
    if (typeof eventId !== "string" || !eventId) return { ok: false, error: { code: "GATE_EVENT_REQUIRED", message: "resumeGate 需要 eventId" } };
    const waiter = run.gateWaiters.get(eventId);
    if (!waiter) return { ok: false, error: { code: "GATE_NOT_FOUND", message: `没有等待中的 human_gate：${eventId}` } };
    run.gateWaiters.delete(eventId);
    const ns = waiter.nodeId ? run.state.nodes[waiter.nodeId] : null;
    if (ns) {
      delete ns.gate;
      delete ns.waitingFor;
      ns.state = "running";
    }
    if (waiter.orgEscalation) {
      const esc = run.state.org?.escalation;
      if (esc && esc.eventId === eventId) {
        esc.status = "resolved";
        esc.resolution = data === undefined ? {} : structuredClone(data);
        esc.resolvedAt = run.clock();
      }
      emit(run, { type: "org/escalation-resolved", eventId, nodeId: null, resolution: data === undefined ? {} : structuredClone(data) });
    }
    if (waiter.orgApproval) {
      const ap = run.state.org?.approval;
      if (ap && ap.eventId === eventId) {
        const verdict = classifyHumanDecision(data);
        ap.status = verdict === "approved" ? "approved" : "rejected";
        ap.resolution = data === undefined ? {} : structuredClone(data);
        ap.resolvedAt = run.clock();
        emit(run, { type: "org/approval-resolved", eventId, phase: ap.phase, approver: ap.approver, approved: verdict === "approved", resolution: structuredClone(ap.resolution) });
        if (verdict === "rejected") requestRework(runId, { reason: `审批被拒绝（阶段 ${ap.phase}，审批人 ${ap.approver}）`, basis: `approval:${ap.phase}` });
      }
    }
    if (waiter.orgTally) {
      const t = run.state.org?.tally;
      if (t && t.eventId === eventId) {
        t.status = "resolved";
        t.resolution = data === undefined ? {} : structuredClone(data);
        t.resolvedAt = run.clock();
        if (t.resolution?.decision !== undefined) {
          t.winner = t.resolution.decision;
          if (t.tally && typeof t.tally === "object") t.tally.winner = t.resolution.decision;
        }
        emit(run, { type: "org/tally-resolved", eventId, resolution: structuredClone(t.resolution), tie: true });
        if (t.resolution?.action === "rework" || t.resolution?.decision === "rework") requestRework(runId, { reason: "议会平票人工裁决：要求返工", basis: `tally:${t.seq}` });
      }
    }
    emit(run, { type: "gate/resumed", nodeId: waiter.nodeId, eventId });
    waiter.resolve(data === undefined ? {} : structuredClone(data));
    if (run.state.status === "running" && run.autoRun) queueMicrotask(() => void drive(runId));
    return { ok: true, eventId, nodeId: waiter.nodeId };
  }

  async function step(runId) {
    const run = getRun(runId);
    if (isTerminal(run.state.status)) return cloneState(run.state);
    if (run.driving) throw new RuntimeError("RUN_DRIVING", "run 正在自动推进，不能调用 step");
    if (run.running.size > 0) throw new RuntimeError("RUN_BUSY", "还有节点在运行，不能调用 step");
    if (run.state.contractTests?.status === "pending") {
      const proceed = await ensureContractTests(run);
      if (!proceed || isTerminal(run.state.status)) return cloneState(run.state);
    }
    const prevStatus = run.state.status;
    if (prevStatus === "paused") run.state.status = "running";
    try {
      if (run.orgWiring?.enabled) {
        syncOrg(run);
        if (hasPendingOrgGate(run.state)) return cloneState(run.state);
      }
      const plan = next(run.state, run.ir);
      const launchedIds = [];
      if (plan.loopActions.length > 0) {
        await applyLoopAction(run, plan.loopActions[0]);
      } else if (plan.ready.length > 0) {
        const capacity = run.state.budget.concurrency;
        const batch = plan.ready.slice(0, capacity);
        if (!launchReady(run, batch)) return cloneState(run.state);
        launchedIds.push(...batch);
        // 等这一波节点离开 running（完成/失败/waiting）；human_gate 进入 waiting 也算本波结束
        while (launchedIds.some((id) => run.state.nodes[id]?.state === "running")) await sleep(1);
      } else if (plan.complete) {
        settleRun(run, "completed");
      } else if (plan.waiting.length === 0 && run.running.size === 0 && run.state.org?.escalation?.status !== "waiting") {
        failRun(run, "NO_PROGRESS", "没有可激活的节点、没有运行中的节点、也没有等待中的 human_gate");
      }
      if (run.state.status === "running") {
        if (run.orgWiring?.enabled) syncOrg(run);
        const after = next(run.state, run.ir);
        if (after.loopActions.length === 0 && after.ready.length === 0 && after.running.length === 0 && after.waiting.length === 0) {
          if (hasPendingOrgGate(run.state)) {
            // 等待人工裁决（resumeGate），不判完成也不判无进展
          } else if (after.complete) settleRun(run, "completed");
          else failRun(run, "NO_PROGRESS", "没有可激活的节点、没有运行中的节点、也没有等待中的 human_gate");
        }
      }
    } finally {
      if (prevStatus === "paused" && run.state.status === "running") run.state.status = "paused";
    }
    return cloneState(run.state);
  }

  function replay(runId, { toNode } = {}) {
    const run = getRun(runId);
    let idx = run.checkpoints.length - 1;
    if (typeof toNode === "string") {
      const at = run.checkpoints.findIndex((c) => c.state.nodes?.[toNode]?.state === "pending" || c.state.nodes?.[toNode]?.state === "idle");
      if (at >= 0) idx = at;
      else if (run.checkpoints.length > 0) idx = 0;
    }
    if (idx < 0) return { ok: true, runId, checkpointIndex: -1, reason: null, state: null, next: null, adapterCalls: 0, sideEffects: 0 };
    const cp = run.checkpoints[idx];
    const replayed = cloneState(cp.state);
    replayed.status = "running";
    delete replayed.finishedAt;
    delete replayed.error;
    const plan = next(replayed, run.ir);
    return {
      ok: true,
      runId,
      checkpointIndex: idx,
      reason: cp.reason,
      createdAt: cp.createdAt,
      state: replayed,
      next: plan,
      // 重放只做规则与投影：不执行适配器、不改当前 run、不发事件
      adapterCalls: 0,
      sideEffects: 0
    };
  }

  function getRunSnapshot(runId) {
    const run = getRun(runId);
    return { runId, state: cloneState(run.state), events: structuredClone(run.events), checkpoints: run.checkpoints.map((c) => ({ seq: c.seq, reason: c.reason, createdAt: c.createdAt, nodeId: c.nodeId ?? null })) };
  }

  function listRuns() {
    return [...runs.keys()].sort();
  }

  // ---- org ↔ runtime 接线（P7 · B）：阶段自动推进 / approvalPoints 自动 human_gate / council 平票自动 human_gate / 返工自动回滚 ----
  function orgPhaseNodes(run, phase) {
    const owners = Array.isArray(phase?.ownerRoles) ? phase.ownerRoles : [];
    return [...run.nodeMap.values()].filter((node) => owners.includes(orgRoleForNode(run.state, node)));
  }

  function orgApprovalPoint(run, phaseName) {
    const def = run.state.org?.definition ?? {};
    const aps = Array.isArray(def.approvalPoints) ? def.approvalPoints : [];
    return aps.find((ap) => ap && ap.phase === phaseName) ?? null;
  }

  function createOrgApprovalGate(run, phase, ap) {
    const org = run.state.org;
    org.approvalSeq += 1;
    const eventId = `org-approval:${run.runId}:${org.approvalSeq}`;
    const approval = {
      seq: org.approvalSeq, status: "waiting", eventId, phase: phase.name, approver: ap.approver,
      question: `阶段「${phase.name}」的审批点：需要角色 ${ap.approver} 签署批准；批准后继续，拒绝则自动进入返工`,
      requestedAt: run.clock(), resolution: null, resolvedAt: null
    };
    org.approval = approval;
    org.approvals.push(approval);
    const current = approval;
    run.gateWaiters.set(eventId, {
      eventId, nodeId: null, orgApproval: true, resolve: () => {},
      reject: (err) => { if (current.status === "waiting") { current.status = "cancelled"; current.resolution = { cancelled: true, reason: String(err?.message ?? err) }; } }
    });
    emit(run, { type: "org/approval-requested", eventId, phase: phase.name, approver: ap.approver, question: approval.question, seq: approval.seq });
    return approval;
  }

  /** 幂等：推进已完成的阶段；对已完成的阶段检查 approvalPoints，必要时创建 Synthetic human_gate 并停住。 */
  function syncOrg(run) {
    const org = run.state.org;
    if (!run.orgWiring?.enabled || !org) return false;
    initOrgWiringState(org);
    let changed = false;
    const phases = Array.isArray(org.definition?.phases) ? org.definition.phases : [];
    let guard = 0;
    while (phases.length > 0 && guard++ < phases.length + 2) {
      let curIdx = phases.findIndex((p) => p && p.name === org.currentPhase);
      if (curIdx < 0) break;
      // 角色进展：某个更后阶段的角色节点已完成 → 当前阶段推进到那个阶段（允许跨过未齐的阶段，阶段是报告/审批视角而非调度门）。
      let progressedIdx = curIdx;
      for (const node of run.nodeMap.values()) {
        if (run.state.nodes[node.id]?.state !== "completed") continue;
        const role = orgRoleForNode(run.state, node);
        for (let i = phases.length - 1; i > progressedIdx; i -= 1) {
          if (Array.isArray(phases[i]?.ownerRoles) && phases[i].ownerRoles.includes(role)) { progressedIdx = i; break; }
        }
      }
      if (progressedIdx > curIdx) {
        const from = org.currentPhase;
        org.currentPhase = phases[progressedIdx].name;
        org.phaseHistory.push({ seq: org.phaseHistory.length + 1, from, to: org.currentPhase, at: run.clock(), reason: "role-progress" });
        emit(run, { type: "org/phase-advanced", from, to: org.currentPhase, seq: org.phaseHistory.length, reason: "role-progress" });
        curIdx = progressedIdx;
        changed = true;
      }
      const cur = phases[curIdx];
      const owned = orgPhaseNodes(run, cur);
      const done = owned.length === 0 || owned.every((n) => ["completed", "skipped"].includes(run.state.nodes[n.id]?.state));
      if (!done) break;
      if (run.orgWiring.autoApprovals) {
        const ap = orgApprovalPoint(run, cur.name);
        if (ap) {
          const prior = org.approval;
          if (prior && prior.phase === cur.name && prior.status === "approved") { /* 已经批准，继续 */ }
          else if (prior && prior.phase === cur.name && prior.status === "waiting") break;
          else if (org.escalation?.status === "waiting" || org.tally?.status === "waiting") break;
          else { createOrgApprovalGate(run, cur, ap); changed = true; break; }
        }
      }
      if (run.orgWiring.autoPhase && curIdx < phases.length - 1) {
        const to = phases[curIdx + 1].name;
        org.phaseHistory.push({ seq: org.phaseHistory.length + 1, from: cur.name, to, at: run.clock(), reason: "phase-complete" });
        org.currentPhase = to;
        changed = true;
        emit(run, { type: "org/phase-advanced", from: cur.name, to, seq: org.phaseHistory.length });
        continue;
      }
      break;
    }
    return changed;
  }

  function rollbackForRework(run, record) {
    const org = run.state.org;
    if (!org || !run.orgWiring?.enabled || !run.orgWiring.autoRollback) return null;
    if (run.running.size > 0) return { skipped: true, reason: "RUN_BUSY", message: "仍有节点在运行，未执行自动回滚" };
    const cp = run.checkpoints.length > 0 ? run.checkpoints[run.checkpoints.length - 1] : null;
    const snapshot = cp ? cp.state : run.initialState;
    if (!snapshot) return null;
    // 恢复图进度到检查点（或初始快照），但保留预算/用量与 org 审计/返工计数。
    run.state.nodes = structuredClone(snapshot.nodes);
    run.state.loops = structuredClone(snapshot.loops ?? {});
    run.state.iteration = snapshot.iteration ?? 0;
    if (org.approval?.status === "waiting") run.gateWaiters.delete(org.approval.eventId);
    if (org.tally?.status === "waiting") run.gateWaiters.delete(org.tally.eventId);
    org.approval = null;
    org.tally = null;
    const phases = Array.isArray(org.definition?.phases) ? org.definition.phases : [];
    const back = org.rework.backTo;
    let target = phases.some((p) => p.name === back) ? back : null;
    if (!target && typeof back === "string") {
      const byRole = phases.find((p) => Array.isArray(p.ownerRoles) && p.ownerRoles.includes(back));
      if (byRole) target = byRole.name;
    }
    const fromPhase = org.currentPhase;
    if (target) org.currentPhase = target;
    org.rollbackSeq += 1;
    const info = {
      seq: org.rollbackSeq, at: run.clock(), reason: record.reason, basis: record.basis ?? null,
      fromCheckpoint: cp ? cp.seq : null, source: cp ? "checkpoint" : "initial",
      fromPhase, toPhase: org.currentPhase, nodeId: record.nodeId ?? null
    };
    org.rollbacks.push(info);
    emit(run, { type: "org/rollback", ...info });
    return info;
  }

  function tallyCouncil(runId, input = {}) {
    const run = getRun(runId);
    if (isTerminal(run.state.status)) return { ok: false, error: { code: "RUN_TERMINAL", message: "run 已结束，不能计票" } };
    const org = run.state.org;
    if (!org) return { ok: false, error: { code: "ORG_NOT_PRESENT", message: "该 run 的 IR 没有 org 层" } };
    if (!run.orgWiring?.enabled || !run.orgWiring.councilTally) return { ok: false, error: { code: "ORG_WIRING_DISABLED", message: "未启用 orgWiring（councilTally）；start 时传 orgWiring:true" } };
    if (org.pattern !== "council") return { ok: false, error: { code: "ORG_COUNCIL_REQUIRED", message: "只有 council 模式的 org 可以计票" } };
    if (org.tally && org.tally.status === "waiting") {
      return { ok: true, tie: true, escalatedToHumanGate: true, action: "escalated", alreadyWaiting: true, eventId: org.tally.eventId, tally: org.tally.tally };
    }
    let tally;
    try {
      tally = tallyCouncilVotes(input);
    } catch (e) {
      return { ok: false, error: { code: "ORG_TALLY_INVALID", message: String(e?.message ?? e) } };
    }
    if (!tally || tally.ok === false) {
      return { ok: false, error: { code: "ORG_TALLY_INVALID", message: String(tally?.error?.message ?? " council 计票失败"), details: tally?.error ?? null } };
    }
    initOrgWiringState(org);
    org.tallySeq += 1;
    const seq = org.tallySeq;
    const at = run.clock();
    if (tally.tie || tally.escalatedToHumanGate) {
      const eventId = `org-tally:${run.runId}:${seq}`;
      const record = {
        seq, status: "waiting", eventId, mode: tally.mode ?? input.mode ?? null, tie: true,
        tiedOptions: [...(tally.tiedOptions ?? [])],
        question: `议会投票平票（${(tally.tiedOptions ?? []).join(" / ")}）：请人工裁决（data.decision=获胜选项，或 data.action=rework）`,
        tally: structuredClone(tally), requestedAt: at, resolution: null, resolvedAt: null
      };
      org.tally = record;
      org.tallies.push(record);
      const current = record;
      run.gateWaiters.set(eventId, {
        eventId, nodeId: null, orgTally: true, resolve: () => {},
        reject: (err) => { if (current.status === "waiting") { current.status = "cancelled"; current.resolution = { cancelled: true, reason: String(err?.message ?? err) }; } }
      });
      emit(run, { type: "org/tally", eventId, tie: true, escalatedToHumanGate: true, tiedOptions: [...record.tiedOptions], mode: record.mode, seq });
      return { ok: true, tie: true, escalatedToHumanGate: true, action: "escalated", eventId, tally: structuredClone(tally) };
    }
    const record = { seq, status: "resolved", eventId: null, mode: tally.mode ?? input.mode ?? null, tie: false, winner: tally.winner, tally: structuredClone(tally), requestedAt: at, resolvedAt: at, resolution: { winner: tally.winner } };
    org.tally = record;
    org.tallies.push(record);
    emit(run, { type: "org/tally", eventId: null, tie: false, escalatedToHumanGate: false, winner: tally.winner, mode: record.mode, seq });
    return { ok: true, tie: false, escalatedToHumanGate: false, action: "resolved", winner: tally.winner, tally: structuredClone(tally) };
  }

  // ---- org 层（P3c）：返工上限 → human_gate 升级；运行时干预（审计 + 可重放，不改 IR）----

  function requestRework(runId, { reason, basis, nodeId } = {}) {
    const run = getRun(runId);
    if (isTerminal(run.state.status)) return { ok: false, error: { code: "RUN_TERMINAL", message: "run 已结束，不能请求返工" } };
    const org = run.state.org;
    if (!org) return { ok: false, error: { code: "ORG_NOT_PRESENT", message: "该 run 的 IR 没有 org 层，不能请求返工" } };
    if (typeof reason !== "string" || reason.trim() === "") {
      return { ok: false, error: { code: "REWORK_REASON_REQUIRED", message: "返工必须给出 reason（原因）" } };
    }
    if (basis !== undefined && typeof basis !== "string") return { ok: false, error: { code: "REWORK_BASIS_INVALID", message: "basis 必须是字符串（裁决依据 / 验收条目）" } };
    if (nodeId !== undefined && !run.nodeMap.has(nodeId)) return { ok: false, error: { code: "ORG_NODE_UNKNOWN", message: `节点不存在：${nodeId}` } };
    const rework = org.rework;
    rework.count += 1;
    const record = { seq: rework.count, count: rework.count, at: run.clock(), ...(nodeId !== undefined ? { nodeId } : {}), reason, ...(basis !== undefined ? { basis } : {}) };
    rework.history.push(record);
    if (rework.count <= rework.maxTimes) {
      const remaining = rework.maxTimes - rework.count;
      emit(run, { type: "org/rework", ...record, remaining, maxTimes: rework.maxTimes, backTo: rework.backTo });
      const rollback = rollbackForRework(run, record);
      return { ok: true, action: "rework", count: rework.count, remaining, maxTimes: rework.maxTimes, backTo: rework.backTo, rework: structuredClone(rework), ...(rollback ? { rollback } : {}) };
    }
    // 超过上限（默认 maxTimes=2）：自动升级到人工裁决（与 human_gate 共用 resumeGate 的 eventId + data）
    if (org.escalation && org.escalation.status === "waiting") {
      emit(run, { type: "org/escalation-requested-again", ...record, eventId: org.escalation.eventId });
      return { ok: true, action: "escalated", alreadyWaiting: true, count: rework.count, maxTimes: rework.maxTimes, escalation: structuredClone(org.escalation), rework: structuredClone(rework) };
    }
    org.escalationSeq += 1;
    const eventId = `org-escalation:${run.runId}:${org.escalationSeq}`;
    const question = `返工次数已达上限（${rework.maxTimes} 次），自动升级人工裁决：请决定接受现状、允许继续返工，或终止本次 run。最近原因：${reason}`;
    const escalation = {
      status: "waiting",
      eventId,
      question,
      count: rework.count,
      maxTimes: rework.maxTimes,
      reason,
      ...(basis !== undefined ? { basis } : {}),
      ...(nodeId !== undefined ? { nodeId } : {}),
      requestedAt: run.clock(),
      resolution: null
    };
    org.escalation = escalation;
    const currentEsc = escalation;
    run.gateWaiters.set(eventId, {
      nodeId: null,
      orgEscalation: true,
      resolve: () => {},
      reject: (err) => {
        if (currentEsc.status === "waiting") {
          currentEsc.status = "cancelled";
          currentEsc.resolution = { cancelled: true, reason: String(err?.message ?? err) };
        }
      }
    });
    emit(run, { type: "org/escalation", eventId, question, ...record, remaining: 0, maxTimes: rework.maxTimes });
    return { ok: true, action: "escalated", count: rework.count, maxTimes: rework.maxTimes, escalation: structuredClone(escalation), rework: structuredClone(rework) };
  }

  function intervene(runId, intervention = {}) {
    const run = getRun(runId);
    if (isTerminal(run.state.status)) return { ok: false, error: { code: "RUN_TERMINAL", message: "run 已结束，不能干预" } };
    const org = run.state.org;
    if (!org) return { ok: false, error: { code: "ORG_NOT_PRESENT", message: "该 run 的 IR 没有 org 层" } };
    const type = intervention?.type;
    const at = run.clock();
    const by = typeof intervention.by === "string" && intervention.by ? intervention.by : "user";
    const def = org.definition;
    const roles = Array.isArray(def.roles) ? def.roles : [];
    const phases = Array.isArray(def.phases) ? def.phases : [];
    const audit = (entry) => {
      org.interventionSeq += 1;
      const record = { seq: org.interventionSeq, at, by, ...entry };
      org.interventions.push(record);
      emit(run, { type: "run/intervene", intervention: record });
      return record;
    };
    if (type === "reassign-role") {
      const { nodeId, roleId } = intervention;
      if (!run.nodeMap.has(nodeId)) return { ok: false, error: { code: "ORG_NODE_UNKNOWN", message: `节点不存在：${nodeId}` } };
      if (!roles.some((r) => r.id === roleId)) return { ok: false, error: { code: "ORG_ROLE_UNKNOWN", message: `角色未在 org.roles 声明：${roleId}` } };
      const previousRole = org.roleOverrides[nodeId] ?? run.nodeMap.get(nodeId).role ?? null;
      org.roleOverrides[nodeId] = roleId;
      const record = audit({ type, nodeId, roleId, previousRole });
      return { ok: true, intervention: record, role: orgRoleForNode(run.state, run.nodeMap.get(nodeId)) };
    }
    if (type === "force-phase") {
      const { phase } = intervention;
      if (!phases.some((p) => p && p.name === phase)) return { ok: false, error: { code: "ORG_PHASE_UNKNOWN", message: `阶段不存在：${phase}` } };
      const previousPhase = org.currentPhase;
      org.currentPhase = phase;
      const record = audit({ type, phase, previousPhase });
      return { ok: true, intervention: record, currentPhase: phase };
    }
    if (type === "takeover") {
      const { nodeId } = intervention;
      if (!run.nodeMap.has(nodeId)) return { ok: false, error: { code: "ORG_NODE_UNKNOWN", message: `节点不存在：${nodeId}` } };
      org.takeovers[nodeId] = true;
      const record = audit({ type, nodeId });
      return { ok: true, intervention: record };
    }
    if (type === "switch-org") {
      const newOrg = intervention.org;
      const check = validateOrg({ nodes: run.ir.nodes, org: newOrg });
      if (!check.ok) return { ok: false, error: { code: "ORG_INVALID", message: "新 org 不通过校验，切换被拒绝", details: check.errors } };
      const previousPattern = org.pattern;
      const previousVersion = org.version;
      org.definition = structuredClone(newOrg);
      org.pattern = newOrg.pattern ?? null;
      org.version = newOrg.version ?? null;
      const newPhases = Array.isArray(newOrg.phases) ? newOrg.phases : [];
      if (newPhases.length === 0) org.currentPhase = null;
      else if (!newPhases.some((p) => p.name === org.currentPhase)) org.currentPhase = newPhases[0].name;
      org.rework.maxTimes = Number.isInteger(newOrg.rework?.maxTimes) ? newOrg.rework.maxTimes : 2;
      org.rework.backTo = newOrg.rework?.backTo ?? null;
      org.approval = null;
      org.tally = null;
      for (const [nid, rid] of Object.entries(org.roleOverrides)) {
        if (!newOrg.roles.some((r) => r.id === rid)) delete org.roleOverrides[nid];
      }
      const record = audit({ type: "switch-org", pattern: org.pattern, version: org.version, previousPattern, previousVersion });
      return { ok: true, intervention: record, pattern: org.pattern };
    }
    return { ok: false, error: { code: "INTERVENTION_UNKNOWN", message: `未知干预类型：${String(type)}（支持 reassign-role / force-phase / takeover / switch-org）` } };
  }

  function switchOrg(runId, newOrg) {
    return intervene(runId, { type: "switch-org", org: newOrg });
  }

  return { start, pause, resume, stop, step, state, checkpoint, resumeGate, replay, listRuns, getRunSnapshot, requestRework, intervene, switchOrg, tallyCouncil };
}
