// core-contracts 单元测试：validateIR 对每个错误码的覆盖 + 纯函数性质。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { validateIR, IR_SCHEMA, NODE_KINDS, BUILTIN_EXECUTORS } from "../packages/core-contracts/validate.js";
import { ERROR_CODES } from "../packages/core-contracts/errors.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.join(here, "..", "fixtures");
const fixture = (name) => JSON.parse(readFileSync(path.join(fixturesDir, `${name}.json`), "utf8"));
const valid = () => fixture("valid-minimal");
const codesOf = (list) => list.map((d) => d.code);
const sorted = (list) => [...list].sort();

// 记录本次测试运行实际产出过的错误码，最后一个用例断言“除预留码外每个码都被产出过”。
const producedCodes = new Set();
function check(ir, options) {
  const res = validateIR(ir, options);
  for (const d of [...res.errors, ...res.warnings]) producedCodes.add(d.code);
  return res;
}

function deepFreeze(obj) {
  if (obj && typeof obj === "object") {
    Object.freeze(obj);
    for (const v of Object.values(obj)) deepFreeze(v);
  }
  return obj;
}

// ---------------------------------------------------------------------------
// 1. 合法用例
// ---------------------------------------------------------------------------

test("valid-minimal：通过，0 错误 0 警告", () => {
  const r = check(valid());
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
});

test("valid-loop：带控制器 / 终止条件 / 回边 / 独立预算的环通过", () => {
  const r = check(fixture("valid-loop"));
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
});

test("valid-with-bindings：非内置执行器声明了必填端口绑定后通过", () => {
  const r = check(fixture("valid-with-bindings"));
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
});

test("join-default：通过，但带且只带一条 FORGE_W_JOIN_DEFAULTED 警告", () => {
  const r = check(fixture("join-default"));
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(codesOf(r.warnings), ["FORGE_W_JOIN_DEFAULTED"]);
  assert.match(r.warnings[0].message, /默认按 all/);
  assert.equal(r.warnings[0].nodeId, "merge");
});

// ---------------------------------------------------------------------------
// 2. 非法 fixture：每个都产出预期错误码（且不多报）
// ---------------------------------------------------------------------------

const INVALID_FIXTURES = [
  ["bare-edge", ["FORGE_E_BARE_EDGE", "FORGE_E_BARE_EDGE"]],
  ["loop-no-controller", ["FORGE_E_UNGUARDED_CYCLE", "FORGE_E_UNGUARDED_CYCLE"]],
  ["two-userinput", ["FORGE_E_USERINPUT_MULTIPLE"]],
  ["missing-bindings", ["FORGE_E_BINDING_MISSING"]],
  ["deadlock", ["FORGE_E_DEADLOCK"]],
  ["orphan-node", ["FORGE_E_ORPHAN"]],
  ["depth-4", ["FORGE_E_DEPTH_EXCEEDED"]],
  ["schema-missing", ["FORGE_E_SCHEMA_MISSING"]],
  ["name-collision", ["FORGE_E_NAME_COLLISION"]],
  ["budget-missing", ["FORGE_E_BUDGET_MISSING"]],
  ["var-undeclared", ["FORGE_E_VAR_UNDECLARED"]],
  ["loop-no-termination", ["FORGE_E_UNGUARDED_CYCLE"]],
  ["ai-loop-no-max", ["FORGE_E_UNGUARDED_CYCLE"]]
];

for (const [name, expected] of INVALID_FIXTURES) {
  test(`fixture ${name}：拒绝，错误码恰为 ${expected.join(" + ")}`, () => {
    const r = check(fixture(name));
    assert.equal(r.ok, false);
    assert.deepEqual(sorted(codesOf(r.errors)), sorted(expected));
    assert.equal(r.warnings.length, 0);
    for (const e of r.errors) assert.equal(e.level, "error");
  });
}

test("所有 fixture 的诊断都带 code + message + path，且错误码已登记", () => {
  const files = readdirSync(fixturesDir).filter((f) => f.endsWith(".json"));
  assert.ok(files.length >= 17);
  for (const file of files) {
    const r = check(JSON.parse(readFileSync(path.join(fixturesDir, file), "utf8")));
    assert.equal(r.ok, r.errors.length === 0, `${file}: ok 必须等于 errors 为空`);
    for (const d of [...r.errors, ...r.warnings]) {
      assert.ok(Object.hasOwn(ERROR_CODES, d.code), `${file}: 未登记的错误码 ${d.code}`);
      assert.equal(d.level, ERROR_CODES[d.code].level);
      assert.equal(typeof d.message, "string");
      assert.ok(d.message.length > 0, `${file}: message 不能为空`);
      assert.equal(typeof d.path, "string");
      assert.notEqual(d.path, undefined);
    }
  }
});

// ---------------------------------------------------------------------------
// 3. 纯函数性质
// ---------------------------------------------------------------------------

test("validateIR 不修改入参（深度冻结的 IR 也能校验）且多次调用结果一致", () => {
  for (const name of ["valid-minimal", "valid-loop", "deadlock", "loop-no-termination", "join-default"]) {
    const ir = deepFreeze(fixture(name));
    const before = JSON.stringify(ir);
    const a = check(ir);
    const b = check(ir);
    assert.equal(JSON.stringify(ir), before);
    assert.deepEqual(a, b);
    assert.notEqual(a, b, "每次调用应返回新的结果对象");
  }
});

test("validateIR 对非对象入参不抛异常，返回 FORGE_E_STRUCTURE", () => {
  for (const bad of [null, [], "text", 42, true]) {
    const r = check(bad);
    assert.equal(r.ok, false);
    assert.ok(r.errors.length > 0);
    assert.ok(r.errors.every((e) => e.code === "FORGE_E_STRUCTURE"));
  }
});

// ---------------------------------------------------------------------------
// 4. 结构（FORGE_E_STRUCTURE）
// ---------------------------------------------------------------------------

test("formatVersion 不是 1 → FORGE_E_STRUCTURE（path=formatVersion）", () => {
  const ir = valid();
  ir.formatVersion = 2;
  const r = check(ir);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.code === "FORGE_E_STRUCTURE" && e.path === "formatVersion"));
});

test("未知节点 kind → FORGE_E_STRUCTURE（只认 12 种 kind）", () => {
  assert.equal(NODE_KINDS.length, 12);
  const ir = valid();
  ir.nodes[1].kind = "magic";
  const r = check(ir);
  assert.ok(r.errors.some((e) => e.code === "FORGE_E_STRUCTURE" && e.path === "nodes[1].kind"));
});

test("缺少必填字段（节点 id）→ FORGE_E_STRUCTURE", () => {
  const ir = valid();
  delete ir.nodes[2].id;
  const r = check(ir);
  assert.ok(r.errors.some((e) => e.code === "FORGE_E_STRUCTURE" && e.path === "nodes[2].id"));
});

test("atom 节点缺少 impl → FORGE_E_STRUCTURE", () => {
  const ir = valid();
  delete ir.nodes[1].impl;
  const r = check(ir);
  assert.ok(r.errors.some((e) => e.code === "FORGE_E_STRUCTURE" && e.path === "nodes[1].impl"));
});

test("IR Schema 自身声明 Draft 2020-12 且定义了节点/边/循环/绑定等核心 $defs", () => {
  assert.equal(IR_SCHEMA.$schema, "https://json-schema.org/draft/2020-12/schema");
  for (const key of ["node", "edge", "loop", "join", "binding", "contract", "manifest", "definition"]) {
    assert.ok(Object.hasOwn(IR_SCHEMA.$defs, key), `缺少 $defs.${key}`);
  }
});

// ---------------------------------------------------------------------------
// 5. FORGE_E_VAR_UNDECLARED
// ---------------------------------------------------------------------------

test("边引用了源节点输出 schema 里没有声明的端口 → FORGE_E_VAR_UNDECLARED", () => {
  const ir = valid();
  ir.edges[0].from.port = "nope";
  const r = check(ir);
  assert.deepEqual(codesOf(r.errors), ["FORGE_E_VAR_UNDECLARED"]);
  assert.equal(r.errors[0].path, "edges[0].from.port");
  assert.equal(r.errors[0].edgeId, "e-input-draft");
  assert.equal(r.errors[0].nodeId, "user_input");
});

test("边连到目标节点输入 schema 里没有声明的端口 → FORGE_E_VAR_UNDECLARED", () => {
  const ir = valid();
  ir.edges[0].to.port = "unknown";
  const r = check(ir);
  assert.ok(codesOf(r.errors).includes("FORGE_E_VAR_UNDECLARED"));
  assert.equal(r.errors.find((e) => e.code === "FORGE_E_VAR_UNDECLARED").path, "edges[0].to.port");
});

test("块节点未显式 export：从块引出的边被拒（FORGE_E_VAR_UNDECLARED）", () => {
  const ir = fixture("var-undeclared");
  ir.nodes[1].inject = ["question"]; // 修好 inject，只留 export 问题
  ir.nodes[1].export = [];
  const r = check(ir);
  assert.deepEqual(codesOf(r.errors), ["FORGE_E_VAR_UNDECLARED"]);
  assert.equal(r.errors[0].path, "edges[1].from.port");
  assert.match(r.errors[0].message, /export/);
});

test("block 节点声明 inject + export 后同一模板通过（根 coarse → block → atom 恰好 3 层）", () => {
  const ir = fixture("var-undeclared");
  ir.nodes[1].inject = ["question"];
  ir.nodes[1].export = ["text"];
  const r = check(ir);
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, []);
});

test("块节点没有 inject / export 数组 → FORGE_E_STRUCTURE（必须显式声明）", () => {
  const ir = fixture("var-undeclared");
  ir.nodes[1].inject = ["question"];
  delete ir.nodes[1].export;
  const r = check(ir);
  assert.ok(r.errors.some((e) => e.code === "FORGE_E_STRUCTURE" && e.path === "nodes[1].export"));
});

// ---------------------------------------------------------------------------
// 6. FORGE_E_UNGUARDED_CYCLE 各分支
// ---------------------------------------------------------------------------

test("环里有两个循环控制器 → FORGE_E_UNGUARDED_CYCLE", () => {
  const ir = fixture("valid-loop");
  ir.nodes[2].kind = "loop"; // worker 也变成 loop 控制器
  const r = check(ir);
  assert.equal(r.ok, false);
  assert.ok(codesOf(r.errors).includes("FORGE_E_UNGUARDED_CYCLE"));
  assert.ok(r.errors.some((e) => /个循环控制器/.test(e.message)));
});

test("环缺少 back-edge 回边 → FORGE_E_UNGUARDED_CYCLE", () => {
  const ir = fixture("valid-loop");
  ir.edges.find((e) => e.kind === "back-edge").kind = "data";
  const r = check(ir);
  assert.deepEqual(codesOf(r.errors), ["FORGE_E_UNGUARDED_CYCLE"]);
  assert.match(r.errors[0].message, /缺少 back-edge/);
});

test("环有控制器节点但 loops[] 没有声明 → FORGE_E_UNGUARDED_CYCLE", () => {
  const ir = fixture("valid-loop");
  ir.loops = [];
  const r = check(ir);
  assert.ok(r.errors.length >= 1);
  assert.ok(r.errors.every((e) => e.code === "FORGE_E_UNGUARDED_CYCLE"));
  assert.ok(r.errors.some((e) => /loops\[\] 中没有它的声明/.test(e.message)));
});

test("termination 是空字符串或空对象 → FORGE_E_UNGUARDED_CYCLE（必须有终止条件）", () => {
  for (const bad of ["", "   ", {}]) {
    const ir = fixture("valid-loop");
    ir.loops[0].termination = bad;
    const r = check(ir);
    assert.deepEqual(codesOf(r.errors), ["FORGE_E_UNGUARDED_CYCLE"]);
    assert.equal(r.errors[0].path, "loops[0].termination");
  }
});

test("AI 生成的循环：补上显式 maxIterations 后通过", () => {
  const ir = fixture("ai-loop-no-max");
  ir.loops[0].maxIterations = 10;
  const r = check(ir);
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, []);
});

test("循环缺少独立预算（tokens + wallMs）→ FORGE_E_BUDGET_MISSING", () => {
  const ir = fixture("valid-loop");
  delete ir.loops[0].budget;
  const r = check(ir);
  assert.deepEqual(codesOf(r.errors), ["FORGE_E_BUDGET_MISSING"]);
  assert.equal(r.errors[0].path, "loops[0].budget");
  assert.equal(r.errors[0].loopId, "loop.revise");
});

test("循环预算字段不全 → 只报 FORGE_E_BUDGET_MISSING，不重复报结构错误", () => {
  const ir = fixture("valid-loop");
  ir.loops[0].budget = { tokens: 1 };
  const r = check(ir);
  assert.deepEqual(codesOf(r.errors), ["FORGE_E_BUDGET_MISSING"]);
});

test("loops[] 的 controller 指向不存在的节点 → FORGE_E_DANGLING_EDGE", () => {
  const ir = fixture("valid-loop");
  ir.loops[0].controller = "ghost";
  const r = check(ir);
  assert.ok(r.errors.some((e) => e.code === "FORGE_E_DANGLING_EDGE" && e.path === "loops[0].controller"));
});

test("back-edge 指向非控制器节点 → FORGE_E_UNGUARDED_CYCLE", () => {
  const ir = fixture("loop-no-controller");
  // 给环加一个控制器节点，但回边仍指向 worker（不是控制器）
  ir.nodes.splice(1, 0, {
    id: "ctrl",
    label: "孤立的循环声明",
    kind: "loop",
    schema: {
      input: { type: "object", properties: { seed: { type: "string" } }, required: ["seed"] },
      output: { type: "object", properties: { result: { type: "string" } }, required: ["result"] }
    }
  });
  ir.edges[0] = { id: "e-start-ctrl", from: { node: "start", port: "seed" }, to: { node: "ctrl", port: "seed" }, kind: "data", data: { type: "string" } };
  ir.edges.splice(1, 0, { id: "e-ctrl-worker", from: { node: "ctrl", port: "result" }, to: { node: "worker", port: "seed" }, kind: "data", data: { type: "string" } });
  const r = check(ir);
  assert.ok(r.errors.some((e) => e.code === "FORGE_E_UNGUARDED_CYCLE" && /back-edge 必须指向循环控制器/.test(e.message)));
});

// ---------------------------------------------------------------------------
// 7. FORGE_E_ORPHAN
// ---------------------------------------------------------------------------

test("非输出节点没有出边 → FORGE_E_ORPHAN；输出节点（isOutput 或 impl=output）豁免", () => {
  const ir = valid();
  ir.edges = ir.edges.filter((e) => e.id !== "e-input-draft"); // user_input 变成无出边的终端
  const r = check(ir);
  assert.deepEqual(codesOf(r.errors), ["FORGE_E_ORPHAN"]);
  assert.equal(r.errors[0].nodeId, "user_input");
});

test("输出节点只有 impl=output 而没有 isOutput 标志也豁免", () => {
  const ir = valid();
  delete ir.nodes[2].isOutput;
  const r = check(ir);
  assert.equal(r.ok, true);
});

// ---------------------------------------------------------------------------
// 8. FORGE_E_NAME_COLLISION
// ---------------------------------------------------------------------------

test("重复的节点 id → FORGE_E_NAME_COLLISION", () => {
  const ir = valid();
  ir.nodes[2].id = "draft";
  const r = check(ir);
  assert.ok(r.errors.some((e) => e.code === "FORGE_E_NAME_COLLISION" && /重复/.test(e.message)));
});

test("label 是机器名形态（非白名单）→ FORGE_E_NAME_COLLISION", () => {
  const ir = valid();
  ir.nodes[1].label = "draft_node";
  const r = check(ir);
  assert.deepEqual(codesOf(r.errors), ["FORGE_E_NAME_COLLISION"]);
  assert.equal(r.errors[0].path, "nodes[1].label");
});

test("label 是白名单通用术语（Agent）允许保持英文", () => {
  const ir = valid();
  ir.nodes[1].label = "Agent";
  const r = check(ir);
  assert.equal(r.ok, true);
});

test("节点 id 不是 ASCII 机器名 → FORGE_E_NAME_COLLISION", () => {
  const ir = valid();
  ir.nodes[2].id = "输出";
  ir.edges[1].to.node = "输出";
  const r = check(ir);
  assert.deepEqual(codesOf(r.errors), ["FORGE_E_NAME_COLLISION"]);
});

test("契约输出变量名与输入变量名冲突 → FORGE_E_NAME_COLLISION", () => {
  const ir = valid();
  ir.contract.outputs[0].name = "topic";
  const r = check(ir);
  assert.ok(r.errors.some((e) => e.code === "FORGE_E_NAME_COLLISION" && /重复/.test(e.message)));
});

test("缺少 label → 只产生 FORGE_W_LABEL_DEFAULTED 警告，不拒绝", () => {
  const ir = valid();
  delete ir.nodes[1].label;
  const r = check(ir);
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(codesOf(r.warnings), ["FORGE_W_LABEL_DEFAULTED"]);
  assert.equal(r.warnings[0].nodeId, "draft");
});

// ---------------------------------------------------------------------------
// 9. FORGE_E_BINDING_MISSING
// ---------------------------------------------------------------------------

test("非内置执行器缺少必填端口绑定 → FORGE_E_BINDING_MISSING", () => {
  const ir = fixture("valid-with-bindings");
  ir.bindings[0].inputPort = "something_else";
  const r = check(ir);
  assert.deepEqual(codesOf(r.errors), ["FORGE_E_BINDING_MISSING"]);
  assert.match(r.errors[0].message, /topic/);
});

test("内置执行器（subagent / tool / human_gate / http，大小写不敏感）无需绑定", () => {
  for (const impl of ["subagent", "tool", "human_gate", "http", "HTTP", "Subagent"]) {
    const ir = valid();
    ir.nodes[1].impl = impl;
    const r = check(ir);
    assert.equal(r.ok, true, `${impl} 应被视为内置执行器`);
  }
  for (const name of ["subagent", "tool", "human_gate", "http"]) assert.ok(BUILTIN_EXECUTORS.has(name));
  const ir = valid();
  ir.nodes[1].impl = "my_custom_http";
  assert.deepEqual(codesOf(check(ir).errors), ["FORGE_E_BINDING_MISSING"]);
});

// ---------------------------------------------------------------------------
// 10. join 策略 + 静态死锁
// ---------------------------------------------------------------------------

test("死锁图改用 any / nth(1) / quorum(1) 后不再死锁", () => {
  for (const strategy of ["any", "nth", "nth(1)", "quorum(1)"]) {
    const ir = fixture("deadlock");
    ir.nodes[4].join.strategy = strategy;
    const r = check(ir);
    assert.equal(r.ok, true, `${strategy} 应该消除死锁`);
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.warnings, []);
  }
});

test("quorum(2) / nth(2) 要求 2 路，但互斥分支最多到 1 路 → FORGE_E_DEADLOCK", () => {
  for (const strategy of ["quorum(2)", "nth(2)"]) {
    const ir = fixture("deadlock");
    ir.nodes[4].join.strategy = strategy;
    const r = check(ir);
    assert.deepEqual(codesOf(r.errors), ["FORGE_E_DEADLOCK"], `${strategy} 应死锁`);
  }
});

test("quorum(n) 的 n 大于入边总数 → FORGE_E_DEADLOCK（等不到足够信号）", () => {
  const ir = fixture("deadlock");
  ir.nodes[4].join.strategy = "quorum(3)";
  const r = check(ir);
  assert.deepEqual(codesOf(r.errors), ["FORGE_E_DEADLOCK"]);
  assert.match(r.errors[0].message, /只有 2 条入边/);
});

test("非法 join 策略 → FORGE_E_JOIN_STRATEGY_INVALID", () => {
  for (const bad of ["quorum(0)", "all!", "quorum", "nth(0)", "first", "ANY"]) {
    const ir = fixture("deadlock");
    ir.nodes[4].join.strategy = bad;
    const r = check(ir);
    assert.deepEqual(codesOf(r.errors), ["FORGE_E_JOIN_STRATEGY_INVALID"], `策略 ${bad} 应判无效`);
    assert.equal(r.warnings.length, 0);
  }
});

test("join 策略可以写在 joins[] 条目上（按 node 或 id 关联）", () => {
  const ir = fixture("deadlock");
  delete ir.nodes[4].join;
  ir.joins = [{ id: "join-main", node: "merge", strategy: "any" }];
  const r = check(ir);
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
});

test("joins[] 条目不写 strategy → 仍然默认 all 并报 FORGE_W_JOIN_DEFAULTED + 死锁", () => {
  const ir = fixture("deadlock");
  delete ir.nodes[4].join;
  ir.joins = [{ id: "join-main", node: "merge" }];
  const r = check(ir);
  assert.deepEqual(codesOf(r.errors), ["FORGE_E_DEADLOCK"]);
  assert.deepEqual(codesOf(r.warnings), ["FORGE_W_JOIN_DEFAULTED"]);
});

test("并行汇合图显式声明 quorum(2) 后通过且无警告", () => {
  const ir = fixture("join-default");
  ir.nodes[3].join = { strategy: "quorum(2)" };
  const r = check(ir);
  assert.equal(r.ok, true);
  assert.deepEqual(r.warnings, []);
});

test("普通非 join 节点同时要求两条互斥分支入边 → 同样 FORGE_E_DEADLOCK", () => {
  const ir = fixture("deadlock");
  ir.nodes[4].kind = "atom";
  ir.nodes[4].impl = "subagent";
  delete ir.nodes[4].join;
  const r = check(ir);
  assert.deepEqual(codesOf(r.errors), ["FORGE_E_DEADLOCK"]);
  assert.equal(r.errors[0].nodeId, "merge");
});

// ---------------------------------------------------------------------------
// 11. 深度 / 定义引用
// ---------------------------------------------------------------------------

test("definitions 自引用（直接递归）→ FORGE_E_RECURSIVE_REF", () => {
  const ir = fixture("depth-4");
  ir.definitions["block.outer"].nodes[0].ref = "block.outer";
  const r = check(ir);
  assert.ok(codesOf(r.errors).includes("FORGE_E_RECURSIVE_REF"));
});

test("block 节点引用了 coarse 层定义 → FORGE_E_LAYER_MISMATCH", () => {
  const ir = fixture("var-undeclared");
  ir.nodes[1].inject = ["question"];
  ir.nodes[1].export = ["text"];
  ir.definitions["block.wrap"].layer = "coarse";
  const r = check(ir);
  assert.deepEqual(codesOf(r.errors), ["FORGE_E_LAYER_MISMATCH"]);
});

test("block 节点引用不存在的定义 → FORGE_E_DANGLING_EDGE", () => {
  const ir = fixture("var-undeclared");
  ir.nodes[1].inject = ["question"];
  ir.nodes[1].export = ["text"];
  ir.nodes[1].ref = "block.nope";
  const r = check(ir);
  assert.deepEqual(codesOf(r.errors), ["FORGE_E_DANGLING_EDGE"]);
  assert.equal(r.errors[0].path, "nodes[1].ref");
});

// ---------------------------------------------------------------------------
// 12. --strict 模板契约门禁警告
// ---------------------------------------------------------------------------

test("--strict：contractTests 不足 3 条 → FORGE_W_TEMPLATE_CONTRACT_TESTS_MISSING（仍 ok）", () => {
  const r = check(valid(), { strict: true });
  assert.equal(r.ok, true);
  assert.deepEqual(codesOf(r.warnings), ["FORGE_W_TEMPLATE_CONTRACT_TESTS_MISSING"]);
  // 非 strict 模式不产生这些警告
  assert.deepEqual(check(valid()).warnings, []);
});

test("--strict：weaknesses / forbid 为空 + contractTests 不足 → 三条模板门禁警告", () => {
  const ir = valid();
  ir.contract.weaknesses = [];
  ir.contract.forbid = ["   "];
  const r = check(ir, { strict: true });
  assert.equal(r.ok, true);
  assert.deepEqual(sorted(codesOf(r.warnings)), [
    "FORGE_W_TEMPLATE_CONTRACT_TESTS_MISSING",
    "FORGE_W_TEMPLATE_FORBID_MISSING",
    "FORGE_W_TEMPLATE_WEAKNESSES_MISSING"
  ]);
  assert.equal(check(ir).warnings.length, 0);
});

test("--strict：补齐 weaknesses / forbid / 3 条 contractTests 后无警告", () => {
  const ir = valid();
  ir.meta.contractTests = ["空主题应被拒绝", { name: "长主题", expect: "截断" }, "正常主题返回非空文本"];
  const r = check(ir, { strict: true });
  assert.equal(r.ok, true);
  assert.deepEqual(r.warnings, []);
});

// ---------------------------------------------------------------------------
// 13. 错误码表自检 + 覆盖率
// ---------------------------------------------------------------------------

test("错误码表：每个码都有 level 与中文 summary；错误码以 FORGE_E_ 开头，警告码以 FORGE_W_ 开头", () => {
  for (const [code, meta] of Object.entries(ERROR_CODES)) {
    assert.ok(["error", "warning"].includes(meta.level));
    assert.equal(typeof meta.summary, "string");
    assert.ok(meta.summary.length > 0);
    if (meta.level === "error") assert.ok(code.startsWith("FORGE_E_"), code);
    else assert.ok(code.startsWith("FORGE_W_"), code);
  }
  assert.equal(ERROR_CODES.FORGE_E_SELF_CERT_FAILED.reserved, true);
});

test("测试覆盖：validateIR 负责的码（除预留码外）都被至少一个用例实际产出过", () => {
  const reserved = Object.entries(ERROR_CODES).filter(([, m]) => m.reserved).map(([c]) => c);
  assert.deepEqual(reserved, ["FORGE_E_SELF_CERT_FAILED"]);
  // P1 起码表还登记了其他入口产出的码（producedBy：compile / validateTemplate / …）；本文件只对 validateIR 的码负责，
  // 其余码由对应的 P1 测试文件负责（见 test/p1-*.test.js 的覆盖用例）。
  const ownedByValidateIR = Object.entries(ERROR_CODES)
    .filter(([, m]) => (m.producedBy ?? "validateIR") === "validateIR")
    .map(([c]) => c);
  const missing = ownedByValidateIR.filter((c) => !reserved.includes(c) && !producedCodes.has(c));
  assert.deepEqual(missing, [], `以下错误码没有任何用例产出：${missing.join(", ")}`);
  assert.equal(producedCodes.has("FORGE_E_SELF_CERT_FAILED"), false);
  // 每个非预留码必须能说清由谁产出；producedBy 不为空时必须是已知入口。
  const knownProducers = new Set(["validateIR", "verifyContractHash", "validateDialectDescriptor", "validateTemplate", "compile", "validateOrg"]);
  for (const [code, meta] of Object.entries(ERROR_CODES)) {
    if (meta.producedBy !== undefined) assert.ok(knownProducers.has(meta.producedBy), `${code} 的 producedBy ${meta.producedBy} 未登记`);
  }
});
