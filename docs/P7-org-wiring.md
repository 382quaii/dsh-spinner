# P7 · Sprint B（v0.18.0）· org ↔ runtime 接线

把 P3c/P3d 的 org 层从「只算出结果/只返回标志」接到 runtime 真的动起来：阶段自动推进、approvalPoints 自动 human_gate、council 平票自动 human_gate、返工自动回滚。

## 1. 开关（默认关闭，保持 P3c/P3d 原语义）

`start(ir, { orgWiring?: boolean | { enabled?, autoPhase?, autoApprovals?, autoRollback?, councilTally? } })`

- 默认（未传/false）：与 v0.17.0 完全一致，`state.org` 仅有 P3c 字段；现有 335 项测试全部照旧通过。
- `orgWiring:true` → 全开；对象可单独关某项（`enabled:false` 全关）。
- 辅助导出（`forge-runtime/index.js`）：`normalizeOrgWiring`、`initOrgWiringState`、`hasPendingOrgGate`、`classifyHumanDecision`。

启用后 `state.org` 追加字段：`phaseHistory[]`、`approvals[]`、`approval`（最近一次）、`approvalSeq`、`tallies[]`、`tally`（最近一次）、`tallySeq`、`rollbacks[]`、`rollbackSeq`。不改 `rework` / `definition` / IR。

## 2. B1 · approvalPoints 自动 human_gate（editor-review signoff 等）

- `syncOrg(run)` 在 drive 每轮 / step 中调用（幂等）。阶段推进：若已完成节点的角色属于更后的 phase（`ownerRoles` 命中）→ `currentPhase` 推进到该阶段（`org/phase-advanced`，reason `"role-progress"`）；当前阶段 owner 节点全部 completed/skipped 且后面还有阶段 → 推进下一阶段（reason `"phase-complete"`）。
- 当当前阶段所有 owner 节点完成（无 owner 节点也视为完成）、且 `org.definition.approvalPoints` 有 `{phase: current, approver}` 时：
  - 若无同阶段已批准/等待中的审批 → 创建合成闸门：`eventId = org-approval:<runId>:<seq>`，`state.org.approval = {seq,status:"waiting",eventId,phase,approver,question,requestedAt,resolution:null,resolvedAt:null}`，push 进 `org.approvals`，登记 `run.gateWaiters`（`orgApproval:true`），发 `org/approval-requested`。
  - 等待期间 drive 停止启动后续节点、不完成（`hasPendingOrgGate`）；`step()` 也直接返回；`pause/stop` 照旧（stop 使审批 `cancelled`）。
  - `resumeGate(eventId, data)`：`classifyHumanDecision(data)`：显式 `approved:false` 或 `decision` ∈ reject/rejected/deny/decline/拒绝/驳回… 或 `action:"rework"` → rejected；否则 approved。
    - approved → `approval.status="approved"`，发 `org/approval-resolved {approved:true}`；autoRun 下自动继续；drive 顶部 sync 再走后续阶段/节点，直到 `completed`。
    - rejected → `org/approval-resolved {approved:false}` 后**自动调用 requestRework**（reason「审批被拒绝（阶段…）」basis `approval:<phase>`）：上限内返工+自动回滚重跑；超限则沿用 org escalation 人工裁决。

## 3. B1 · council 平票自动 human_gate

- 新运行时方法 `tallyCouncil(runId, input)`（同 `tallyCouncilVotes` 入参；默认单例导出同名）：
  - 仅 `orgWiring.enabled && councilTally`、`org.pattern === "council"`、run 非终态；否则 `ORG_WIRING_DISABLED` / `ORG_COUNCIL_REQUIRED` / `RUN_TERMINAL`；计票失败 → `{ok:false,error:{code:"ORG_TALLY_INVALID",...}}`。
  - 非平票：`state.org.tally = {status:"resolved", winner, tie:false, ...}`，发 `org/tally`，返回 `{ok:true,tie:false,action:"resolved",winner,tally}`；不建闸门。
  - 平票（`tally.tie || escalatedToHumanGate`）：自动创建合成闸门 `org-tally:<runId>:<seq>`，`org.tally = {seq,status:"waiting",eventId,tie:true,tiedOptions,question,tally,requestedAt}`，push `org.tallies`，登记 gateWaiters（`orgTally:true`），发 `org/tally {eventId,tie:true,escalatedToHumanGate:true}`；等待期间 drive 停住。重复调用返回 `alreadyWaiting:true` + 同 eventId。
  - `resumeGate(eventId, data)`：记录 `resolution`、`winner = resolution.decision`（若给）、发 `org/tally-resolved`；若 `data.action === "rework"` 或 `data.decision === "rework"` → 自动 `requestRework`；否则 autoRun 自动继续。

## 4. B2 · requestRework 自动回滚

- 仅 `orgWiring.autoRollback` 启用：`requestRework` 在上限内记录 `org/rework` 后调用 `rollbackForRework(run, record)`：
  - 取最新 checkpoint 的 `state`（无 checkpoint 时取 start 时的初始快照 `run.initialState`，`source:"initial"` / `"checkpoint"`、`fromCheckpoint:seq|null`）。
  - 只回滚图进度：`state.nodes`、`state.loops`、`state.iteration` 恢复到快照；**保留 usage/预算与 org 审计**（rework history、approvals、tallies）。
  - 清除等待中的 approval/tally waiter，`org.approval=null`、`org.tally=null`；`currentPhase` 回到 `rework.backTo`（先按 phase 名匹配；否则找包含该 role 的 phase，如 pair 的 `backTo:"main"` → `work`）。
  - `org.rollbacks.push({seq,at,reason,basis,fromCheckpoint,source,fromPhase,toPhase,nodeId})`，发 `org/rollback`；返工返回结果带 `rollback` 字段。
  - 若有节点仍在 running：跳过自动回滚（`{skipped:true,reason:"RUN_BUSY"}`），不中断在跑节点。
- 未启用时不回滚，与旧行为一致（只记录/升级）。

## 5. 审计 / 重放 / 切换

- 所有新事件 `org/phase-advanced`、`org/approval-requested`、`org/approval-resolved`、`org/tally`、`org/tally-resolved`、`org/rollback` 进入 `run.events`；`state.org.approvals/tallies/rollbacks/phaseHistory` 随 state/checkpoint 克隆，`replay()` 的 state 包含这些审计；`switchOrg` 清空当前 approval/tally 但保留历史数组。
- IR、契约哈希、模板文件不被修改；org 切换仍不改 flow IR。
- drive 改动：仅 approval/tally 等待会阻止启动后续节点；escalation 等待保持旧行为（可把无关节点跑完但不得 completed）。`step()` 在任一 org gate 等待时直接返回不推进。

## 6. 测试（`test/p7.org-wiring.test.js`，4 项全过）

1. editor-review：阶段自动 draft→edit→signoff，signoff 自动 `org/approval-requested`；等待时 answer 仍 idle、step 不推进；`resumeGate approve` 后 automatically completed、approval approved、IR 不变。
2. 拒绝签署 → 自动返工 count 1 → `org/rollback`（source initial，toPhase draft）→ draft 重跑第 2 次 → 第二次 signoff 闸门（新 eventId）→ approve → completed；approvals 两条 rejected→approved。
3. council 平票：`tallyCouncil` 得 tie/escalated/eventId → `org.tally waiting`、等待时图不跑 → 重复调用 alreadyWaiting → `resumeGate decision A` → completed、winner A；非平票直接 resolved 无闸门、step 跑完；错误路径 ORG_NOT_PRESENT / ORG_WIRING_DISABLED / ORG_TALLY_INVALID / ORG_COUNCIL_REQUIRED / RUN_NOT_FOUND。
4. normalizeOrgWiring / classifyHumanDecision；phased 自动推进 `phaseHistory → build, judge`；默认关闭保持 P3c（currentPhase 停 draft、无 approval 字段）。

全套 **339 项：338 通过 + 1 项既有沙箱跳过 + 0 失败**。原有 `p3c.org.test.js` / `p3d.org-modes.test.js` 19 项全部保持通过。

## 7. 已知边界 / 后续

- `orgWiring` 默认关闭是刻意的向后兼容开关；新代码若想启用自动阶段/审批/回滚/平票闸门需 `start(...,{orgWiring:true})`。
- 阶段推进按已完成节点的角色/当前阶段 owner 完成启发式；跨过未齐阶段时仅记录推进，不补建被跳过阶段的 approvalPoints（只检查到达的当前阶段）。
- 审批只有「通过/拒绝→返工」，不提供部分批准/多审批人并行；council 人工平票裁决只记录 resolution/winner（不重新计票）。
- 回滚在无 checkpoint 时回到初始快照（不是最近节点完成点）；要精确回滚到中间点请先 `checkpoint(runId)`（或 loop 自动检查点）。
- UI 画布/设置页未展示 approval/tally 闸门（前端解冻时再接）。
