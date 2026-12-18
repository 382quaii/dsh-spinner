# P3c · org 层（flat / phased / pair）

- 日期：2026-12-18
- 版本：`0.7.0`
- 后续：P3d（`0.8.0`）已补齐 `editor-review` 与 `council` 模式及 `council-v1` 权重/计票，见 `docs/P3d-org-modes.md`；本文中「未实现 editor-review/council」的描述为 P3c 当时状态。
- 依据：主规范 §6（org 两层图、约束、模式、验收）/ §2.2（org 字段）/ §2.4（Judge / Rework）；§8.8 的运行时干预要求。
- 范围：org 静态校验（validateOrg + validateIR 级联）；`flat / phased / pair` 三种模式构造与角色归属；运行时 `state.org`、`ctx.role`、返工请求/升级 human_gate；干预（reassign-role / force-phase / takeover / switch-org）审计与重放。**不做**：editor-review / council 模式、自动回滚图重做、org 图表 UI、跨 run 的 org 权重/评分。

## 1. org 数据结构与校验

```jsonc
"org": {
  "pattern": "flat | phased | pair",   // 可选语义标签
  "version": "1",                      // org 版本（versioned object）
  "roles": [                           // 至少一个；id 唯一、非空；name 非空
    { "id": "main", "name": "主执行者", "duty": "…", "tools": [], "contextScope": {}, "reportsTo": null }
  ],
  "phases": [                          // 可选；有则每个 name 唯一、entry/exit 非空、ownerRoles 非空且引用已声明角色
    { "name": "build", "entry": "探索完成", "exit": "候选产出就绪", "ownerRoles": ["builder"] }
  ],
  "judge": { "roleId": "reviewer", "onlyRead": true },   // 可选；有则 roleId 已声明、onlyRead 必须 true
  "approvalPoints": [ { "phase": "work", "approver": "main" } ],   // 可选；phase/approver 必须有效
  "rework": { "maxTimes": 2, "backTo": "main" }                    // 可选；maxTimes ≥ 0 整数（默认 2），backTo 非空字符串
}
```

节点侧新增可选字段（`ir.schema.json` 的 `$defs.node.properties`）：`role`（string）、`isJudge`（boolean）。`validateOrg(ir)` 在 `ir.org === undefined` 时返回 `{present:false, ok:true}`；有 org 时由 `validateIR(ir)` 自动追加其错误（无 org 的 IR 行为完全不变）。

错误码（`errors.js`，`producedBy: "validateOrg"`）：

| 码 | 触发 |
|---|---|
| `FORGE_E_ORG_INVALID` | org 非对象；roles 缺失/空/重复 id/缺 name；reportsTo 引用不存在/自指/成环；phases/ownerRoles/approvalPoints/rework 非法；pattern=phased 缺 phases 或 rework；pattern=phased/pair 角色 <2 或缺合法 judge；pattern/version 非字符串；isJudge 非布尔 |
| `FORGE_E_ORG_ROLE_MISSING` | org 存在时某节点 `node.role` 缺失，或引用了未在 org.roles 声明的角色 |
| `FORGE_E_ORG_JUDGE_CONFLICT` | judge.onlyRead ≠ true；裁判角色拥有非 `isJudge` 节点（同时生产）；`isJudge:true` 节点不属于裁判角色；某非裁判角色直接或间接 `reportsTo` 裁判角色（裁判是生产方上级） |

## 2. 模式构造（`packages/forge-org/patterns.js`）

`ORG_PATTERNS = ["flat", "phased", "pair"]`。

```js
applyOrgPattern(ir, pattern, options) → {ok, ir?, org?, assignments?, errors?}
buildOrgPattern(pattern, ir, options)  → {ok, org, assignments} | {ok:false, errors}
```

- 均为纯函数：不修改入参；`applyOrgPattern` 返回新 IR，写入 `ir.org`、每个节点的 `node.role`，并把 `options.judgeNodeIds` 的节点标 `isJudge: true`。
- **不进入 contractHash**（`contractCore` 不含 org / role / isJudge），也不改 `manifest.version`、graph、edges、schema；同一 flow 可换 org A/B。

| 模式 | org 内容 | 角色归属 |
|---|---|---|
| `flat` | roles: `main`（执行者；`options.roleId/roleName/duty` 可改）；`phases: []`；无 judge；无 rework | 全部节点 → `main` |
| `pair` | roles: `main`（主执行者）、`reviewer`（审阅者/只读裁判）；phases: `work`（entry 任务开始 / exit 审阅通过 / ownerRoles [main, reviewer]）；judge `{roleId:"reviewer",onlyRead:true}`；approvalPoints `[{phase:"work",approver:"main"}]`；rework `{maxTimes:2,backTo:"main"}` | 裁判节点（`options.judgeNodeIds` 或已有 `isJudge:true`）→ `reviewer`，其余 → `main` |
| `phased` | roles: `lead`（统筹，reportsTo null）、`explorer`（reportsTo lead）、`builder`（reportsTo lead）、`judge`（独立裁判，reportsTo null）；phases: `explore`（ownerRoles [explorer]）/ `build`（[builder]）/ `judge`（[judge]）；judge `{roleId:"judge",onlyRead:true}`；approvalPoints `[{phase:"judge",approver:"lead"}]`；rework `{maxTimes:2,backTo:"build"}` | 裁判节点 → `judge`；`options.exploreNodeIds` → `explorer`；其余 → `builder` |

选项：`version`（默认 "1"）、`maxTimes`（默认 2，≥0 整数）、`backTo`、`judgeNodeIds`、`exploreNodeIds`、`roleId/roleName/duty`（flat）、`mainName/reviewerName/leadName/explorerName/builderName/judgeName`（显示名）。

错误：`ORG_PATTERN_UNKNOWN`、`ORG_PATTERN_NEEDS_JUDGE`（pair/phased 没有裁判节点）、`ORG_NODE_UNKNOWN`、`ORG_INVALID_OPTIONS`，以及 `validateOrg` 的 `FORGE_E_*`。`org.reportsTo` 只是角色/签署关系，不是嵌套派生子代理的层级（主规范 §6.1 的澄清）。

## 3. 运行时状态与角色

`runtime.start` 时若 `ir.org` 为对象：`state.org = createOrgState(ir.org)`：

```jsonc
"org": {
  "pattern": "pair", "version": "1", "definition": { /* org 的深拷贝，可被 switch-org 替换 */ },
  "currentPhase": "work",
  "roleOverrides": { },           // 干预改派：nodeId → roleId
  "takeovers": { },               // 干预接管标记
  "interventions": [ ],           // 审计记录 [{seq, at, by, type, ...}]
  "interventionSeq": 0,
  "rework": { "count": 0, "maxTimes": 2, "backTo": "main", "history": [] },
  "escalation": null,
  "escalationSeq": 0
}
```

- 适配器 `ctx.role = state.org.roleOverrides[nodeId] ?? node.role`。状态随 checkpoint/replay 保留。
- 没有 org 的 run 不含 `state.org`，行为与 P2 完全相同。

## 4. 返工与升级（§6.3 约束 2 / §6.5 验收 ③）

`requestRework(runId, {reason, basis?, nodeId?})`（runtime 实例方法 / `dsh-spinner/runtime` 单例导出）：

1. 校验：无 org → `{ok:false,error:{code:"ORG_NOT_PRESENT"}}`；终态 → `RUN_TERMINAL`；缺 reason → `REWORK_REASON_REQUIRED`；basis 非字符串 → `REWORK_BASIS_INVALID`；nodeId 不存在 → `ORG_NODE_UNKNOWN`。
2. `count += 1`；记录 `history{seq,count,at,nodeId?,reason,basis?}`。
3. `count <= maxTimes`：发 `org/rework`，返回 `{ok:true, action:"rework", count, remaining, maxTimes, backTo, rework}`。
4. `count > maxTimes`：**自动升级为人工裁决**：创建合成 human_gate：
   - `state.org.escalation = {status:"waiting", eventId:"org-escalation:<runId>:<n>", question:"返工次数已达上限（N 次），自动升级人工裁决：…", count, maxTimes, reason, basis?, nodeId?, requestedAt, resolution:null}`
   - 在 `gateWaiters` 注册（`nodeId:null, orgEscalation:true`）；发 `org/escalation`；返回 `{ok:true, action:"escalated", escalation, count, maxTimes, rework}`。
   - 等待期间：`next()` 的 `complete=false`；`drive` 跑完可跑节点后停住，不判 `completed`、不判 `NO_PROGRESS`；`pause/stop` 照常（stop 使 escalation `cancelled`）；再次请求返工返回 `alreadyWaiting:true` 并沿用同一 eventId。
   - **解除只能 `resumeGate(runId,{eventId, data})`**：escalation → `{status:"resolved", resolution:data, resolvedAt}`，发 `org/escalation-resolved` + `gate/resumed`（nodeId null）；`autoRun` 下解除后重新驱动；图已完成则立即 `completed`。普通 `resume()` 不解除。
5. 本切片不自动把节点回滚到 `rework.backTo` 重做；"回滚到检查点重做"留待后续（返回的 `backTo` 仅作为裁决/调度参考）。

## 5. 运行时干预（§8.8 / §6.5 验收 ⑤）

`intervene(runId, {type, by?, ...})` → `{ok:true, intervention}` | `{ok:false, error:{code,message,...}}`；每次成功干预写 `state.org.interventions`（`seq, at, by, type, ...`）并发 `run/intervene` 事件；失败不写审计；终态 → `RUN_TERMINAL`；未知 type → `INTERVENTION_UNKNOWN`。

| type | 参数 | 效果 | 错误 |
|---|---|---|---|
| `reassign-role` | `nodeId, roleId` | `state.org.roleOverrides[nodeId]=roleId`；记录 `previousRole`；之后的 `ctx.role` 使用新角色 | `ORG_NODE_UNKNOWN` / `ORG_ROLE_UNKNOWN` |
| `force-phase` | `phase` | `state.org.currentPhase=phase`；记录 `previousPhase` | `ORG_PHASE_UNKNOWN` |
| `takeover` | `nodeId` | `state.org.takeovers[nodeId]=true`（标记人工接管，调度器不变） | `ORG_NODE_UNKNOWN` |
| `switch-org` | `org`（新 org 对象） | `validateOrg({nodes: run.ir.nodes, org:newOrg})` → 替换 `state.org.definition`，同步 pattern/version/currentPhase/rework.maxTimes/backTo；清除对新 roles 已无效的 roleOverrides；IR/节点静态 role/契约哈希/manifest 均不变；`org.invalid`（如缺角色）→ `ORG_INVALID` + details | `ORG_INVALID` |

`switchOrg(runId, newOrg)` = `intervene(runId, {type:"switch-org", org:newOrg})`。

- 干预只改 `state.org`（调度参数），不改 `run.ir`；随 checkpoint 保存，`replay()` 的 state 副本包含干预后的角色、阶段与审计列表，重放本身不调适配器（`adapterCalls:0, sideEffects:0`）。

## 6. 与主规范 §6.5 验收的对照

| 验收 | 状态 | 证据 |
|---|---|---|
| ① 无角色归属的节点在导入时被拒 | ✅ | `validateIR` 调用 `validateOrg`：node.role 缺失/未知 → `FORGE_E_ORG_ROLE_MISSING`；P0 无 org 的 IR 行为不变 |
| ② 同一角色既当裁判又生产被拒 | ✅ | 裁判角色拥有非 isJudge 节点 → `FORGE_E_ORG_JUDGE_CONFLICT`；另含 isJudge 归属错误 / onlyRead=false / 裁判为汇报上级 |
| ③ 返工超限自动升级 human_gate | ✅ | `requestRework` 第 maxTimes+1 次创建 escalation + gate waiter；autoRun 下图跑完仍 running；仅 `resumeGate(eventId,data)` 解除后 completed |
| ④ org 切换不改变 flow IR rev | ✅ | `applyOrgPattern` / `switchOrg` 均不改 contractHash、manifest.version、graph/nodes 静态字段；测试断言原 IR 字符串不变 |
| ⑤ 干预被审计且可重放 | ✅ | `state.org.interventions` + `run/intervene` 事件 + checkpoint；`replay()` state 包含干预审计与改派/当前阶段；不影响适配器调用 |

## 7. 已知限制

- 未实现：`editor-review` / `council`（council 的权重公式、聚类投票、平票升级 human_gate 均未做）；org 图表视图；org 权重/评分；返工自动回滚到检查点重做；阶段自动推进（`currentPhase` 只由初始值 / `force-phase` 改变，不随节点完成自动迁移）；`approvalPoints` 自动触发（只做校验/记录，不自动创建 gate）。
- `roles[].tools` / `contextScope` 只是声明，运行时不做权限隔离（权限治理属于 governor，未接）。
- `takeover` 只记录标记与审计，不实际暂停/切换节点执行方式。
- 每个 run 的 `state.org.rework.maxTimes` 在 `switch-org` 时同步为新 org 的值（计数保留）。
- org 与 flow 的 bridge 是 `node.role`（必填）与 `isJudge`；没有按 `block` 定义展开的自动角色继承。
