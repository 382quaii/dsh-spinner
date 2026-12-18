# dsh-spinner · P3c Completion Report（org 层：flat / phased / pair）

- **日期**：2026-12-18
- **版本**：`0.7.0`（P0 + P1 + P1.5 + P2 + P3a + P3b + P3c）
- **后续**：P3d（`0.8.0`）已补齐 `editor-review` / `council` 模式与 `council-v1` 权重计票（见 `P3d-completion-report.md`）；本文中「未做 editor-review / council」的条目已由 P3d 解除。
- **仓库**：`382quaii/dsh-spinner`；本地 `D:\86135\Documents\dsh\workspace\dsh-spinner`
- **依据**：主规范 §6（org 层：两层图 / 六约束 / 模式 / §6.5 验收）/ §2.2 org 字段 / §2.4 Judge & Rework / §8.8 运行时干预；P2/P3b 报告「下一步：org 层（flat / phased / pair）」。
- **本轮范围**：org 校验（validateOrg 由 validateIR 级联）、`flat / phased / pair` 模式构造、运行时 `state.org` / `ctx.role`、返工上限自动升级 human_gate、运行时干预（改派 / 切阶段 / 接管 / 切换 org）审计与重放。**不做**：editor-review / council、自动回滚重做、org 图表 UI、评分权重。

## 1. 交付物

| 交付物 | 位置 | 说明 |
|---|---|---|
| org 校验 | `packages/core-contracts/validate-org.js`（新）；`validate.js` 级联并导出 `validateOrg` | `validateOrg(ir)`：roles / reportsTo（引用 + 成环）/ phases / judge / approvalPoints / rework / 节点角色归属 / 裁判独立；无 org 的 IR 返回 `present:false, ok:true` |
| 错误码 | `packages/core-contracts/errors.js` | 新增 `FORGE_E_ORG_INVALID`、`FORGE_E_ORG_ROLE_MISSING`、`FORGE_E_ORG_JUDGE_CONFLICT`（`producedBy:"validateOrg"`）；`test/validate.test.js` 的 knownProducers 加 `validateOrg` |
| IR Schema | `packages/core-contracts/ir.schema.json` | node 可选字段 `role`（string）、`isJudge`（boolean）；`org` 仍为可选对象（细校验在 validateOrg） |
| 模式构造 | `packages/forge-org/patterns.js`、`index.js`（新） | `ORG_PATTERNS`、`buildOrgPattern`、`applyOrgPattern`（flat / phased / pair）；纯函数、不改入参/不改契约哈希/manifest.version |
| org 状态助手 | `packages/forge-org/state.js`（新） | `createOrgState(org)`、`orgRoleForNode(state, node)` |
| 运行时集成 | `packages/forge-runtime/runtime.js`、`scheduler.js`、`index.js` | state.org 初始化；ctx.role；`requestRework / intervene / switchOrg`；合成 escalation human_gate（`resumeGate` 解除）；escalation 等待时阻断 completed / NO_PROGRESS（已有 human_gate 等待逻辑不变）；单例导出 |
| 包导出 / 版本 | `package.json` | `"./org": "./packages/forge-org/index.js"`；版本 `0.7.0`；files 加 `P3c-completion-report.md`；`test/dsh-plugin.test.js` 版本断言更新 |
| 测试 | `test/p3c.org.test.js`（11）；`test/validate.test.js` 小改 | 全套 **274 项：273 通过 + 1 既有沙箱跳过 + 0 失败**（P0 145 / P1 57 / P1.5 10 / P2 22 / P3a 20 / P3b 9 / P3c 11） |
| 文档 | `README.md` §15、`docs/P3c-org.md`、本报告 | org 结构、校验、模式表、API、返工升级、干预、验收对照、限制 |

**未改**：P0/P1/P1.5/P2/P3a/P3b 的既有功能逻辑（仅 validate.js 末尾级联 validateOrg、errors.js 加码、scheduler `complete` 增加 org escalation waiting 守卫、runtime 增补方法）；三模板与哈希、八方言、DSH 薄封装代码（仅版本断言）。

## 2. 对照主规范 §6.5 验收

| 验收项 | 状态 | 证据（`test/p3c.org.test.js`） |
|---|---|---|
| ① 无角色归属的节点在 import 时被拒 | ✅ | 用例 3：删除 node.role → validateIR 返回 `FORGE_E_ORG_ROLE_MISSING`；引用未声明角色 → 同码；无 org 的 IR 不受影响 |
| ② 裁判角色同时生产被拒 | ✅ | 用例 4：裁判角色拥有非 isJudge 节点（answer）→ `FORGE_E_ORG_JUDGE_CONFLICT`「同时负责生产节点」；另覆盖 isJudge 未标 / isJudge 归属错 / 裁判为汇报上级 / onlyRead=false |
| ③ 返工超限自动升级 human_gate | ✅ | 用例 9：第 1、2 次 `action:"rework"`（count1/2，remaining1/0）；第 3 次（maxTimes 默认 2）`action:"escalated"`，`escalation.status="waiting"`、eventId、question；`alreadyWaiting` 复用同一 gate；`resumeGate(eventId,data)` 解除并记录 resolution；进一步 step 完成。用例 10：autoRun 下图全部跑完仍保持 running，`resumeGate` 后才 completed |
| ④ org 切换不改变 flow IR rev | ✅ | 用例 5：applyOrgPattern 对 flat/phased/pair 均 contractHash 不变、manifest.version 不变、原 IR 字符串不变、模板 flow 哈希不变；用例 7：`switchOrg` 后原 IR/契约哈希/manifest 不变，state.org.definition 切换为新 org，非法新 org 被拒且状态不变 |
| ⑤ 干预被审计且可重放 | ✅ | 用例 6：reassign-role / force-phase / takeover 各写 interventions（seq 1,2,3）、发 3 次 `run/intervene`、ctx.role 跟随改派（builder）、失败干预不写审计、终态拒绝；checkpoint 保存后 `replay()` 的 state 含全部干预与改派/阶段，adapterCalls:0 |
| 附加：org 结构门禁 | ✅ | 用例 2：14 种非法结构均 `FORGE_E_ORG_INVALID` 并定位 path（roles 空/重复、reportsTo 不存在/成环、phases/ownerRoles/approvalPoints/rework 非法、phased 缺 phases、judge 引用不存在、pattern 非字符串等） |
| 附加：模式构造 | ✅ | 用例 1、5：三种模式 roles/phases/judge/approvalPoints/rework 形状；role 归属（flat 全 main；pair draft=reviewer 其余 main；phased user_input=explorer / draft=judge / answer=builder）；选项错误码（NEEDS_JUDGE / NODE_UNKNOWN / PATTERN_UNKNOWN / INVALID_OPTIONS） |
| 附加：无 org 兼容 | ✅ | 用例 1/3/6/11：无 org 的 IR validateIR 全过；无 state.org；requestRework/intervene 返回 ORG_NOT_PRESENT |
| 回归 | ✅ | 全套 274 项通过（273 通过 + 1 既有沙箱 skip）；P0/P1/P2/P3a/P3b 测试仅按预期更新版本断言及 validate 生产者登记 |

## 3. 实现选择与已知限制

1. **bridge 字段**：节点归属用 `node.role`（必填于有 org 时），裁判节点用 `isJudge:true`。Schema 新增这两个可选属性；org 细节校验在 `validateOrg`（比 JSON Schema 更精确的错误码/path）。
2. **org 不进 contractHash**：这保证「org 可换、flow 图不变」（验收 ④）。因此 `outputMapping` 进边界而 org 不进，是有意的边界划分。
3. **phased/pair 的强制结构**：pattern=phased 要求 phases 非空 + 合法 judge + rework；pattern=pair 要求 ≥2 角色 + 合法 judge；judge.onlyRead 必须为 true（缺失亦报 JUDGE_CONFLICT）。自定义 pattern 字符串只做非空校验，不强制模式结构。
4. **返工不自动回滚**：`requestRework` 做计数、记录 history、超限升级；`backTo` 仅作为返回字段/参考。真正的「回滚到检查点并重做」及「judge 节点输出自动触发返工」尚未实现（需宿主/适配器或后续规则调 `requestRework`）。
5. **升级 gate 为合成 human_gate**：不依赖 IR 中某个 human_gate 节点的入边；登记在同一个 `gateWaiters`，通过 `resumeGate(eventId,{...data})` 解除；`resolution=data` 仅记录，不自动改变图状态。`nodeId` 为 null（事件 `gate/resumed` nodeId:null）。普通 `resume()` 只恢复暂停，不解除；`stop` 会把 escalation 置 `cancelled`。
6. **干预范围**：`pause-branch`、真正的「人工接管执行」未实现；`takeover` 仅标记+审计。`switch-org` 用 `validateOrg({nodes: run.ir.nodes, org:newOrg})` 校验（节点静态 role 需存在于新 org.roles，否则 `ORG_INVALID`）；新 org 的 phases 与 currentPhase 不同时重置到第一个 phase；rework.maxTimes 同步为新值、计数保留。
7. **自动阶段推进 / approvalPoints 触发 / 角色工具隔离**未做：phases 的 entry/exit 只校验非空并作为声明；currentPhase 只由初始值或 force-phase 改变；approvalPoints 只校验。roles.tools / contextScope 不做权限隔离（governor 未接入）。
8. **未做模式**：editor-review、council（含 council-v1 权重公式、聚类投票、平票升级）未实现；org 图表 UI 未做。
9. **DSH 薄封装**未增加 org 工具；desktop profile 仍 link 当前目录，旧进程模块缓存不含 P3c（需新会话/重载后 `spinner_compile` 等可看到版本 0.7.0；工具行为不变）。
10. 其余未做同前：其余 17 模板、`bounds.retries` / `activeMs`、真实 contractTests、token 偏差实测、UI/画布。

## 4. 下一步

- org 剩余模式 `editor-review` / `council`（含权重公式 v1 与平票 human_gate）；返工自动回滚（结合检查点）与 judge 输出驱动 `requestRework`；阶段自动推进；org 图表 / 干预 UI；其余 17 模板、`bounds.retries` / `activeMs`、真实 contractTests / token 实测。
