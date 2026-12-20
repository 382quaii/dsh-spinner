// P7 · B：org ↔ runtime 接线（阶段自动推进 / approvalPoints 自动 human_gate / council 平票自动 human_gate / 返工自动回滚）
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyOrgPattern } from "../packages/forge-org/index.js";
import { createRuntime, createSubagentAdapter, normalizeOrgWiring, hasPendingOrgGate, classifyHumanDecision } from "../packages/forge-runtime/index.js";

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
const editorReviewIr = (opts = {}) => {
  const r = applyOrgPattern(fixture("valid-minimal"), "editor-review", { judgeNodeIds: ["draft"], ...opts });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  return r.ir;
};
const councilIr = () => {
  const r = applyOrgPattern(fixture("valid-minimal"), "council", { judgeNodeIds: ["draft"], memberCount: 2 });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  return r.ir;
};
function countingAdapter(counts) {
  return createSubagentAdapter({ run: async (node) => { counts[node.id] = (counts[node.id] ?? 0) + 1; return { text: `${node.id}-${counts[node.id]}` }; } });
}
async function stepToEnd(rt, id, limit = 30) {
  let guard = 0;
  while (rt.state(id).status === "running" && guard < limit) { await rt.step(id); guard += 1; }
}

test("B1/B3 editor-review：阶段自动推进 → signoff 自动 org/approval-requested 闸门停住 → 人工批准后自动继续完成；org 不改 flow IR", async () => {
  const ir = editorReviewIr();
  const orgBefore = JSON.stringify(ir.org);
  const events = [];
  const rt = createRuntime();
  const counts = {};
  const id = rt.start(ir, { adapters: [countingAdapter(counts)], input: { topic: "x" }, orgWiring: true, onEvent: (e) => events.push(e) });
  await waitFor(() => rt.state(id).org?.approval?.status === "waiting", { label: "signoff pending" });
  let s = rt.state(id);
  assert.equal(s.status, "running", "等待签署时不得完成");
  assert.equal(s.org.currentPhase, "signoff");
  assert.equal(s.org.approvals.length, 1);
  const ap = s.org.approval;
  assert.equal(ap.phase, "signoff");
  assert.equal(ap.approver, "signer");
  assert.match(ap.eventId, /^org-approval:/);
  assert.equal(s.nodes.draft.state, "completed");
  assert.equal(s.nodes.answer.state, "idle", "审批闸门等待时不启动后续节点");
  assert.equal(s.nodes.answer.state !== "completed", true);
  assert.ok(events.some((e) => e.type === "org/phase-advanced" && e.to === "edit"));
  assert.ok(events.some((e) => e.type === "org/phase-advanced" && e.to === "signoff"));
  assert.ok(events.some((e) => e.type === "org/approval-requested" && e.eventId === ap.eventId));
  assert.equal(JSON.stringify(ir.org), orgBefore, "runtime org 接线不修改 IR");
  // 未 resolve 时 step 不推进、不判完成
  await rt.step(id);
  assert.equal(rt.state(id).status, "running");
  assert.equal(rt.state(id).org.approval.status, "waiting");
  // 批准 → 自动继续
  const rr = rt.resumeGate(id, { eventId: ap.eventId, data: { decision: "approve", by: "signer" } });
  assert.equal(rr.ok, true);
  await waitFor(() => rt.state(id).status === "completed", { label: "completed after approval" });
  s = rt.state(id);
  assert.equal(s.org.approval.status, "approved");
  assert.equal(s.org.approvals[0].resolution.decision, "approve");
  assert.equal(s.nodes.answer.state, "completed");
  assert.equal(counts.draft, 1);
  assert.ok(events.some((e) => e.type === "org/approval-resolved" && e.approved === true));
  assert.equal(events.some((e) => e.type === "gate/resumed"), true);
});

test("B1/B2/B3 拒绝签署 → 自动返工 → 回滚到初始快照重跑 → 再次签署闸门 → 批准 → 完成", async () => {
  const ir = editorReviewIr();
  const events = [];
  const counts = {};
  const rt = createRuntime();
  const id = rt.start(ir, { adapters: [countingAdapter(counts)], input: { topic: "x" }, orgWiring: true, onEvent: (e) => events.push(e) });
  await waitFor(() => rt.state(id).org?.approval?.status === "waiting", { label: "first signoff pending" });
  const first = rt.state(id).org.approval;
  const rr = rt.resumeGate(id, { eventId: first.eventId, data: { decision: "reject", reason: "needs changes" } });
  assert.equal(rr.ok, true);
  let s = rt.state(id);
  assert.equal(s.org.rework.count, 1, "拒绝审批自动转成一次返工");
  assert.equal(s.org.approvals[0].status, "rejected");
  assert.equal(s.org.rollbacks.length, 1);
  assert.equal(s.org.rollbacks[0].source, "initial");
  assert.equal(s.org.rollbacks[0].fromCheckpoint, null);
  assert.equal(s.org.rollbacks[0].toPhase, "draft");
  assert.ok(events.some((e) => e.type === "org/approval-resolved" && e.approved === false));
  assert.ok(events.some((e) => e.type === "org/rework" && e.seq === 1));
  assert.ok(events.some((e) => e.type === "org/rollback"));
  // 自动重跑（无 checkpoint 时回到初始快照）→ 第二次抵达签署闸门
  await waitFor(() => rt.state(id).org?.approval?.status === "waiting" && rt.state(id).org.approvals.length === 2, { label: "second signoff pending" });
  s = rt.state(id);
  assert.equal(s.status, "running");
  assert.equal(counts.draft, 2, "draft 节点被回滚并重跑");
  assert.equal(s.org.currentPhase, "signoff");
  const second = s.org.approval;
  assert.notEqual(second.eventId, first.eventId);
  rt.resumeGate(id, { eventId: second.eventId, data: { approved: true, note: "ok" } });
  await waitFor(() => rt.state(id).status === "completed", { label: "completed after re-approval" });
  s = rt.state(id);
  assert.equal(s.org.approval.status, "approved");
  assert.equal(s.org.approval.note, undefined);
  assert.equal(s.nodes.answer.state, "completed");
  assert.equal(counts.draft, 2);
});

test("B1 council：平票自动创建 org/tally human_gate → 人工裁决 → resume 继续完成；非平票直接胜出；错误路径", async () => {
  const rt = createRuntime();
  const counts = {};
  const events = [];
  const id = rt.start(councilIr(), { adapters: [countingAdapter(counts)], orgWiring: { enabled: true, autoApprovals: false }, onEvent: (e) => events.push(e) });
  // 平票：member_1 投 A，member_2 投 B（等权 → 1:1）
  const tied = rt.tallyCouncil(id, { mode: "binary", options: ["A", "B"], votes: [{ roleId: "member_1", option: "A" }, { roleId: "member_2", option: "B" }] });
  assert.equal(tied.ok, true);
  assert.equal(tied.tie, true);
  assert.equal(tied.escalatedToHumanGate, true);
  assert.equal(tied.action, "escalated");
  assert.match(tied.eventId, /^org-tally:/);
  let s = rt.state(id);
  assert.equal(s.status, "running");
  assert.equal(s.org.tally.status, "waiting");
  assert.equal(s.org.tally.tie, true);
  assert.deepEqual([...s.org.tally.tiedOptions].sort(), ["A", "B"]);
  assert.equal(hasPendingOrgGate(s), true);
  assert.ok(events.some((e) => e.type === "org/tally" && e.tie === true && e.eventId === tied.eventId));
  // 等待期间图不会自动跑完
  await sleep(20);
  assert.equal(rt.state(id).status, "running");
  assert.equal(rt.state(id).nodes.answer.state, "idle");
  // 重复计票沿用同一闸门
  const again = rt.tallyCouncil(id, { mode: "binary", options: ["A", "B"], votes: [{ roleId: "member_1", option: "A" }] });
  assert.equal(again.alreadyWaiting, true);
  assert.equal(again.eventId, tied.eventId);
  // 人工裁决 → 继续
  const rr = rt.resumeGate(id, { eventId: tied.eventId, data: { decision: "A", by: "chair" } });
  assert.equal(rr.ok, true);
  await waitFor(() => rt.state(id).status === "completed", { label: "completed after tally decision" });
  s = rt.state(id);
  assert.equal(s.org.tally.status, "resolved");
  assert.equal(s.org.tally.winner, "A");
  assert.equal(s.org.tally.resolution.decision, "A");
  assert.ok(events.some((e) => e.type === "org/tally-resolved" && e.eventId === tied.eventId));
  assert.equal(counts.draft, 1);

  // 非平票直接胜出，不建闸门；手动 step 跑完
  const rt2 = createRuntime();
  const id2 = rt2.start(councilIr(), { adapters: [createSubagentAdapter({ run: async () => ({ text: "ok" }) })], orgWiring: { enabled: true, autoApprovals: false }, autoRun: false });
  const win = rt2.tallyCouncil(id2, { mode: "binary", options: ["A", "B"], weights: { member_1: 2, member_2: 1 }, votes: [{ roleId: "member_1", option: "A" }, { roleId: "member_2", option: "B" }] });
  assert.equal(win.ok, true);
  assert.equal(win.tie, false);
  assert.equal(win.escalatedToHumanGate, false);
  assert.equal(win.winner, "A");
  assert.equal(rt2.state(id2).org.tally.status, "resolved");
  assert.equal(rt2.state(id2).org.tally.eventId, null);
  await stepToEnd(rt2, id2);
  assert.equal(rt2.state(id2).status, "completed");

  // 错误路径
  const rt3 = createRuntime();
  const noOrg = rt3.start(fixture("valid-minimal"), { adapters: [createSubagentAdapter({ run: async () => ({ text: "ok" }) })], orgWiring: true, autoRun: false });
  assert.equal(rt3.tallyCouncil(noOrg, {}).error.code, "ORG_NOT_PRESENT");
  const plain = rt.start(councilIr(), { adapters: [createSubagentAdapter({ run: async () => ({ text: "ok" }) })], autoRun: false });
  assert.equal(rt.tallyCouncil(plain, {}).error.code, "ORG_WIRING_DISABLED");
  const idBad = rt.start(councilIr(), { adapters: [createSubagentAdapter({ run: async () => ({ text: "ok" }) })], orgWiring: { enabled: true, autoApprovals: false }, autoRun: false });
  assert.equal(rt.tallyCouncil(idBad, { mode: "binary", options: ["A", "B"], votes: [{ roleId: "member_1", option: "A" }, { roleId: "member_1", option: "B" }] }).error.code, "ORG_TALLY_INVALID");
  const nonCouncil = rt3.start(editorReviewIr(), { adapters: [createSubagentAdapter({ run: async () => ({ text: "ok" }) })], orgWiring: true, autoRun: false });
  assert.equal(rt3.tallyCouncil(nonCouncil, {}).error.code, "ORG_COUNCIL_REQUIRED");
  assert.throws(() => rt3.tallyCouncil("nope", {}), (e) => e.code === "RUN_NOT_FOUND");
});

test("B3 阶段自动推进 + orgWiring 选项/判定辅助；默认关闭保持 P3c 纯诊断语义", async () => {
  assert.deepEqual(normalizeOrgWiring(undefined), { enabled: false, autoPhase: false, autoApprovals: false, autoRollback: false, councilTally: false });
  assert.deepEqual(normalizeOrgWiring(true), { enabled: true, autoPhase: true, autoApprovals: true, autoRollback: true, councilTally: true });
  assert.deepEqual(normalizeOrgWiring({ autoRollback: false }), { enabled: true, autoPhase: true, autoApprovals: true, autoRollback: false, councilTally: true });
  assert.deepEqual(normalizeOrgWiring({ enabled: false }), { enabled: false, autoPhase: false, autoApprovals: false, autoRollback: false, councilTally: false });
  assert.throws(() => normalizeOrgWiring("yes"), TypeError);
  assert.equal(classifyHumanDecision({ decision: "approve" }), "approved");
  assert.equal(classifyHumanDecision({ approved: false }), "rejected");
  assert.equal(classifyHumanDecision({ decision: "reject" }), "rejected");
  assert.equal(classifyHumanDecision({ action: "rework" }), "rejected");
  assert.equal(classifyHumanDecision(undefined), "approved");

  const ir = applyOrgPattern(fixture("valid-minimal"), "phased", { judgeNodeIds: ["draft"], exploreNodeIds: ["user_input"] }).ir;
  const rt = createRuntime();
  const id = rt.start(ir, { adapters: [createSubagentAdapter({ run: async () => ({ text: "ok" }) })], orgWiring: { enabled: true, autoApprovals: false }, input: { topic: "x" } });
  await waitFor(() => rt.state(id).status === "completed", { label: "phased completed" });
  const s = rt.state(id);
  assert.equal(s.status, "completed");
  assert.equal(s.org.currentPhase, "judge");
  assert.deepEqual(s.org.phaseHistory.map((h) => h.to), ["build", "judge"]);
  assert.ok(s.org.phaseHistory.every((h) => h.seq >= 1 && h.from && h.at));
  assert.equal(hasPendingOrgGate(s), false);
  // 默认（未启用 orgWiring）：org 只有 P3c 初始字段，不自动推进/不建审批闸门
  const rt2 = createRuntime();
  const id2 = rt2.start(editorReviewIr(), { adapters: [createSubagentAdapter({ run: async () => ({ text: "ok" }) })], input: { topic: "x" } });
  await waitFor(() => rt2.state(id2).status === "completed", { label: "legacy completed without approval gate" });
  const s2 = rt2.state(id2);
  assert.equal(s2.org.currentPhase, "draft");
  assert.equal(s2.org.approval, undefined);
  assert.equal(s2.org.approvals, undefined);
});
