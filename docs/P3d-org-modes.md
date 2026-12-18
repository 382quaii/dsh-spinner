# P3d · org 剩余模式：editor-review 与 council（council-v1）

- 日期：2026-12-18
- 版本：`0.8.0`
- 依据：主规范 §6.4（五个 org 模式；council 权重公式 v1 / 聚合规则）；`P3c-completion-report.md` §3 未做项与 §4 下一步。
- 范围：`ORG_PATTERNS` 增加 `editor-review` 与 `council`；`applyOrgPattern/buildOrgPattern` 对两种模式的构造；`validateOrg` 对两种模式的最小结构要求；新增 `packages/forge-org/council.js`（`computeCouncilWeights / tallyCouncilVotes / normalizeCouncilReason`，`council-v1`）。不改 runtime 调度、不改 flow 契约、不动模板。
- 仍不做：权重公式的实测校准与 `P∞` 基础分 v0.1；council 计票结果自动创建 human_gate（返回 `escalatedToHumanGate:true`，由调用方升级）；org 图表 UI；返工自动回滚重做。

## 1. editor-review

`applyOrgPattern(ir, "editor-review", options)`：

| 项 | 值 |
|---|---|
| roles | `producer`（生产者：产出初稿并回应审阅意见）、`editor`（编辑/独立审阅者：只读裁判，裁决 accept / reject / needs-rework）、`signer`（签发人：最终签署确认）；全部 `reportsTo:null` |
| judge | `{roleId:"editor", onlyRead:true}`（裁判不得拥有非 `isJudge` 节点；不能是生产方的汇报上级） |
| phases | `draft`（任务开始 → 初稿完成，ownerRoles [producer]）；`edit`（初稿提交 → 审阅完成，[editor]）；`signoff`（审阅通过 → 签署完成，[signer]） |
| approvalPoints | `[{phase:"signoff", approver:"signer"}]`（签署点；仅声明与校验，不自动建 gate） |
| rework | `{maxTimes: options.maxTimes ?? 2, backTo: options.backTo ?? "draft"}` |
| 节点归属 | 裁判节点（`options.judgeNodeIds` 或已有 `isJudge:true`，至少一个，否则 `ORG_PATTERN_NEEDS_JUDGE`）→ `editor`；`options.signOffNodeIds`（默认：`kind/impl === "human_gate"` 且不在裁判集合中的节点）→ `signer`；其余 → `producer`；`signOffNodeIds` 与裁判重叠 → `ORG_INVALID_OPTIONS`；未知节点 → `ORG_NODE_UNKNOWN` |
| 名称选项 | `producerName / editorName / signerName` |
| 其他选项 | `version`、`maxTimes`、`backTo`、`judgeNodeIds`、`signOffNodeIds` |

- 设计对应主规范 §6.4「Producer + independent editor/reviewer + sign-off」：生产者只生产；编辑独立只读评审；签发人做最终确认（在模板里通常是 `human_gate`，默认归 signer）。
- 示例：`applyOrgPattern(template("repair-review-merge"), "editor-review", { judgeNodeIds: ["verify"] })` → verify=editor，human_confirm=signer，其余 producer；`validateIR` 通过、`contractHash` 不变。
- `validateOrg`：`pattern==="editor-review"` 时要求 ≥2 角色、合法 judge、非空 phases、存在 rework；否则 `FORGE_E_ORG_INVALID`（path 指向 org.roles/judge/phases/rework）。

## 2. council

`applyOrgPattern(ir, "council", options)`：

| 项 | 值 |
|---|---|
| members | 默认 `memberCount=3` → `member_1..3`（名称「成员 1..3」）；或 `options.members`：字符串数组（名称，id 自动 `member_i`）或 `{id?, name}` 对象数组；必须 ≥2 个；id 唯一、非空、不能是 `chair`；否则 `ORG_INVALID_OPTIONS` |
| roles | `chair`（主持人，只读裁判，主持投票与计票；平票交 human_gate）+ 每个成员（duty：独立给出结论与理由，不与其他成员交流）；全部 `reportsTo:null`，不映射嵌套子代理 |
| judge | `{roleId:"chair", onlyRead:true}`；chair 角色可以没有节点（纯主持角色），不要求至少一个裁判节点 |
| phases | `vote`（问题分发 → 计票完成，ownerRoles = 全体成员 id + "chair"） |
| approvalPoints | `[{phase:"vote", approver:"chair"}]` |
| rework | `{maxTimes: options.maxTimes ?? 2, backTo: options.backTo ?? "vote"}` |
| 节点归属 | 裁判节点（`options.judgeNodeIds` 或已有 `isJudge:true`，可为空）→ `chair`；`options.nodeRoles`（`{nodeId: roleId}`）显式分配；其余 → 第一个成员（默认 `member_1`）。`nodeRoles` 引用未知角色 → `ORG_ROLE_UNKNOWN`；未知节点 → `ORG_NODE_UNKNOWN`；把非裁判节点派给 `chair` → `ORG_INVALID_OPTIONS`；非对象 → `ORG_INVALID_OPTIONS` |
| 名称选项 | `chairName`；成员名称来自 `members` |
| 其他选项 | `version`、`maxTimes`、`backTo`、`memberCount`、`members`、`nodeRoles`、`judgeNodeIds` |

- `validateOrg`：`pattern==="council"` 时要求 ≥2 角色、合法 judge、非空 phases、rework。
- 五个模式全部通过 `validateIR`；`contractHash` / `manifest.version` / 原 IR 不变。
- 角色使用：运行时 `ctx.role` 自动反映 `nodeRoles` 分配（`test/p3d.org-modes` 用例 8：draft→member_2 时适配器看到的 `ctx.role==="member_2"`，state.org.pattern="council"，currentPhase="vote"）。

## 3. `council-v1` 权重（`computeCouncilWeights`）

签名：`computeCouncilWeights(participants, options?)`；`participants = [{roleId, q?, n}]`；`options = {k?, prior?, gamma?, min?, max?, sliceId?, taskClass?, modality?}`。

默认常量：`k=3`（先验等价样本数）、`prior=0.5`、`gamma=0.7`、`min=0.5`、`max=2.0`。

算法（与主规范 §6.4 公式 v1 一致）：

1. 校验：participants 非空；每项 `roleId` 非空且唯一；`n` 为 ≥0 整数；`n>0` 时 `q ∈ [0,1]` 有限；`q` 若给出也须为 `[0,1]` 有限数字。失败 → `{ok:false, error:{code:"COUNCIL_INVALID_PARTICIPANT"|"COUNCIL_NO_PARTICIPANTS", message}}`。
2. 小样本收缩：`qhat_i = (n_i*q_i + k*prior) / (n_i + k)`；`n_i=0` 时 `qhat_i = prior(0.5)`。
3. 冷启动：若全部 `n_i=0` 或全部 `qhat_i` 相同（差 < 1e-12）→ 全员 `w=1`、`coldStart:true`。
4. 否则：`qbar = mean(所有 >0 的 qhat_i)`；对 `n_i>0` 的角色 `r_i = qhat_i/qbar`，`w_i = clamp(r_i^gamma, min, max)`；`n_i=0` 的个别角色自身 `w_i=1`。
5. 返回：`{ok:true, formulaVersion:"council-v1", weights:{roleId→round(w)}, audit:[{roleId,q,n,qhat,weight}], coldStart, qbar, constants:{k,prior,gamma,min,max}, sliceId, taskClass, modality}`。数值统一 round 到 1e-12。

示例（n 都=10）：`A(q=1,n=10)` → `qhat=0.884615…, w=1.490902…`；`B(q=.5,n=10)` → `qhat=0.5, w=1`；`C(q=0,n=10)` → `qhat=0.115384…, w=0.5`（低于下限钳住）。大样本 `n=1000` 时 A=1.622803…、B=1、C=0.5（始终在 [0.5, 2.0]；没有角色能一票独裁）。`n=0` 的成员权重恒为 1（先验）。`sliceId/taskClass/modality` 原样写入返回，供 audit 追溯。

## 4. 计票（`tallyCouncilVotes`）

签名：`tallyCouncilVotes({mode, votes, weights?, options?, weightInfo?, formulaVersion?})`；`votes = [{roleId, option, reason?, reasonCluster?}]`；`mode = "open" | "binary"`（默认 open）。

- 校验：无票 `COUNCIL_NO_VOTES`；同角色重复投票 `COUNCIL_DUPLICATE_VOTE`；缺 roleId/option、reason 非字符串等 `COUNCIL_INVALID_VOTE`；option 不在 `options`（给定）里 `COUNCIL_INVALID_VOTE`；权重非有限或负数 `COUNCIL_INVALID_WEIGHT`；非法 mode `COUNCIL_INVALID_MODE`；binary 选项数≠2 `COUNCIL_BINARY_REQUIRES_TWO_OPTIONS`。
- 权重：`weights[roleId]` 优先，其次 `vote.weight`，否则 1。传 `weightInfo`（来自 `computeCouncilWeights`）时其 `formulaVersion` 写入 `weightFormulaVersion` 与 `audit.formulaVersion`；`formulaVersion` 默认 `"council-v1"`。
- **open（多选项，带理由）**：
  - 同一选项内先聚类：显式 `reasonCluster` 优先（`c:` 键）；否则 `normalizeCouncilReason(reason)`（NFKC、小写、去空白/标点/符号）作键；空理由每个角色自成一簇。
  - 每簇：`members[]`、`weight = max(成员权重)`（同理由只算一票，取最强成员权重）、`votes` 票数；簇原因文本取首个成员的原始 reason。
  - 每选项 `score = Σ 其簇权重`；`options[]` 按 score 降序（同分按 option 文本升序），每项含 `{option, score, clusters:[{key,reason,option,members,weight,votes}], votes:[{roleId,option,reason,weight}]}`。
- **binary（盲投）**：恰好两个选项；不做理由聚类（结果里没有 `clusters`），每票按角色权重计入所属选项。
- **胜负**：`maxScore` 唯一 → `winner=该 option, tie:false, escalatedToHumanGate:false, tieBreaker:null`；并列最高（差 ≤ 1e-9）→ `winner:null, tie:true, tiedOptions:[并列选项], escalatedToHumanGate:true, tieBreaker:"human_gate"`。
- 返回还含 `weightsUsed`（按投票角色）、`weightInfo`、`audit:{formulaVersion, voteCount, clusters, votes}`。
- **升级**：计票本身不调用 runtime / 不创建 gate；`escalatedToHumanGate:true` 是给调用方的信号（宿主可据此把平票送人工裁决节点或后续接入通用 gate）。

示例（open）：权重 m1=2, m2=1.5, m3=1, m4=1；m1、m2 投 A 且理由同为「性能更好」（规范化后同簇）→ 簇权重 max(2,1.5)=2；m3 投 A 理由「成本更低」→ 簇权重 1；m4 投 B 理由「更安全」→ 1。A 得分 3、B 得分 1 → winner A。若 m1 与 m4 各一票权重相等 → 平票 → escalatedToHumanGate。

## 5. 已知限制

- 理由「相似」仅按规范化文本（或显式 `reasonCluster`）判断，不做语义/嵌入聚类；显式 `reasonCluster` 可由上层模型或规则给出。
- 权重公式只实现 `council-v1`；不实现基础分 v0.1（`f(x)=e^{-0.5945x^0.75}`、尾截断）、不持久化跨 run 的分数账本；`sliceId/taskClass/modality` 仅透传记录。
- 平票的自动 human_gate 升级需要调用方处理（本轮返回标志与 `tieBreaker:"human_gate"`，未在 runtime 内自动生成 gate）。
- council 的角色独立投票是组织语义：flow 里仍由节点与适配器执行，不自动为每个成员复制节点或并行调用模型。
- editor-review 的 signoff 只是 `approvalPoints` + signer 角色归属；不自动在 signoff 处创建 human_gate。
- 返工自动回滚、阶段自动推进、org 图表 UI 仍同 P3c 未做。
