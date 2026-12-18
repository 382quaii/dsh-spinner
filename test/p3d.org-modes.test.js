// P3d · org 剩余模式：editor-review（生产者 + 独立编辑 + 签发）与 council（独立成员投票 / 权重 / 聚类 / 平票 human_gate）。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { validateIR, validateOrg } from "../packages/core-contracts/validate.js";
import {
  applyOrgPattern,
  ORG_PATTERNS,
  computeCouncilWeights,
  tallyCouncilVotes,
  normalizeCouncilReason,
  COUNCIL_WEIGHT_FORMULA_VERSION
} from "../packages/forge-org/index.js";
import { createRuntime, createSubagentAdapter } from "../packages/forge-runtime/index.js";
import { contractHash } from "../packages/forge-authoring/contract.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const fixture = (name) => read(`fixtures/${name}.json`);
const template = (name) => read(`templates/${name}.json`);
const codes = (result) => result.errors.map((e) => e.code);

test("ORG_PATTERNS 五种；editor-review / council 构造通过 validateIR，且不改契约哈希 / manifest.version / 原 IR", () => {
  assert.deepEqual([...ORG_PATTERNS], ["flat", "phased", "pair", "editor-review", "council"]);
  const original = fixture("valid-minimal");
  const before = JSON.stringify(original);
  const hashBefore = contractHash(original);

  const ed = applyOrgPattern(original, "editor-review", { judgeNodeIds: ["draft"] });
  assert.equal(ed.ok, true, JSON.stringify(ed.errors));
  assert.deepEqual(ed.org.roles.map((r) => r.id), ["producer", "editor", "signer"]);
  assert.deepEqual(ed.org.phases.map((p) => p.name), ["draft", "edit", "signoff"]);
  assert.deepEqual(ed.org.judge, { roleId: "editor", onlyRead: true });
  assert.deepEqual(ed.org.approvalPoints, [{ phase: "signoff", approver: "signer" }]);
  assert.deepEqual(ed.org.rework, { maxTimes: 2, backTo: "draft" });
  assert.deepEqual(ed.assignments, { answer: "producer", draft: "editor", user_input: "producer" });
  assert.equal(validateIR(ed.ir).ok, true, JSON.stringify(validateIR(ed.ir).errors));
  assert.equal(contractHash(ed.ir), hashBefore);
  assert.equal(ed.ir.manifest.version, original.manifest.version);

  // 在真实模板上：默认把 human_gate 节点交给签发人 signer
  const repair = template("repair-review-merge");
  const repairHash = contractHash(repair);
  const edRepair = applyOrgPattern(repair, "editor-review", { judgeNodeIds: ["verify"] });
  assert.equal(edRepair.ok, true, JSON.stringify(edRepair.errors));
  assert.equal(edRepair.ir.nodes.find((n) => n.id === "verify").role, "editor");
  assert.equal(edRepair.ir.nodes.find((n) => n.id === "human_confirm").role, "signer");
  assert.equal(edRepair.ir.nodes.find((n) => n.id === "fix").role, "producer");
  assert.equal(validateIR(edRepair.ir).ok, true, JSON.stringify(validateIR(edRepair.ir).errors));
  assert.equal(contractHash(edRepair.ir), repairHash);

  // 显式 signOffNodeIds 覆盖默认
  const ed2 = applyOrgPattern(original, "editor-review", { judgeNodeIds: ["draft"], signOffNodeIds: ["answer"] });
  assert.equal(ed2.ok, true);
  assert.equal(ed2.assignments.answer, "signer");

  const council = applyOrgPattern(original, "council", { judgeNodeIds: ["draft"], nodeRoles: { answer: "member_2" } });
  assert.equal(council.ok, true, JSON.stringify(council.errors));
  assert.deepEqual(council.org.roles.map((r) => r.id), ["chair", "member_1", "member_2", "member_3"]);
  assert.deepEqual(council.org.phases.map((p) => p.name), ["vote"]);
  assert.deepEqual(council.org.judge, { roleId: "chair", onlyRead: true });
  assert.deepEqual(council.assignments, { answer: "member_2", draft: "chair", user_input: "member_1" });
  assert.equal(validateIR(council.ir).ok, true, JSON.stringify(validateIR(council.ir).errors));
  assert.equal(contractHash(council.ir), hashBefore);

  assert.equal(JSON.stringify(original), before, "applyOrgPattern 不修改入参");
});

test("editor-review：缺裁判 / 与签发重叠 / 未知节点 → 对应错误；validateOrg 对两种新模式要求 phases + judge + rework", () => {
  const original = fixture("valid-minimal");
  const noJudge = applyOrgPattern(original, "editor-review", {});
  assert.equal(noJudge.ok, false);
  assert.ok(codes(noJudge).includes("ORG_PATTERN_NEEDS_JUDGE"));
  const overlap = applyOrgPattern(original, "editor-review", { judgeNodeIds: ["draft"], signOffNodeIds: ["draft"] });
  assert.equal(overlap.ok, false);
  assert.ok(codes(overlap).includes("ORG_INVALID_OPTIONS"));
  const ghost = applyOrgPattern(original, "editor-review", { judgeNodeIds: ["draft"], signOffNodeIds: ["ghost"] });
  assert.equal(ghost.ok, false);
  assert.ok(codes(ghost).includes("ORG_NODE_UNKNOWN"));

  const ed = applyOrgPattern(original, "editor-review", { judgeNodeIds: ["draft"] }).ir;
  for (const [label, mutate, expectedPath] of [
    ["editor-review 缺 judge", (ir) => { delete ir.org.judge; }, "org.judge"],
    ["editor-review 缺 phases", (ir) => { ir.org.phases = []; }, "org.phases"],
    ["editor-review 缺 rework", (ir) => { delete ir.org.rework; }, "org.rework"],
    ["council 缺 phases", (ir) => { ir.org.pattern = "council"; ir.org.phases = []; }, "org.phases"]
  ]) {
    const ir = structuredClone(ed);
    mutate(ir);
    const r = validateOrg(ir);
    assert.equal(r.ok, false, label);
    assert.ok(r.errors.some((e) => e.code === "FORGE_E_ORG_INVALID" && e.path === expectedPath), `${label}: ${JSON.stringify(r.errors)}`);
  }
  const noRework = applyOrgPattern(original, "council", {});
  assert.equal(noRework.ok, true, "无裁判节点的 council 合法（chair 可只是主持角色）");
});

test("council：成员选项（memberCount / members / nodeRoles）校验与错误", () => {
  const original = fixture("valid-minimal");
  const one = applyOrgPattern(original, "council", { memberCount: 1 });
  assert.equal(one.ok, false);
  assert.ok(codes(one).includes("ORG_INVALID_OPTIONS"));

  const two = applyOrgPattern(original, "council", { members: ["甲", "乙"] });
  assert.equal(two.ok, true, JSON.stringify(two.errors));
  assert.deepEqual(two.org.roles.map((r) => r.id), ["chair", "member_1", "member_2"]);
  assert.deepEqual(two.org.roles.slice(1).map((r) => r.name), ["甲", "乙"]);

  const custom = applyOrgPattern(original, "council", { members: [{ id: "veteran", name: "老手" }, { id: "rookie", name: "新手" }], nodeRoles: { draft: "veteran", answer: "rookie" } });
  assert.equal(custom.ok, true, JSON.stringify(custom.errors));
  assert.deepEqual(custom.org.roles.map((r) => r.id), ["chair", "veteran", "rookie"]);
  assert.deepEqual(custom.assignments, { answer: "rookie", draft: "veteran", user_input: "veteran" }, "未在 nodeRoles 声明的节点默认归第一个成员");
  assert.equal(validateIR(custom.ir).ok, true, JSON.stringify(validateIR(custom.ir).errors));

  for (const [label, options, code] of [
    ["members 仅 1 个", { members: ["甲"] }, "ORG_INVALID_OPTIONS"],
    ["members 非字符串/对象", { members: [123, "乙"] }, "ORG_INVALID_OPTIONS"],
    ["成员 id 占用 chair", { members: [{ id: "chair", name: "甲" }, "乙"] }, "ORG_INVALID_OPTIONS"],
    ["nodeRoles 引用不存在角色", { nodeRoles: { answer: "ghost" } }, "ORG_ROLE_UNKNOWN"],
    ["nodeRoles 引用不存在节点", { nodeRoles: { ghost: "member_1" } }, "ORG_NODE_UNKNOWN"],
    ["nodeRoles 把生产节点派给 chair", { nodeRoles: { draft: "chair" } }, "ORG_INVALID_OPTIONS"],
    ["nodeRoles 非对象", { nodeRoles: "x" }, "ORG_INVALID_OPTIONS"]
  ]) {
    const r = applyOrgPattern(original, "council", options);
    assert.equal(r.ok, false, label);
    assert.ok(codes(r).includes(code), `${label}: ${codes(r)}`);
  }
});

test("computeCouncilWeights：收缩公式 council-v1、qhat/权重 audit、n=0 与全相同 → 冷启动等权、范围 [0.5,2]", () => {
  const cold = computeCouncilWeights([{ roleId: "a", n: 0 }, { roleId: "b", n: 0 }]);
  assert.equal(cold.ok, true);
  assert.equal(cold.coldStart, true);
  assert.deepEqual(cold.weights, { a: 1, b: 1 });
  assert.equal(cold.formulaVersion, COUNCIL_WEIGHT_FORMULA_VERSION);
  assert.equal(cold.formulaVersion, "council-v1");
  assert.deepEqual(cold.audit.map((r) => r.qhat), [0.5, 0.5]);

  const same = computeCouncilWeights([{ roleId: "a", q: 0.6, n: 10 }, { roleId: "b", q: 0.6, n: 10 }]);
  assert.equal(same.coldStart, true);
  assert.deepEqual(same.weights, { a: 1, b: 1 });

  const r = computeCouncilWeights(
    [{ roleId: "A", q: 1, n: 10 }, { roleId: "B", q: 0.5, n: 10 }, { roleId: "C", q: 0, n: 10 }],
    { sliceId: "math/text", taskClass: "math", modality: "text" }
  );
  assert.equal(r.ok, true);
  assert.equal(r.coldStart, false);
  assert.equal(r.formulaVersion, "council-v1");
  assert.equal(r.qbar, 0.5);
  assert.equal(r.sliceId, "math/text");
  assert.equal(r.taskClass, "math");
  assert.equal(r.modality, "text");
  const a = r.audit.find((x) => x.roleId === "A");
  const b = r.audit.find((x) => x.roleId === "B");
  const c = r.audit.find((x) => x.roleId === "C");
  assert.ok(Math.abs(a.qhat - 0.884615384615) < 1e-9);
  assert.ok(Math.abs(a.weight - 1.490902141642) < 1e-9);
  assert.equal(b.qhat, 0.5);
  assert.equal(b.weight, 1);
  assert.ok(Math.abs(c.qhat - 0.115384615385) < 1e-9);
  assert.equal(c.weight, 0.5, "r^0.7 低于下限 → clamp 到 0.5");
  assert.deepEqual(r.weights, { A: a.weight, B: 1, C: 0.5 });

  // n=0 的成员自身取 w=1；其余按公式
  const withEmpty = computeCouncilWeights([{ roleId: "A", q: 1, n: 10 }, { roleId: "B", q: 0.9, n: 10 }, { roleId: "C", n: 0 }]);
  assert.equal(withEmpty.coldStart, false);
  assert.equal(withEmpty.weights.C, 1);
  assert.ok(Math.abs(withEmpty.weights.A - 1.143094050962) < 1e-9);
  assert.ok(Math.abs(withEmpty.weights.B - 1.072570840074) < 1e-9);

  // 大样本：极端落后被下限钳住；大样本领先约 1.62；所有权重都在 [0.5, 2]
  const big = computeCouncilWeights([{ roleId: "A", q: 1, n: 1000 }, { roleId: "B", q: 0.5, n: 1000 }, { roleId: "C", q: 0, n: 1000 }]);
  assert.ok(Math.abs(big.weights.A - 1.62280378282) < 1e-9);
  assert.equal(big.weights.B, 1);
  assert.equal(big.weights.C, 0.5);
  for (const w of Object.values(big.weights)) assert.ok(w >= 0.5 && w <= 2.0);

  assert.equal(computeCouncilWeights([]).error.code, "COUNCIL_NO_PARTICIPANTS");
  assert.equal(computeCouncilWeights([{ roleId: "a", n: 1 }]).error.code, "COUNCIL_INVALID_PARTICIPANT");
  assert.equal(computeCouncilWeights([{ roleId: "a", q: 0.5, n: 1 }, { roleId: "a", q: 0.5, n: 2 }]).error.code, "COUNCIL_INVALID_PARTICIPANT");
  assert.equal(computeCouncilWeights([{ roleId: "a", q: 1.5, n: 1 }]).error.code, "COUNCIL_INVALID_PARTICIPANT");
  assert.equal(computeCouncilWeights([{ roleId: "a", q: 0.5, n: -1 }]).error.code, "COUNCIL_INVALID_PARTICIPANT");
});

test("open 投票：按理由聚类、每簇取成员最大权重、选项得分=簇权重和；规范化理由 + reasonCluster 覆盖", () => {
  assert.equal(normalizeCouncilReason(" 性能 更好！"), normalizeCouncilReason("性能更好"));
  assert.notEqual(normalizeCouncilReason("性能更好"), normalizeCouncilReason("更安全"));

  const weights = { m1: 2, m2: 1.5, m3: 1, m4: 1 };
  const r = tallyCouncilVotes({
    mode: "open",
    options: ["A", "B"],
    weights,
    votes: [
      { roleId: "m1", option: "A", reason: "性能更好" },
      { roleId: "m2", option: "A", reason: " 性能 更好！" },
      { roleId: "m3", option: "A", reason: "成本更低" },
      { roleId: "m4", option: "B", reason: "更安全" }
    ]
  });
  assert.equal(r.ok, true);
  assert.equal(r.formulaVersion, "council-v1");
  assert.equal(r.winner, "A");
  assert.equal(r.tie, false);
  assert.equal(r.escalatedToHumanGate, false);
  assert.equal(r.tieBreaker, null);
  const A = r.options.find((o) => o.option === "A");
  const B = r.options.find((o) => o.option === "B");
  assert.equal(A.score, 3, "同理由簇 m1(2)+m2(1.5) 只取最大值 2；另一簇 m3=1 → 3");
  assert.equal(A.clusters.length, 2);
  const perf = A.clusters.find((c) => c.reason === "性能更好");
  assert.deepEqual(perf.members, ["m1", "m2"]);
  assert.equal(perf.weight, 2);
  assert.equal(perf.votes, 2);
  assert.equal(B.score, 1);
  assert.equal(r.audit.clusters.length, 3);
  assert.deepEqual(r.audit.votes.map((v) => v.roleId), ["m1", "m2", "m3", "m4"]);

  // 不同措辞通过 reasonCluster 并为一簇（簇权重仍取最大）
  const merged = tallyCouncilVotes({
    mode: "open",
    options: ["A", "B"],
    weights: { m1: 1.2, m2: 1.8, m3: 1 },
    votes: [
      { roleId: "m1", option: "A", reason: "速度快", reasonCluster: "perf" },
      { roleId: "m2", option: "A", reason: "延迟低", reasonCluster: "perf" },
      { roleId: "m3", option: "B", reason: "稳妥" }
    ]
  });
  assert.equal(merged.ok, true);
  const mA = merged.options.find((o) => o.option === "A");
  assert.equal(mA.clusters.length, 1);
  assert.equal(mA.clusters[0].weight, 1.8);
  assert.equal(mA.score, 1.8);
  assert.equal(merged.options.find((o) => o.option === "B").score, 1);
  assert.equal(merged.winner, "A");
});

test("平票 → winner=null、tie=true、escalatedToHumanGate=true / tieBreaker human_gate（open 与 binary）", () => {
  const open = tallyCouncilVotes({
    mode: "open",
    options: ["A", "B"],
    weights: { m1: 1, m2: 1 },
    votes: [
      { roleId: "m1", option: "A", reason: "理由一" },
      { roleId: "m2", option: "B", reason: "理由二" }
    ]
  });
  assert.equal(open.ok, true);
  assert.equal(open.winner, null);
  assert.equal(open.tie, true);
  assert.equal(open.escalatedToHumanGate, true);
  assert.equal(open.tieBreaker, "human_gate");
  assert.deepEqual([...open.tiedOptions].sort(), ["A", "B"]);

  const binTie = tallyCouncilVotes({
    mode: "binary",
    votes: [{ roleId: "m1", option: "yes" }, { roleId: "m2", option: "no" }],
    weights: { m1: 1, m2: 1 }
  });
  assert.equal(binTie.ok, true);
  assert.equal(binTie.tie, true);
  assert.equal(binTie.winner, null);
  assert.equal(binTie.escalatedToHumanGate, true);
  assert.equal(binTie.options.find((o) => o.option === "yes").clusters, undefined, "binary 不做理由聚类");

  const binWin = tallyCouncilVotes({
    mode: "binary",
    votes: [{ roleId: "m1", option: "yes" }, { roleId: "m2", option: "no" }, { roleId: "m3", option: "no" }],
    weights: { m1: 2, m2: 1, m3: 0.5 }
  });
  assert.equal(binWin.ok, true);
  assert.equal(binWin.tie, false);
  assert.equal(binWin.winner, "yes");
  assert.equal(binWin.escalatedToHumanGate, false);
  assert.equal(binWin.options.find((o) => o.option === "yes").score, 2);
  assert.equal(binWin.options.find((o) => o.option === "no").score, 1.5);
});

test("tally 错误路径：无票 / 重复角色 / 未知选项 / 负权重 / 非 binary 两选项 / 非法模式", () => {
  const cases = [
    [{ mode: "open", votes: [] }, "COUNCIL_NO_VOTES"],
    [{ mode: "open", votes: [{ roleId: "m1", option: "A" }, { roleId: "m1", option: "B" }], options: ["A", "B"] }, "COUNCIL_DUPLICATE_VOTE"],
    [{ mode: "open", votes: [{ roleId: "m1", option: "C" }], options: ["A", "B"] }, "COUNCIL_INVALID_VOTE"],
    [{ mode: "open", votes: [{ roleId: "m1", option: "A" }], weights: { m1: -1 } }, "COUNCIL_INVALID_WEIGHT"],
    [{ mode: "binary", votes: [{ roleId: "m1", option: "A" }], options: ["A", "B", "C"] }, "COUNCIL_BINARY_REQUIRES_TWO_OPTIONS"],
    [{ mode: "ranked", votes: [{ roleId: "m1", option: "A" }] }, "COUNCIL_INVALID_MODE"],
    [{ mode: "open", votes: [{ option: "A" }] }, "COUNCIL_INVALID_VOTE"],
    [{ mode: "open", votes: [{ roleId: "m1", option: "A", reason: 5 }] }, "COUNCIL_INVALID_VOTE"]
  ];
  for (const [input, code] of cases) {
    const r = tallyCouncilVotes(input);
    assert.equal(r.ok, false, code);
    assert.equal(r.error.code, code, JSON.stringify(r));
  }
});

test("council 运行时：state.org 初始化为 council、ctx.role 跟随 nodeRoles 分配（draft → member_2）", async () => {
  const applied = applyOrgPattern(fixture("valid-minimal"), "council", { nodeRoles: { draft: "member_2", answer: "member_1", user_input: "member_1" } });
  assert.equal(applied.ok, true, JSON.stringify(applied.errors));
  let capturedRole = null;
  const adapter = createSubagentAdapter({
    run: async (node, input, ctx) => {
      capturedRole = ctx.role;
      return { text: "ok" };
    }
  });
  const rt = createRuntime();
  const id = rt.start(applied.ir, { adapters: [adapter], input: { topic: "x" }, autoRun: false });
  let guard = 0;
  while (rt.state(id).status === "running" && guard < 20) {
    await rt.step(id);
    guard += 1;
  }
  const s = rt.state(id);
  assert.equal(s.status, "completed", JSON.stringify(s.error));
  assert.equal(capturedRole, "member_2");
  assert.equal(s.org.pattern, "council");
  assert.equal(s.org.currentPhase, "vote");
  assert.equal(s.nodes.answer.output.text, "ok");
});
