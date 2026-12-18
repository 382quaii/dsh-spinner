// P3c · org 层（flat / phased / pair）：validateOrg 静态门禁、模式构造、运行时角色、返工升级 human_gate、干预审计与重放、org 切换不改 flow IR。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { validateIR, validateOrg } from "../packages/core-contracts/validate.js";
import { applyOrgPattern, buildOrgPattern, ORG_PATTERNS } from "../packages/forge-org/index.js";
import { createOrgState, orgRoleForNode } from "../packages/forge-org/state.js";
import { createRuntime, createSubagentAdapter } from "../packages/forge-runtime/index.js";
import { contractHash } from "../packages/forge-authoring/contract.js";
import { validateTemplate } from "../packages/forge-authoring/validate-template.js";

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
const codes = (result) => result.errors.map((e) => e.code);
const pairIr = (opts = {}) => {
  const r = applyOrgPattern(fixture("valid-minimal"), "pair", { judgeNodeIds: ["draft"], ...opts });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  return r.ir;
};
const phasedIr = (opts = {}) => {
  const r = applyOrgPattern(fixture("valid-minimal"), "phased", { judgeNodeIds: ["draft"], exploreNodeIds: ["user_input"], ...opts });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  return r.ir;
};

test("validateOrg：无 org 的 IR 全部放行；五个模式构造出的 org 都通过（含 validateIR 级联）", () => {
  assert.deepEqual([...ORG_PATTERNS], ["flat", "phased", "pair", "editor-review", "council"]);
  const plain = fixture("valid-minimal");
  assert.equal(validateOrg(plain).present, false);
  assert.equal(validateOrg(plain).ok, true);
  assert.equal(validateIR(plain).ok, true);
  for (const pattern of ORG_PATTERNS) {
    const res = applyOrgPattern(plain, pattern, { judgeNodeIds: ["draft"], exploreNodeIds: ["user_input"] });
    assert.equal(res.ok, true, `${pattern}: ${JSON.stringify(res.errors)}`);
    const v = validateIR(res.ir);
    assert.equal(v.ok, true, `${pattern}: ${JSON.stringify(v.errors)}`);
    const vo = validateOrg(res.ir);
    assert.equal(vo.present, true);
    assert.equal(vo.ok, true);
  }
  const flat = applyOrgPattern(plain, "flat").ir;
  assert.deepEqual(flat.org.roles.map((r) => r.id), ["main"]);
  assert.equal(flat.org.judge, undefined);
  const pair = pairIr();
  assert.deepEqual(pair.org.roles.map((r) => r.id), ["main", "reviewer"]);
  assert.deepEqual(pair.org.judge, { roleId: "reviewer", onlyRead: true });
  const phased = phasedIr();
  assert.deepEqual(phased.org.roles.map((r) => r.id), ["lead", "explorer", "builder", "judge"]);
  assert.deepEqual(phased.org.phases.map((p) => p.name), ["explore", "build", "judge"]);
  assert.deepEqual(phased.org.approvalPoints, [{ phase: "judge", approver: "lead" }]);
  assert.deepEqual(phased.org.rework, { maxTimes: 2, backTo: "build" });
  assert.equal(phased.org.judge.roleId, "judge");
});

test("validateOrg：org 结构非法（roles/phases/judge/approvalPoints/rework/reportsTo 环）→ FORGE_E_ORG_INVALID", () => {
  const base = pairIr();
  const cases = [
    ["org 非对象", (ir) => { ir.org = "nope"; }, "org"],
    ["roles 空", (ir) => { ir.org.roles = []; }, "org.roles"],
    ["角色缺 name", (ir) => { delete ir.org.roles[0].name; }, "org.roles[0].name"],
    ["角色 id 重复", (ir) => { ir.org.roles[1].id = "main"; }, "org.roles[1].id"],
    ["reportsTo 引用不存在", (ir) => { ir.org.roles[0].reportsTo = "ghost"; }, "org.roles[0].reportsTo"],
    ["reportsTo 环", (ir) => { ir.org.roles[0].reportsTo = "reviewer"; ir.org.roles[1].reportsTo = "main"; }, "org.roles[0].reportsTo"],
    ["phases 非数组", (ir) => { ir.org.phases = "x"; }, "org.phases"],
    ["阶段缺 entry", (ir) => { delete ir.org.phases[0].entry; }, "org.phases[0].entry"],
    ["阶段 ownerRoles 引用未声明角色", (ir) => { ir.org.phases[0].ownerRoles = ["ghost"]; }, "org.phases[0].ownerRoles[0]"],
    ["approvalPoints 引用不存在阶段", (ir) => { ir.org.approvalPoints = [{ phase: "ghost", approver: "main" }]; }, "org.approvalPoints[0].phase"],
    ["approvalPoints 引用不存在角色", (ir) => { ir.org.approvalPoints = [{ phase: "work", approver: "ghost" }]; }, "org.approvalPoints[0].approver"],
    ["rework.maxTimes 负数", (ir) => { ir.org.rework.maxTimes = -1; }, "org.rework.maxTimes"],
    ["judge.roleId 不存在", (ir) => { ir.org.judge.roleId = "ghost"; }, "org.judge.roleId"],
    ["pattern=phased 缺 phases", (ir) => { ir.org.pattern = "phased"; ir.org.phases = []; }, "org.phases"],
    ["pattern 非字符串", (ir) => { ir.org.pattern = 123; }, "org.pattern"]
  ];
  for (const [label, mutate, expectedPath] of cases) {
    const ir = structuredClone(base);
    mutate(ir);
    const res = validateOrg(ir);
    assert.equal(res.ok, false, label);
    assert.ok(codes(res).includes("FORGE_E_ORG_INVALID"), `${label}: ${codes(res)}`);
    assert.ok(res.errors.some((e) => e.code === "FORGE_E_ORG_INVALID" && e.path === expectedPath), `${label} 期望 path ${expectedPath}，实际 ${res.errors.map((e) => e.path)}`);
  }
  // validateIR 也级联报出 ORG_INVALID
  const ir = structuredClone(base);
  ir.org.roles = [];
  assert.ok(codes(validateIR(ir)).includes("FORGE_E_ORG_INVALID"));
});

test("角色归属：node.role 缺失或引用未声明角色 → FORGE_E_ORG_ROLE_MISSING（validateIR 级联拒绝导入）", () => {
  const missing = pairIr();
  delete missing.nodes.find((n) => n.id === "answer").role;
  const r1 = validateIR(missing);
  assert.equal(r1.ok, false);
  assert.ok(codes(r1).includes("FORGE_E_ORG_ROLE_MISSING"));
  assert.ok(r1.errors.some((e) => e.code === "FORGE_E_ORG_ROLE_MISSING" && /没有归属角色/.test(e.message) && /answer/.test(e.message)));

  const ghost = pairIr();
  ghost.nodes.find((n) => n.id === "user_input").role = "ghost-team";
  const r2 = validateIR(ghost);
  assert.equal(r2.ok, false);
  assert.ok(codes(r2).includes("FORGE_E_ORG_ROLE_MISSING"));
  assert.ok(r2.errors.some((e) => /未在 org.roles 中声明/.test(e.message)));
  // 没有 org 的 IR 不受 node.role 影响
  const plain = fixture("valid-minimal");
  delete plain.nodes.find((n) => n.id === "answer").role;
  assert.equal(validateIR(plain).ok, true);
});

test("裁判独立性：裁判角色同时生产 / isJudge 节点不属于裁判 / 裁判是汇报上级 / onlyRead=false → FORGE_E_ORG_JUDGE_CONFLICT", () => {
  // ① 裁判角色拥有非裁判节点（生产节点）
  const produces = pairIr();
  produces.nodes.find((n) => n.id === "answer").role = "reviewer";
  const r1 = validateIR(produces);
  assert.equal(r1.ok, false);
  assert.ok(codes(r1).includes("FORGE_E_ORG_JUDGE_CONFLICT"));
  assert.ok(r1.errors.some((e) => /同时负责生产节点 "answer"/.test(e.message)));

  // ② 裁判角色拥有一个没标 isJudge 的节点（draft 原本是裁判节点，摘掉 isJudge）
  const unmarked = pairIr();
  delete unmarked.nodes.find((n) => n.id === "draft").isJudge;
  const r2 = validateIR(unmarked);
  assert.equal(r2.ok, false);
  assert.ok(codes(r2).includes("FORGE_E_ORG_JUDGE_CONFLICT"));

  // ③ isJudge 节点归属非裁判角色
  const wrongOwner = pairIr();
  wrongOwner.nodes.find((n) => n.id === "draft").role = "main";
  const r3 = validateIR(wrongOwner);
  assert.equal(r3.ok, false);
  assert.ok(r3.errors.some((e) => e.code === "FORGE_E_ORG_JUDGE_CONFLICT" && /必须归属裁判角色/.test(e.message)));

  // ④ 裁判是生产方的汇报上级（main.reportsTo = reviewer）
  const boss = pairIr();
  boss.org.roles.find((r) => r.id === "main").reportsTo = "reviewer";
  const r4 = validateOrg(boss);
  assert.equal(r4.ok, false);
  assert.ok(r4.errors.some((e) => e.code === "FORGE_E_ORG_JUDGE_CONFLICT" && /汇报/.test(e.message)));

  // ⑤ 裁判非只读
  const readWrite = pairIr();
  readWrite.org.judge.onlyRead = false;
  const r5 = validateOrg(readWrite);
  assert.equal(r5.ok, false);
  assert.ok(r5.errors.some((e) => e.code === "FORGE_E_ORG_JUDGE_CONFLICT" && e.path === "org.judge.onlyRead"));

  // phased 的 builder → lead（非裁判）合法
  const ok = phasedIr();
  assert.equal(validateIR(ok).ok, true);
});

test("applyOrgPattern：flat / phased / pair 不改原 IR、不改 flow 契约哈希与 manifest.version；不满足前置条件时报错", () => {
  const original = fixture("valid-minimal");
  const beforeJson = JSON.stringify(original);
  const beforeHash = contractHash(original);
  for (const pattern of ORG_PATTERNS) {
    const r = applyOrgPattern(original, pattern, { judgeNodeIds: ["draft"], exploreNodeIds: ["user_input"] });
    assert.equal(r.ok, true, pattern);
    assert.equal(JSON.stringify(original), beforeJson, "applyOrgPattern 不得修改入参");
    assert.notEqual(r.ir, original);
    assert.equal(contractHash(r.ir), beforeHash, `${pattern}: org 不进契约，flow 契约哈希不变`);
    assert.equal(r.ir.manifest.version, original.manifest.version);
    assert.ok(r.ir.nodes.every((n) => typeof n.role === "string" && n.role.length > 0));
  }
  const flat = applyOrgPattern(original, "flat").ir;
  assert.deepEqual(Object.fromEntries(flat.nodes.map((n) => [n.id, n.role])), { user_input: "main", draft: "main", answer: "main" });
  const pair = pairIr();
  assert.deepEqual(Object.fromEntries(pair.nodes.map((n) => [n.id, n.role])), { user_input: "main", draft: "reviewer", answer: "main" });
  assert.equal(pair.nodes.find((n) => n.id === "draft").isJudge, true);
  const phased = phasedIr();
  assert.deepEqual(Object.fromEntries(phased.nodes.map((n) => [n.id, n.role])), { user_input: "explorer", draft: "judge", answer: "builder" });
  // 模板上加 org：flow 契约哈希不变、模板门禁仍通过
  const tpl = template("feature-slice");
  const tplOut = applyOrgPattern(tpl, "flat", { roleId: "operator", roleName: "执行团队" });
  assert.equal(tplOut.ok, true);
  assert.equal(contractHash(tplOut.ir), contractHash(tpl));
  assert.equal(validateTemplate(tplOut.ir).ok, true);
  assert.ok(tplOut.ir.nodes.every((n) => n.role === "operator"));

  // 前置条件 / 选项错误
  assert.equal(applyOrgPattern(original, "pair", {}).ok, false);
  assert.equal(applyOrgPattern(original, "pair", {}).errors[0].code, "ORG_PATTERN_NEEDS_JUDGE");
  assert.equal(applyOrgPattern(original, "phased", { judgeNodeIds: ["nope"] }).errors[0].code, "ORG_NODE_UNKNOWN");
  assert.equal(applyOrgPattern(original, "flat", { exploreNodeIds: ["nope"] }).ok, true); // flat 不看 exploreNodeIds
  assert.equal(applyOrgPattern(original, "phased", { judgeNodeIds: ["draft"], exploreNodeIds: ["nope"] }).errors[0].code, "ORG_NODE_UNKNOWN");
  assert.equal(applyOrgPattern(original, "squad", {}).errors[0].code, "ORG_PATTERN_UNKNOWN");
  assert.equal(applyOrgPattern(original, "pair", { judgeNodeIds: ["draft"], maxTimes: -1 }).errors[0].code, "ORG_INVALID_OPTIONS");
  // buildOrgPattern 纯函数：不改 IR
  const snapshot = JSON.stringify(original);
  const built = buildOrgPattern("pair", original, { judgeNodeIds: ["draft"] });
  assert.equal(built.ok, true);
  assert.equal(JSON.stringify(original), snapshot);
});

test("运行时 org 初始化与角色上下文：ctx.role = node.role；state.org 记录 pattern/phases/rework", async () => {
  const ir = phasedIr();
  const rolesSeen = [];
  const adapter = createSubagentAdapter({
    run: async (node, input, ctx) => {
      rolesSeen.push({ node: node.id, role: ctx.role });
      return { text: "完成" };
    }
  });
  const rt = createRuntime();
  const id = rt.start(ir, { adapters: [adapter], input: { topic: "x" }, lease: { concurrency: 1 } });
  await waitFor(() => rt.state(id).status !== "running", { label: "org run" });
  const s = rt.state(id);
  assert.equal(s.status, "completed", JSON.stringify(s.error));
  assert.deepEqual(rolesSeen, [{ node: "draft", role: "judge" }]);
  assert.equal(s.org.pattern, "phased");
  assert.equal(s.org.version, "1");
  assert.equal(s.org.currentPhase, "explore");
  assert.deepEqual(s.org.roleOverrides, {});
  assert.deepEqual(s.org.rework, { count: 0, maxTimes: 2, backTo: "build", history: [] });
  assert.equal(s.org.escalation, null);
  assert.equal(s.org.definition.judge.roleId, "judge");
  // 无 org 的 run 不含 state.org
  const rt2 = createRuntime();
  const id2 = rt2.start(fixture("valid-minimal"), { adapters: [createSubagentAdapter({ run: async () => ({ text: "x" }) })], input: { topic: "x" } });
  await waitFor(() => rt2.state(id2).status !== "running");
  assert.equal(rt2.state(id2).org, undefined);
});

test("运行时干预：reassign-role / force-phase / takeover 被审计、发 run/intervene、ctx.role 跟随改派、IR 不变、replay 可重放", async () => {
  const ir = phasedIr();
  const rolesSeen = [];
  const events = [];
  const adapter = createSubagentAdapter({
    run: async (node, input, ctx) => {
      rolesSeen.push(ctx.role);
      return { text: "ok" };
    }
  });
  const rt = createRuntime();
  const id = rt.start(ir, { adapters: [adapter], input: { topic: "x" }, autoRun: false, onEvent: (e) => events.push(e) });
  assert.equal(rt.state(id).org.currentPhase, "explore");

  const r1 = rt.intervene(id, { type: "reassign-role", nodeId: "draft", roleId: "builder", by: "operator" });
  assert.equal(r1.ok, true);
  assert.equal(r1.role, "builder");
  assert.equal(r1.intervention.previousRole, "judge");
  assert.equal(r1.intervention.by, "operator");
  assert.equal(rt.state(id).org.roleOverrides.draft, "builder");
  assert.equal(ir.nodes.find((n) => n.id === "draft").role, "judge", "运行时改派不改 IR");

  const r2 = rt.intervene(id, { type: "force-phase", phase: "judge" });
  assert.equal(r2.ok, true);
  assert.equal(r2.currentPhase, "judge");
  assert.equal(r2.intervention.previousPhase, "explore");
  assert.equal(rt.state(id).org.currentPhase, "judge");

  const r3 = rt.intervene(id, { type: "takeover", nodeId: "draft" });
  assert.equal(r3.ok, true);
  assert.equal(rt.state(id).org.takeovers.draft, true);

  // 失败干预不写审计、不发事件
  assert.equal(rt.intervene(id, { type: "reassign-role", nodeId: "nope", roleId: "builder" }).error.code, "ORG_NODE_UNKNOWN");
  assert.equal(rt.intervene(id, { type: "reassign-role", nodeId: "draft", roleId: "ghost" }).error.code, "ORG_ROLE_UNKNOWN");
  assert.equal(rt.intervene(id, { type: "force-phase", phase: "ghost" }).error.code, "ORG_PHASE_UNKNOWN");
  assert.equal(rt.intervene(id, { type: "pause-branch", nodeId: "draft" }).error.code, "INTERVENTION_UNKNOWN");
  assert.equal(rt.state(id).org.interventions.length, 3);
  assert.equal(events.filter((e) => e.type === "run/intervene").length, 3);

  const cp = await rt.checkpoint(id, "org-audit");
  assert.equal(cp.state.org.interventions.length, 3);
  let guard = 0;
  while (rt.state(id).status === "running" && guard < 10) {
    await rt.step(id);
    guard += 1;
  }
  const s = rt.state(id);
  assert.equal(s.status, "completed", JSON.stringify(s.error));
  assert.deepEqual(rolesSeen, ["builder"], "改派后 ctx.role 使用 roleOverrides");
  assert.deepEqual(s.org.interventions.map((x) => [x.seq, x.type]), [[1, "reassign-role"], [2, "force-phase"], [3, "takeover"]]);
  assert.equal(rt.getRunSnapshot(id).events.filter((e) => e.type === "run/intervene").length, 3);

  // replay 的 state 副本里保留干预审计（可重放）；无副作用
  const rep = rt.replay(id);
  assert.equal(rep.ok, true);
  assert.equal(rep.state.org.interventions.length, 3);
  assert.equal(rep.state.org.currentPhase, "judge");
  assert.deepEqual(rep.state.org.roleOverrides, { draft: "builder" });
  assert.equal(rep.adapterCalls, 0);
  // 终态后干预被拒
  assert.equal(rt.intervene(id, { type: "force-phase", phase: "build" }).error.code, "RUN_TERMINAL");
  // 原 IR 自始至终未被改
  assert.equal(ir.nodes.find((n) => n.id === "draft").role, "judge");
  assert.equal(ir.org.currentPhase, undefined);
});

test("switchOrg：运行时切换组织不改 flow IR / 契约哈希；非法新 org 被拒；并发 run 互不影响", async () => {
  const flat = applyOrgPattern(fixture("valid-minimal"), "flat").ir;
  const pairOrg = pairIr().org;
  const hashBefore = contractHash(flat);
  const irJsonBefore = JSON.stringify(flat);
  const events = [];
  const rolesSeen = [];
  const adapter = createSubagentAdapter({ run: async (node, input, ctx) => { rolesSeen.push(ctx.role); return { text: "ok" }; } });
  const rt = createRuntime();
  const id = rt.start(flat, { adapters: [adapter], input: { topic: "x" }, autoRun: false, onEvent: (e) => events.push(e) });
  assert.equal(rt.state(id).org.pattern, "flat");

  const sw = rt.switchOrg(id, pairOrg);
  assert.equal(sw.ok, true);
  assert.equal(sw.pattern, "pair");
  const s = rt.state(id);
  assert.equal(s.org.pattern, "pair");
  assert.equal(s.org.version, "1");
  assert.deepEqual(s.org.roles ?? s.org.definition.roles.map((r) => r.id), ["main", "reviewer"]);
  assert.equal(s.org.definition.judge.roleId, "reviewer");
  assert.deepEqual(s.org.interventions.map((x) => x.type), ["switch-org"]);
  assert.equal(s.org.interventions[0].previousPattern, "flat");
  assert.equal(events.filter((e) => e.type === "run/intervene").length, 1);
  // flow IR 未被修改
  assert.equal(JSON.stringify(flat), irJsonBefore);
  assert.equal(contractHash(flat), hashBefore);
  assert.equal(flat.org.pattern, "flat");
  assert.equal(flat.manifest.version, "0.1.0");

  // 非法新 org 被拒且状态不变
  const bad = rt.switchOrg(id, { pattern: "pair", roles: [] });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, "ORG_INVALID");
  assert.ok(bad.error.details.some((e) => e.code === "FORGE_E_ORG_INVALID"));
  assert.equal(rt.state(id).org.pattern, "pair");
  assert.equal(rt.state(id).org.interventions.length, 1);

  let guard = 0;
  while (rt.state(id).status === "running" && guard < 10) {
    await rt.step(id);
    guard += 1;
  }
  assert.equal(rt.state(id).status, "completed");
  assert.deepEqual(rolesSeen, ["main"], "flat 的节点静态角色 main 在新 pair org 中仍是合法角色");
});

test("返工：上限内记录 org/rework；超过 maxTimes（默认 2）自动升级 human_gate（resumeGate 才能解除）；缺 reason 被拒", async () => {
  const events = [];
  const rt = createRuntime();
  const adapter = createSubagentAdapter({ run: async () => ({ text: "ok" }) });
  const id = rt.start(pairIr(), { adapters: [adapter], input: { topic: "x" }, autoRun: false, onEvent: (e) => events.push(e) });

  assert.equal(rt.requestRework(id, {}).error.code, "REWORK_REASON_REQUIRED");
  assert.equal(rt.requestRework(id, { reason: "x", nodeId: "ghost" }).error.code, "ORG_NODE_UNKNOWN");
  assert.equal(rt.state(id).org.rework.count, 0, "被拒的请求不计数");

  const r1 = rt.requestRework(id, { reason: "验收未通过", basis: "acceptance-1", nodeId: "draft" });
  assert.equal(r1.ok, true);
  assert.equal(r1.action, "rework");
  assert.equal(r1.count, 1);
  assert.equal(r1.remaining, 1);
  assert.equal(r1.maxTimes, 2);
  assert.equal(r1.backTo, "main");
  const r2 = rt.requestRework(id, { reason: "仍然不符合验收" });
  assert.equal(r2.action, "rework");
  assert.equal(r2.count, 2);
  assert.equal(r2.remaining, 0);
  assert.equal(events.filter((e) => e.type === "org/rework").length, 2);
  assert.equal(rt.state(id).org.escalation, null);

  const r3 = rt.requestRework(id, { reason: "第三次返工请求", basis: "acceptance-3", nodeId: "draft" });
  assert.equal(r3.action, "escalated");
  assert.equal(r3.count, 3);
  assert.equal(r3.maxTimes, 2);
  assert.equal(r3.escalation.status, "waiting");
  assert.match(r3.escalation.eventId, /^org-escalation:/);
  assert.match(r3.escalation.question, /自动升级人工裁决/);
  assert.equal(r3.escalation.basis, "acceptance-3");
  const s = rt.state(id);
  assert.equal(s.status, "running", "升级后 run 不失败、不完成，等待人工裁决");
  assert.equal(s.org.escalation.status, "waiting");
  assert.equal(s.org.rework.count, 3);
  assert.equal(s.org.rework.history.length, 3);
  assert.equal(s.org.rework.history[0].basis, "acceptance-1");
  assert.equal(events.filter((e) => e.type === "org/escalation").length, 1);

  // 等待期间再次请求：不新建 gate，沿用现有 escalation
  const r4 = rt.requestRework(id, { reason: "第四次" });
  assert.equal(r4.action, "escalated");
  assert.equal(r4.alreadyWaiting, true);
  assert.equal(r4.escalation.eventId, r3.escalation.eventId);
  assert.equal(events.filter((e) => e.type === "org/escalation").length, 1);

  // 只有 resumeGate(eventId, data) 能解除；普通 resume 不解除
  assert.equal(rt.resumeGate(id, { eventId: "wrong", data: {} }).error.code, "GATE_NOT_FOUND");
  const resolved = rt.resumeGate(id, { eventId: r3.escalation.eventId, data: { decision: "accept-current", note: "由人工签署放行" } });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.nodeId, null);
  const esc = rt.state(id).org.escalation;
  assert.equal(esc.status, "resolved");
  assert.deepEqual(esc.resolution, { decision: "accept-current", note: "由人工签署放行" });
  assert.equal(events.some((e) => e.type === "org/escalation-resolved"), true);
  // resumeGate 后状态仍 running，step 继续把图跑完
  let guard = 0;
  while (rt.state(id).status === "running" && guard < 10) {
    await rt.step(id);
    guard += 1;
  }
  assert.equal(rt.state(id).status, "completed", JSON.stringify(rt.state(id).error));
  assert.equal(rt.state(id).nodes.answer.output.text, "ok");
});

test("升级等待期间阻断完成：autoRun 下图已跑完也保持 running，resumeGate 解除后才 completed", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let started = 0;
  const adapter = createSubagentAdapter({
    run: async (node) => {
      if (node.id === "draft") {
        started += 1;
        await gate;
        return { text: "judge-output" };
      }
      return { text: "unused" };
    }
  });
  const rt = createRuntime();
  const id = rt.start(pairIr(), { adapters: [adapter], input: { topic: "x" }, lease: { concurrency: 1 } });
  await waitFor(() => started === 1, { label: "draft running" });
  const a = rt.requestRework(id, { reason: "r1" });
  const b = rt.requestRework(id, { reason: "r2" });
  const c = rt.requestRework(id, { reason: "r3" });
  assert.equal(a.action, "rework");
  assert.equal(b.action, "rework");
  assert.equal(c.action, "escalated");
  release({});
  await waitFor(() => rt.state(id).nodes.answer?.state === "completed", { label: "graph nodes finished" });
  await sleep(30);
  let s = rt.state(id);
  assert.equal(s.status, "running", "图跑完但 escalation 仍在等待人工裁决");
  assert.equal(s.org.escalation.status, "waiting");
  const rr = rt.resumeGate(id, { eventId: c.escalation.eventId, data: { decision: "accept-current" } });
  assert.equal(rr.ok, true);
  await waitFor(() => rt.state(id).status === "completed", { label: "completed after escalation resolved" });
  s = rt.state(id);
  assert.equal(s.status, "completed");
  assert.equal(s.org.escalation.status, "resolved");
  assert.equal(s.nodes.answer.output.text, "judge-output");
});

test("无 org 的 run：requestRework / intervene 返回 ORG_NOT_PRESENT；完成后的 run 返回 RUN_TERMINAL", async () => {
  const rt = createRuntime();
  const id = rt.start(fixture("valid-minimal"), { adapters: [createSubagentAdapter({ run: async () => ({ text: "ok" }) })], input: { topic: "x" }, autoRun: false });
  assert.equal(rt.requestRework(id, { reason: "x" }).error.code, "ORG_NOT_PRESENT");
  assert.equal(rt.intervene(id, { type: "force-phase", phase: "x" }).error.code, "ORG_NOT_PRESENT");
  await rt.stop(id);
  assert.equal(rt.state(id).status, "stopped");
});
