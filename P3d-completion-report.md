# dsh-spinner · P3d Completion Report（org 剩余模式：editor-review / council）

- **日期**：2026-12-18
- **版本**：`0.8.0`（P0 + P1 + P1.5 + P2 + P3a + P3b + P3c + P3d）
- **仓库**：`382quaii/dsh-spinner`；本地 `D:\86135\Documents\dsh\workspace\dsh-spinner`
- **依据**：主规范 §6.4（五个 org 模式；council-v1 权重与聚合规则）；P3c 报告未做项；用户「继续」。
- **本轮范围**：补齐 `editor-review` 与 `council` 两个 org 模式构造 + validateOrg 结构要求；实现 `council-v1` 权重（`computeCouncilWeights`）与计票（`tallyCouncilVotes`）及平票 human_gate 标志。**不做**：基础分 v0.1、权重实测、平票自动建 gate、返工自动回滚、org 图表 UI、其余 17 模板等。

## 1. 交付物

| 交付物 | 位置 | 说明 |
|---|---|---|
| 模式构造扩展 | `packages/forge-org/patterns.js` | `editor-review`（producer/editor/signer；judge=editor；signoff 默认 human_gate→signer；phases draft/edit/signoff）；`council`（chair + member_1..N / 自定义 members；nodeRoles 分配；phase vote；judge chair）；`ORG_PATTERNS` 五模式 |
| council 权重与计票 | `packages/forge-org/council.js`（新） | `computeCouncilWeights`、`tallyCouncilVotes`、`normalizeCouncilReason`、`COUNCIL_WEIGHT_FORMULA_VERSION="council-v1"`、`COUNCIL_WEIGHT_CONSTANTS`；纯函数、确定、无网络无模型 |
| 导出 | `packages/forge-org/index.js`、`package.json` | `dsh-spinner/org` 再导出全部；新子路径 `dsh-spinner/org/council` |
| org 校验 | `packages/core-contracts/validate-org.js` | `ORG_PATTERNS` 五种；`ORG_MIN_ROLES` 加 editor-review/council=2；editor-review/council 要求 ≥2 角色 + 合法 judge + 非空 phases + rework（否则 `FORGE_E_ORG_INVALID`）；pair/phased 规则不变 |
| 版本 / 测试更新 | `package.json`（0.8.0）、`test/dsh-plugin.test.js`、`test/p3c.org.test.js` | 版本断言 0.7.0→0.8.0；p3c 模式清单断言更新为 5 种，其余 11 个用例全部保留通过 |
| 新测试 | `test/p3d.org-modes.test.js`（8） | 五模式构造与契约不变、editor-review 错误、council 成员选项、权重公式、open 聚类、平票、tally 错误、council 运行时 ctx.role |
| 文档 | `README.md` §15.2 更新 + §16 新增、`docs/P3d-org-modes.md`、本报告；P3c 报告/设计加后续注记 | 规则、公式、示例、限制 |

**未改**：runtime 调度/状态机/human_gate（无改动）、P0/P1/P1.5/P2/P3a/P3b 实现与测试逻辑、P3c 测试除模式清单与标题外未改、模板/哈希/八方言/DSH 薄封装代码。

## 2. 验收对照（主规范 §6.4）

| 项 | 状态 | 证据 |
|---|---|---|
| 五个 org 模式齐备：flat / phased / pair / editor-review / council | ✅ | `ORG_PATTERNS` 五种；p3c 用例 1 对全部五种 `applyOrgPattern` 都 `validateIR` 通过；p3d 用例 1 五模式清单与构造 |
| editor-review：生产者 + 独立编辑/审阅者 + 签署 | ✅ | 用例 1：roles producer/editor/signer，judge editor onlyRead，phases draft→edit→signoff，approvalPoints signer；repair 模板 verify→editor、human_confirm→signer、fix→producer；显式 signOffNodeIds 覆盖默认；contractHash/manifest.version/原 IR 不变 |
| editor-review 非法结构被拒 | ✅ | 用例 2：无裁判节点 → `ORG_PATTERN_NEEDS_JUDGE`；signOff 与裁判重叠 → `ORG_INVALID_OPTIONS`；未知节点 → `ORG_NODE_UNKNOWN`；缺 judge/phases/rework → `FORGE_E_ORG_INVALID` + path |
| council：N 个独立角色（默认 3；自定义 members） | ✅ | 用例 1、3：默认 chair + member_1..3；members ["甲","乙"] → member_1/2 名称；自定义 id veteran/rookie 与 nodeRoles 分配、默认第一个成员；nodeRoles 未知角色/节点/派给 chair/非对象均报对应错误 |
| council 节点归属与运行上下文 | ✅ | 用例 8：draft→member_2 后 runtime 适配器 `ctx.role === "member_2"`，state.org.pattern="council"，currentPhase="vote"，run completed |
| council-v1 权重公式（收缩 k=3 先验 0.5、r^0.7、clamp [0.5,2]、冷启动等权、审计） | ✅ | 用例 4：n=10 三组精确值 A 1.490902141642 / B 1 / C 0.5；n=0 全员与 qhat 全同 → coldStart 且 w=1；个别 n=0 → w=1；n=1000 时 A 1.62280378282 / B 1 / C 0.5；audit 含 q/n/qhat/weight；sliceId/taskClass/modality 透传；formulaVersion=council-v1；非法输入 5 类错误码 |
| open 投票：按理由聚类（相似理由合并），簇权重取成员最大值，选项得分=各簇权重和，最高者胜 | ✅ | 用例 5：m1(2)+m2(1.5) 同一「性能更好」簇→权重 2 只算一票；m3(1) 另一簇→A=3；B=1；winner A；clusters 明细/members/weight/votes；规范化理由（空格标点大小写）归并；`reasonCluster` 显式并簇；空理由独立成簇（逻辑见实现） |
| binary（盲投）：不聚类，按角色权重计票；两选项约束 | ✅ | 用例 6：平票 → winner null/escalated；用例 6 binWin 权重 m1=2 vs m2+m3=1.5 → yes 胜；结果无 clusters；三选项 → `COUNCIL_BINARY_REQUIRES_TWO_OPTIONS` |
| 平票 → human_gate | ✅ | 用例 6：open 平票与 binary 平票均 `tie:true, winner:null, escalatedToHumanGate:true, tieBreaker:"human_gate", tiedOptions`；非平票 tie=false |
| 错误路径完整 | ✅ | 用例 7：8 类 tally 错误（无票 / 重复角色 / 未知选项 / 负权重 / binary 三选项 / 非法模式 / 缺 roleId / reason 非字符串） |
| 不改 flow 契约 / 原 IR | ✅ | 用例 1：hashBefore 不变、manifest.version 不变、原 IR 字符串不变 |
| 回归 | ✅ | 全套 282 项：281 通过 + 1 既有沙箱跳过 + 0 失败（P0 145 / P1 57 / P1.5 10 / P2 22 / P3a 20 / P3b 9 / P3c 11 / P3d 8） |

## 3. 实现选择与已知限制

1. **council 的 judge=chair**：chair 是只读裁判角色，负责主持/计票/裁决；`chair` 可以没有节点（纯主持角色，允许 `judgeNodeIds` 为空），此时 `validateOrg` 仍通过（judge 角色拥有 0 个节点合法）。`nodeRoles` 禁止把非裁判节点派给 chair（只读裁判不得生产）。
2. **默认成员兜底**：未在 `nodeRoles` 中声明的生产节点归第一个成员（默认 `member_1`；自定义成员 id 时归第一个自定义成员），不会产生未声明角色。
3. **signoff 默认推断**：editor-review 未传 `signOffNodeIds` 时把 `kind/impl === "human_gate"` 的节点归 signer；传入则完全以传入为准（此时 human_gate 若不在 signOffNodeIds 中会归 producer —— 调用方负责）。signOff 与裁判重叠直接拒绝。
4. **权重边界**：`n=0` 的个别角色取 w=1（先验），其它角色按含 prior 的 qhat 归一化；「全员 n=0」或「qhat 全相同」→ 全员 1。`qbar` 用所有 >0 的 qhat 求均值（公式里的 "excluding 0"）。
5. **理由相似**仅按规范化文本或显式 `reasonCluster`（不调用模型/嵌入）；因此语义相近但措辞不同的理由不会合并，除非调用方给出相同的 `reasonCluster`。
6. **平票不自动建 gate**：`tallyCouncilVotes` 返回 `escalatedToHumanGate:true`、`tieBreaker:"human_gate"`、`tiedOptions`；实际创建人工裁决（调用 `resumeGate` 等）由调用方负责，本轮未集成到 runtime。
7. **未实现**：基础分 v0.1、权重跨 run 账本持久化、`sliceId/taskClass/modality` 的自动归集、council 成员节点的自动 fanout 执行、editor-review signoff 自动 gate、返工自动回滚、阶段自动推进、org 图表 UI。
8. **未改** DSH 薄封装工具；desktop profile 仍 link 当前目录，旧模块缓存不含 P3d（新会话/重载生效）。
9. 其余未做同前：其余 17 模板、`bounds.retries` / `activeMs`、真实 contractTests、token 偏差实测、UI/画布。

## 4. 下一步

- 组织层：返工自动回滚（结合检查点）与 judge/acceptance 失败驱动 `requestRework`；phase 自动推进；council 平票自动升级接到 runtime gate。
- 其它：其余 17 模板（reserved 模板 `stage` 标记）、`bounds.retries` / `activeMs`、`contractTests` 真实重跑 + `FORGE_E_SELF_CERT_FAILED`、token 偏差实测、DSH 工具/UI（runtime 控制、org 视图）。
