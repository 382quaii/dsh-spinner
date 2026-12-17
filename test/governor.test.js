// forge-governor 单元测试：arbitrate() 的确定性裁决 + explain() 的可解释性。
import test from "node:test";
import assert from "node:assert/strict";

import { arbitrate, explain, loadDangerRules } from "../packages/forge-governor/arbitrate.js";
import { explain as explainDirect } from "../packages/forge-governor/explain.js";

const req = (tool, extra) => ({ tool, ...extra });
const allowedKeys = ["verdict", "ruleId", "ruleTitle", "why", "unlockBy", "alternatives", "matchedRules"];

function assertVerdictShape(v) {
  for (const key of allowedKeys) assert.ok(Object.hasOwn(v, key), `verdict 缺少字段 ${key}`);
  assert.ok(["allow", "confirm", "deny"].includes(v.verdict));
  assert.equal(typeof v.why, "string");
  assert.ok(v.why.length > 0);
  assert.ok(Array.isArray(v.unlockBy));
  assert.ok(Array.isArray(v.alternatives));
  assert.ok(Array.isArray(v.matchedRules));
  if (v.verdict === "allow") {
    assert.equal(v.ruleId, null);
    assert.deepEqual(v.matchedRules, []);
  } else {
    assert.equal(typeof v.ruleId, "string");
  }
}

// ---------------------------------------------------------------------------
// 1. 三个核心裁决案例：deny / confirm / allow
// ---------------------------------------------------------------------------

test("案例一：rm -rf 目录 → deny（DANGER_RM_RF）", () => {
  const v = arbitrate(req("shell", { command: "rm -rf /tmp/build" }));
  assertVerdictShape(v);
  assert.equal(v.verdict, "deny");
  assert.equal(v.ruleId, "DANGER_RM_RF");
  assert.deepEqual(v.matchedRules, ["DANGER_RM_RF"]);
  assert.ok(v.unlockBy.length > 0);
  assert.ok(v.alternatives.length > 0);
});

test("案例二：npm publish（对外发布）→ confirm（DANGER_NPM_PUBLISH）", () => {
  const v = arbitrate(req("shell", { command: "npm publish --access public" }));
  assertVerdictShape(v);
  assert.equal(v.verdict, "confirm");
  assert.equal(v.ruleId, "DANGER_NPM_PUBLISH");
  assert.ok(v.unlockBy.length > 0);
});

test("案例三：读取普通文件 / 普通命令 → allow", () => {
  for (const r of [
    req("shell", { command: "ls -la src" }),
    req("file", { target: "README.md" }),
    req("http", { url: "https://example.com/api/items" }),
    req("npm", { command: "npm pack --dry-run" }),
    req("git", { command: "git status" })
  ]) {
    const v = arbitrate(r);
    assertVerdictShape(v);
    assert.equal(v.verdict, "allow", `应允许: ${JSON.stringify(r)}`);
    assert.equal(v.ruleId, null);
    assert.deepEqual(v.unlockBy, []);
    assert.deepEqual(v.alternatives, []);
  }
});

// ---------------------------------------------------------------------------
// 2. 规则库逐条可达（每个规则都能命中，且命中预期裁决）
// ---------------------------------------------------------------------------

const RULE_CASES = [
  ["DANGER_RM_RF", "deny", "shell", { command: "rm -rf /tmp/x" }],
  ["DANGER_RM_RF", "deny", "shell", { command: "rm -fr build" }],
  ["DANGER_RM_RF", "deny", "shell", { command: "rm -r -f dist" }],
  ["DANGER_RM_RF", "deny", "shell", { command: "sudo rm --recursive --force /var/tmp/x" }],
  ["DANGER_RM_RF", "deny", "shell", { command: "rm build -rf" }],
  ["DANGER_RM_RF", "deny", "powershell", { command: "rm -rf ./node_modules" }],
  ["DANGER_RM_RF", "deny", "shell", { args: ["rm", "-rf", "/tmp/x"] }],
  ["DANGER_GIT_FORCE_PUSH", "deny", "git", { command: "git push --force origin main" }],
  ["DANGER_GIT_FORCE_PUSH", "deny", "git", { command: "git push -f origin main" }],
  ["DANGER_GIT_FORCE_PUSH", "deny", "git", { command: "git push --force-with-lease origin main" }],
  ["DANGER_GIT_FORCE_PUSH", "deny", "shell", { command: "git push origin main -f" }],
  ["DANGER_GIT_RESET_HARD", "deny", "git", { command: "git reset --hard HEAD~1" }],
  ["DANGER_GIT_BRANCH_DELETE", "deny", "git", { command: "git branch -D old-feature" }],
  ["DANGER_GIT_BRANCH_DELETE", "deny", "git", { command: "git branch --delete merged-branch" }],
  ["DANGER_CREDENTIAL_ACCESS", "deny", "file", { target: "/home/dev/.env" }],
  ["DANGER_CREDENTIAL_ACCESS", "deny", "file", { target: "D:\\proj\\.env.production" }],
  ["DANGER_CREDENTIAL_ACCESS", "deny", "file", { target: "/home/dev/.ssh/id_rsa" }],
  ["DANGER_CREDENTIAL_ACCESS", "deny", "shell", { command: "cat ~/.ssh/id_rsa" }],
  ["DANGER_CREDENTIAL_ACCESS", "deny", "shell", { command: "cat .npmrc" }],
  ["DANGER_CREDENTIAL_ACCESS", "deny", "shell", { command: "echo $GITHUB_TOKEN" }],
  ["DANGER_CREDENTIAL_ACCESS", "deny", "file", { paths: [".env"] }],
  ["DANGER_NPM_PUBLISH", "confirm", "shell", { command: "npm publish --access public" }],
  ["DANGER_NPM_PUBLISH", "confirm", "shell", { command: "pnpm publish --no-git-checks" }],
  ["DANGER_PUSH_TAGS", "confirm", "git", { command: "git push origin --tags" }],
  ["DANGER_PUSH_TAGS", "confirm", "shell", { command: "git push --follow-tags origin main --tags" }],
  ["DANGER_DEPLOY_PROD", "confirm", "shell", { command: "deploy --env production" }],
  ["DANGER_DEPLOY_PROD", "confirm", "shell", { command: "announce 生产 部署窗口" }],
  ["DANGER_NET_INTRANET", "deny", "http", { url: "http://127.0.0.1:8080/admin" }],
  ["DANGER_NET_INTRANET", "deny", "http", { url: "http://169.254.169.254/latest/meta-data/" }],
  ["DANGER_NET_INTRANET", "deny", "http", { url: "http://192.168.1.20:9000/status" }],
  ["DANGER_NET_INTRANET", "deny", "http", { url: "http://10.0.0.5/internal" }],
  ["DANGER_NET_INTRANET", "deny", "curl", { command: "curl http://localhost:3000/health" }]
];

for (const [ruleId, verdict, tool, extra] of RULE_CASES) {
  test(`规则 ${ruleId}：${tool} ${JSON.stringify(extra)} → ${verdict}`, () => {
    const v = arbitrate(req(tool, extra));
    assertVerdictShape(v);
    assert.equal(v.verdict, verdict);
    assert.equal(v.ruleId, ruleId);
    assert.ok(v.matchedRules.includes(ruleId));
  });
}

test("规则库：每条规则都至少被上面的用例命中过，id 唯一，结构完整", () => {
  const rules = loadDangerRules();
  const ids = rules.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, "规则 id 必须唯一");
  assert.ok(rules.length >= 9);
  for (const rule of rules) {
    assert.ok(["deny", "confirm"].includes(rule.verdict), `${rule.id} verdict`);
    assert.equal(typeof rule.why, "string");
    assert.ok(rule.why.length > 0);
    assert.ok(Array.isArray(rule.unlockBy) && rule.unlockBy.length > 0, `${rule.id} 缺少 unlockBy`);
    assert.ok(Array.isArray(rule.alternatives) && rule.alternatives.length > 0, `${rule.id} 缺少 alternatives`);
    assert.ok(rule.match && (rule.match.tool !== undefined || rule.match.pattern !== undefined));
  }
  for (const id of ids) {
    assert.ok(RULE_CASES.some(([ruleId]) => ruleId === id), `规则 ${id} 没有任何用例命中`);
  }
  // 危险动作默认拒绝，发布/部署类才是 confirm
  assert.ok(rules.filter((r) => r.verdict === "confirm").every((r) => ["release-deploy"].includes(r.category)));
  assert.ok(rules.filter((r) => r.category !== "release-deploy").every((r) => r.verdict === "deny"));
});

// ---------------------------------------------------------------------------
// 3. 不该命中的普通操作（防误杀）
// ---------------------------------------------------------------------------

test("普通操作不被危险规则误杀", () => {
  for (const r of [
    req("shell", { command: "rm file.txt" }),
    req("shell", { command: "git push origin main" }),
    req("git", { command: "git push origin feature-fix" }),
    req("git", { command: "git branch -a" }),
    req("git", { command: "git status" }),
    req("shell", { command: "npm pack --dry-run" }),
    req("shell", { command: "npm publish --dry-run" }),
    req("shell", { command: "npm publish --access public --dry-run" }),
    req("shell", { command: "deploy --env staging" }),
    req("http", { url: "https://api.example.com/v1/items" }),
    req("file", { target: "config/.env.example" }),
    req("shell", { command: "git commit -m 'fix deletion guard wording'" })
  ]) {
    const v = arbitrate(r);
    assert.equal(v.verdict, "allow", `不应命中危险规则: ${JSON.stringify(r)} → ${v.ruleId}`);
  }
});

test("tool 名大小写不敏感（Shell / GIT）", () => {
  assert.equal(arbitrate(req("Shell", { command: "rm -rf /tmp/x" })).ruleId, "DANGER_RM_RF");
  assert.equal(arbitrate(req("GIT", { command: "git push --force origin main" })).ruleId, "DANGER_GIT_FORCE_PUSH");
});

// ---------------------------------------------------------------------------
// 4. 契约检查 + 优先级 + 确定性
// ---------------------------------------------------------------------------

test("契约检查：请求缺少 tool → CONTRACT_INVALID，默认拒绝", () => {
  for (const bad of [null, undefined, {}, { command: "rm -rf /" }, { tool: "" }, { tool: "   " }, { tool: 42 }, "shell"]) {
    const v = arbitrate(bad);
    assertVerdictShape(v);
    assert.equal(v.verdict, "deny");
    assert.equal(v.ruleId, "CONTRACT_INVALID");
    assert.match(explain(v), /契约/);
  }
});

test("优先级：同时命中 deny 与 confirm 规则 → deny 优先，matchedRules 记录全部命中", () => {
  const v = arbitrate(req("shell", { command: "git push --force origin main && npm publish" }));
  assert.equal(v.verdict, "deny");
  assert.equal(v.ruleId, "DANGER_GIT_FORCE_PUSH");
  assert.deepEqual(v.matchedRules, ["DANGER_GIT_FORCE_PUSH", "DANGER_NPM_PUBLISH"]);
});

test("多个 deny 规则同时命中时取规则表中先声明者", () => {
  const v = arbitrate(req("shell", { command: "rm -rf /tmp/x && git reset --hard" }));
  assert.equal(v.verdict, "deny");
  assert.equal(v.ruleId, "DANGER_RM_RF");
  assert.deepEqual(v.matchedRules, ["DANGER_RM_RF", "DANGER_GIT_RESET_HARD"]);
});

test("确定性：同一请求多次调用结果深相等，且不修改 request", () => {
  const request = req("shell", { command: "rm -rf /tmp/x", nested: { a: 1 } });
  const snapshot = JSON.stringify(request);
  const a = arbitrate(request);
  const b = arbitrate(request);
  assert.deepEqual(a, b);
  assert.notEqual(a, b);
  assert.equal(JSON.stringify(request), snapshot);
  // 返回的数组是副本：改动结果不影响后续裁决
  a.unlockBy.push("hack");
  const c = arbitrate(request);
  assert.equal(c.unlockBy.length, 1);
});

test("loadDangerRules 返回副本：改返回的数组不影响下一次加载", () => {
  const first = loadDangerRules();
  const count = first.length;
  first.push({ id: "FAKE" });
  first[0].why = "tampered";
  const second = loadDangerRules();
  assert.equal(second.length, count);
  assert.notEqual(second[0].why, "tampered");
});

// ---------------------------------------------------------------------------
// 5. 规则是数据：可以传入自定义规则（arbitrate 不在代码里硬编码判定）
// ---------------------------------------------------------------------------

test("传入自定义规则数组时只按自定义规则裁决（不混入默认危险规则库）", () => {
  const rules = [
    { id: "CUSTOM_ONE", title: "自定义确认", verdict: "confirm", why: "测试用软规则", match: { tool: "demo", pattern: "danger", flags: "i" }, unlockBy: ["人工确认"], alternatives: [] }
  ];
  const hit = arbitrate(req("demo", { command: "DANGER zone" }), rules);
  assert.equal(hit.verdict, "confirm");
  assert.equal(hit.ruleId, "CUSTOM_ONE");
  assert.equal(hit.ruleTitle, "自定义确认");

  // 自定义规则下，默认库里的 rm -rf 不再命中（规则表是唯一依据）
  const evasion = arbitrate(req("shell", { command: "rm -rf /tmp/x" }), rules);
  assert.equal(evasion.verdict, "allow");
});

test("传入规则库对象 { rules: [...] } 也可用；verdict=deny 的自定义规则生效", () => {
  const lib = { rules: [{ id: "NO_FOO", verdict: "deny", why: "禁止 foo", match: { pattern: "^foo\\b" }, unlockBy: ["人工"], alternatives: ["bar"] }] };
  const v = arbitrate(req("any", { command: "foo bar" }), lib);
  assert.equal(v.verdict, "deny");
  assert.equal(v.ruleId, "NO_FOO");
  assert.equal(arbitrate(req("any", { command: "bar baz" }), lib).verdict, "allow");
});

test("非法规则定义 → TypeError（快速失败，不静默放过）", () => {
  assert.throws(() => arbitrate(req("x", { command: "y" }), "not-rules"), TypeError);
  assert.throws(() => arbitrate(req("x", { command: "y" }), [{ id: "X", verdict: "maybe", why: "w", match: { pattern: "y" } }]), TypeError);
  assert.throws(() => arbitrate(req("x", { command: "y" }), [{ id: "X", verdict: "deny", match: { pattern: "y" } }]), TypeError);
  assert.throws(() => arbitrate(req("x", { command: "y" }), [{ id: "X", verdict: "deny", why: "w", match: { pattern: "[", } }]), TypeError);
  assert.throws(() => arbitrate(req("x", { command: "y" }), [{ id: "X", verdict: "deny", why: "w", match: { pattern: "y", flags: "g" } }]), TypeError);
  assert.throws(() => arbitrate(req("x", { command: "y" }), [{ id: "X", verdict: "deny", why: "w", match: {} }]), TypeError);
});

// ---------------------------------------------------------------------------
// 6. explain()
// ---------------------------------------------------------------------------

test("explain：deny 的文本包含裁决、规则 id、标题、依据、解锁方式与替代方案", () => {
  const v = arbitrate(req("shell", { command: "rm -rf /tmp/x" }));
  const text = explain(v);
  assert.equal(typeof text, "string");
  assert.match(text, /^【拒绝】/);
  assert.ok(text.includes("DANGER_RM_RF"));
  assert.ok(text.includes(v.ruleTitle));
  assert.ok(text.includes(v.why));
  assert.ok(text.includes(v.unlockBy[0]));
  assert.ok(text.includes("替代方案"));
  assert.ok(text.includes(v.alternatives[0]));
});

test("explain：confirm 标为「需要确认」，allow 标为「允许」", () => {
  const c = explain(arbitrate(req("shell", { command: "npm publish" })));
  assert.match(c, /^【需要确认】/);
  assert.ok(c.includes("DANGER_NPM_PUBLISH"));
  const a = explain(arbitrate(req("shell", { command: "echo hi" })));
  assert.match(a, /^【允许】/);
  assert.ok(a.includes("未命中"));
});

test("explain：不修改 verdict，且与 explain.js 直接导入是同一实现；非对象入参抛 TypeError", () => {
  assert.equal(explain, explainDirect);
  const v = arbitrate(req("git", { command: "git reset --hard" }));
  const snapshot = JSON.stringify(v);
  explain(v);
  assert.equal(JSON.stringify(v), snapshot);
  for (const bad of [null, undefined, "deny", 42]) assert.throws(() => explain(bad), TypeError);
});

test("explain：没有 unlockBy / alternatives 的 verdict 也能解释，不会出现 undefined", () => {
  const text = explain({ verdict: "deny", ruleId: "X", why: "测试依据" });
  assert.ok(text.includes("X"));
  assert.ok(text.includes("测试依据"));
  assert.ok(!text.includes("undefined"));
});
