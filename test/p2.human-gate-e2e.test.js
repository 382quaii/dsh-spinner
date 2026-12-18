// P2 · 真实模板端到端试验（无模型：确定性 stub 适配器）：human_gate 等待/恢复 + 暂停/恢复；并行检索模板。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createRuntime, createSubagentAdapter } from "../packages/forge-runtime/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const template = (name) => JSON.parse(fs.readFileSync(path.join(root, `templates/${name}.json`), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(predicate, { timeout = 3000, interval = 2, label = "condition" } = {}) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error(`waitFor 超时：${label}`);
    await sleep(interval);
  }
}

test("repair-review-merge：跑到 human_confirm 停下等待；pause 期间恢复 gate 仍不越权推进；resume 后 merge → report", async () => {
  const ir = template("repair-review-merge");
  const outputs = {
    triage: { category: "bug", reproducible: true, need_info: false },
    reproduce: { repro_step: "step-1", observed: "observed-1" },
    fix: { change_summary: "summary", change_ref: "ref" },
    write_test: { test_report: "all green", added_tests: 1 },
    verify: { verification_report: "verified-report", verified: true },
    merge: { merged: "MERGED-REPAIR" }
  };
  const called = [];
  const events = [];
  const adapter = createSubagentAdapter({
    run: async (node) => {
      called.push(node.id);
      return structuredClone(outputs[node.id] ?? {});
    }
  });
  const rt = createRuntime();
  const id = rt.start(ir, { adapters: [adapter], input: { report: "crash on start" }, onEvent: (e) => events.push(e), lease: { concurrency: 4 }, autoRun: true });

  await waitFor(() => rt.state(id).nodes.human_confirm?.state === "waiting", { label: "human_confirm waiting" });
  let s = rt.state(id);
  assert.equal(s.status, "running");
  assert.equal(s.nodes.ask_user.state, "idle", "need_info=false 时 ask_user 分支不执行（未到终态前保持 idle）");
  assert.equal(s.nodes.route_need_info.selectedPort, "enough");
  assert.equal(s.nodes.verify.state, "completed");
  assert.deepEqual(s.nodes.info_join.output, { report_ready: "复现信息充分，无需补充" });
  assert.equal(s.nodes.merge.state, "idle");
  const gate = s.nodes.human_confirm.gate;
  assert.ok(gate.eventId);
  assert.match(gate.question, /批准合并/);
  assert.equal(gate.maxAsks, 2);
  assert.equal(gate.input.go, true, "route_verified.verified 控制边以 true 进入 human_confirm.go");
  assert.equal(gate.input.verification_report, "verified-report");
  assert.ok(events.some((e) => e.type === "node/waiting" && e.nodeId === "human_confirm"));
  assert.equal(called.includes("merge"), false);

  // 错误的 eventId 被拒绝
  const wrong = rt.resumeGate(id, { eventId: "not-a-gate", data: { merge_approved: true } });
  assert.equal(wrong.ok, false);
  assert.equal(wrong.error.code, "GATE_NOT_FOUND");
  assert.deepEqual(rt.resumeGate(id, {}).error.code, "GATE_EVENT_REQUIRED");

  // 等待期间暂停：gate 恢复后节点可完成，但不得启动 merge
  assert.equal(rt.pause(id), true);
  const ok = rt.resumeGate(id, { eventId: gate.eventId, data: { merge_approved: true } });
  assert.equal(ok.ok, true);
  await waitFor(() => rt.state(id).nodes.human_confirm.state === "completed", { label: "human_confirm completed" });
  await sleep(20);
  s = rt.state(id);
  assert.equal(s.status, "paused");
  assert.equal(s.nodes.merge.state, "idle", "暂停期间不能因 gate 恢复而启动 merge");
  assert.deepEqual(s.nodes.human_confirm.output, { merge_approved: true });
  assert.ok(events.some((e) => e.type === "gate/resumed" && e.nodeId === "human_confirm"));

  assert.equal(rt.resume(id), true);
  await waitFor(() => rt.state(id).status === "completed", { label: "repair run completed" });
  s = rt.state(id);
  assert.equal(s.status, "completed", JSON.stringify(s.error));
  assert.equal(s.nodes.merge.state, "completed");
  assert.equal(s.nodes.merge_join.state, "completed");
  assert.equal(s.nodes.report.state, "completed");
  assert.equal(s.nodes.report.output.text, "MERGED-REPAIR");
  assert.deepEqual(s.nodes.merge_join.output, { final_report: "MERGED-REPAIR" });
  assert.equal(called.includes("merge"), true);
  assert.equal(called.includes("ask_user"), false, "human_gate 由内置适配器处理，不应交给 subagent 适配器");
});

test("research-brief：并行检索 → all 汇合 → covered 分支跳过补检 → any 汇合 → report；不调用被阻断分支的适配器", async () => {
  const ir = template("research-brief");
  const outputs = {
    plan_queries: { search_queries: ["q1", "q2"] },
    search_docs: { sources: ["doc-a"] },
    search_web: { sources: ["web-a"] },
    assess_gaps: { has_gap: false, gap_notes: "" },
    extract_claims: { claims: ["c1"] },
    cross_check: { verified_claims: ["c1"], conflicts: [], conflict_count: 0 },
    compose_brief: { brief: "BRIEF-RESULT" }
  };
  const called = [];
  let active = 0;
  let maxActive = 0;
  const adapter = createSubagentAdapter({
    run: async (node, input) => {
      called.push(node.id);
      active += 1;
      maxActive = Math.max(maxActive, active);
      try {
        if (node.id === "search_docs" || node.id === "search_web") await sleep(8);
        return structuredClone(outputs[node.id] ?? {});
      } finally {
        active -= 1;
      }
    }
  });
  const rt = createRuntime();
  const id = rt.start(ir, { adapters: [adapter], input: { question: "Whats new?" }, lease: { concurrency: 4 } });
  await waitFor(() => rt.state(id).status !== "running", { label: "research run" });
  const s = rt.state(id);
  assert.equal(s.status, "completed", JSON.stringify(s.error));
  assert.ok(maxActive >= 2, "search_docs 与 search_web 应并行执行");
  assert.equal(s.nodes.route_coverage.selectedPort, "covered");
  assert.equal(s.nodes.clean_gate.state, "completed");
  assert.equal(s.nodes.evidence_join.state, "completed");
  assert.equal(s.nodes.route_conflict.selectedPort, "clean");
  assert.equal(s.nodes.review_join.state, "completed");
  assert.equal(s.nodes.human_review.state, "skipped", "无冲突时不进入人工裁决");
  assert.equal(s.nodes.report.output.text, "BRIEF-RESULT");
  // P3 对齐后的 join 输出映射：都是可用的数组 / 数字 / 字符串，不再是 undefined 或控制布尔值
  assert.deepEqual(s.nodes.merge_sources.output, { merged: ["doc-a", "web-a"], source_count: 2 });
  assert.deepEqual(s.nodes.clean_gate.output, { combined: ["doc-a", "web-a"], rounds: 1 });
  assert.deepEqual(s.nodes.evidence_join.output, { combined: ["doc-a", "web-a"], rounds: 1 });
  assert.deepEqual(s.nodes.review_join.output, { review_note: "无冲突：无需人工裁决" });
  assert.equal(s.nodes.compose_brief.inputs.review_note, "无冲突：无需人工裁决");
  assert.equal(called.includes("followup_queries"), false, "covered 分支不得调用 followup_queries");
  assert.equal(called.includes("followup_search"), false);
  assert.equal(called.includes("followup_merge"), false);
  assert.equal(called.includes("human_review"), false);
  assert.deepEqual([...new Set(called)].sort(), ["assess_gaps", "compose_brief", "cross_check", "extract_claims", "plan_queries", "search_docs", "search_web"]);
});
