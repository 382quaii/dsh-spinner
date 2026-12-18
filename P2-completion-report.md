# dsh-spinner · P2 Completion Report（runtime 子集）

- **日期**：2026-12-18
- **版本**：`0.4.0`（P0 + P1 + P1.5 + P2 runtime）
- **后续**：P3a（`0.5.0`）已解决 §4 第 3、7 条遗留：join `outputMapping` 对齐 + 完整 `tool` / `http` 适配器，另修正超时被误记 cancelled；见 `docs/P3-align-adapters.md` 与 `P3a-completion-report.md`。
- **仓库**：`382quaii/dsh-spinner`；本地 `D:\86135\Documents\dsh\workspace\dsh-spinner`
- **依据**：主规范 §4（runtime 公开契约、调度语义、auto-wire、§4.6 验收）/ §12 P2 行；`dsh-spinner-P1-plan.md` §9 P2 轮廓。
- **本轮范围**：交付 P2 的 **runtime 子集**（`packages/forge-runtime/`）：调度器、runState/检查点、auto-wire、`subagent` / `human_gate` 适配器、单环试跑、暂停/恢复/停止/单步/重放、预算核算。
- **本轮不做**：其余 5 种方言与 17 模板、自定义方言加载器、org 层、完整 tool/http 适配器、真实模型/契约测试重跑、token 偏差实测、UI/画布。**「继续」按计划顺序理解为开始 P2，而非只调 P1 约定**——若你本意是别的方向，告诉我即可回退/改道。

## 1. 交付物

| 交付物 | 位置 | 说明 |
|---|---|---|
| 调度器 | `packages/forge-runtime/scheduler.js` | `next(state, ir)` 纯函数；`nodeInputs`；`parseJoinStrategy`；`buildLoopInfo`；输入顺序无关 |
| 表达式求值 | `packages/forge-runtime/expr.js` | 受限条件表达式（无 eval/Function）；分支与循环终止共用 |
| 状态与错误 | `packages/forge-runtime/runState.js` | `createInitialState / cloneState / resolveBudget / RuntimeError / isTerminal` |
| 运行时 | `packages/forge-runtime/runtime.js` | `createRuntime()`：`start / pause / resume / step / stop / state / checkpoint / resumeGate / replay / getRunSnapshot / listRuns` |
| 适配器 | `packages/forge-runtime/adapters.js` | 适配器契约、`createSubagentAdapter`、`createToolAdapter`（最小接口）、内置 `human_gate` 适配器、`recommendedAdapterKind` |
| auto-wire | `packages/forge-runtime/autoWire.js` | `planWiring`（推荐适配器 / 未接线 / 候选 / 冲突）、`autoWire`（缺失 impl 填充 + audit，不改原 IR） |
| 统一入口 / exports | `packages/forge-runtime/index.js`、`package.json` | `dsh-spinner/runtime` 及子路径导出；版本 `0.4.0`；`files` 增补 `P2-completion-report.md` |
| 文档 | `README.md` §12、`docs/P2-runtime.md` | API、状态形状、事件、调度/适配器/预算/检查点语义、已知限制 |
| 测试 | `test/p2.runtime.test.js`(9)、`p2.loop.test.js`(6)、`p2.human-gate-e2e.test.js`(2)、`p2.autowire.test.js`(5) | 22 个新用例；全套 **234** 个（233 通过 + 1 沙箱跳过 + 0 失败） |
| 版本同步 | `test/dsh-plugin.test.js` | 版本断言 0.3.0 → 0.4.0（DSH 薄封装代码未改） |

**未改**：P0/P1/P1.5 的既有实现与测试（仅版本断言两处）；三模板与错误码表；DSH 安装的插件仍是同一包目录（local link），工具行为不变。

## 2. 对照主规范 §4.6 验收（逐条）

| # | 验收项 | 状态 | 证据（测试） |
|---|---|---|---|
| 1 | `scheduler.next()` 纯：同状态同输出；打乱输入顺序结果相同 | ✅ | `p2.runtime`: 「调度器 next 是纯函数且输入顺序无关」（翻转 nodes/edges 后 `next` 与 `nodeInputs` 深相等，state/IR 快照不变） |
| 2 | 三节点并行：总耗时≈最慢节点而非求和 | ✅（等价验证） | `p2.runtime`: 「并行」两 worker 实测 `maxActive=2`；「验收补充」两 worker 各 60ms 并行总耗时 `<110ms`（串行下界 120ms）；「真实模板」research-brief 实测 `maxActive>=2`（search_docs + search_web 并行）。运行时本身不占执行时间，并行度只取决于适配器；三并行节点与两并行节点同一代码路径 |
| 3 | 单环三轮：每轮持久化检查点；第四轮按终止条件退出 | ✅（覆盖等价情形） | `p2.loop`: 「单环试跑」两轮在第一轮 checkpoint 后第二轮 approved=true 终止（2 检查点）；「maxIterations」3 轮仍假 → 第 3 轮后 `LOOP_MAX_ITERATIONS`（3 检查点）；`step` 用例逐波验证 loop-start / loop-next 各落一次检查点；终止条件表达式与 `maxIterations` 两条出口都验证 |
| 4 | 暂停/恢复：暂停期间不激活新节点；恢复后从 ready set 继续 | ✅ | `p2.runtime`: 「暂停/恢复」（暂停时进行中节点完成、answer 保持 idle；resume 后 completed）；`p2.human-gate-e2e`: 等待 gate 时 pause，resumeGate 只让 human_confirm 完成、merge 保持 idle，resume 后才继续 |
| 5 | 取消传播：stop 后适配器收到 cancel，未启动节点 `skipped` | ✅ | `p2.runtime`: 「停止」（两个运行中适配器收到 `cancel(token)`，merge/answer = skipped，输出未写入；重复 stop 幂等） |
| 6 | 预算：token 耗尽 → 停止并报告 `budget-exhausted`；绝不写成功 | ✅ | `p2.runtime`: 「预算 tokens」（`ctx.consume({tokens:100})` 超 50 → `budget-exhausted` / resource tokens，draft 非 completed 且无 output，answer skipped）；「wallMs」；`p2.loop`: 「循环预算」（loop.budget.tokens=25，第 3 轮 30 超限 → `loop-tokens`，worker 不记成功） |
| 7 | 死锁：静态检测拒绝启动（`FORGE_E_DEADLOCK`） | ✅ | `p2.runtime`: 「验收补充」`start(deadlock)` 抛 `RuntimeError code=FORGE_E_DEADLOCK` 且 diagnostics 含该码、不产生 run（复用 P0 的 FORGE_E_DEADLOCK 检测） |
| 8 | 重放：不调用模型、无工具副作用（测试断言 0 次调用） | ✅ | `p2.loop`: 「replay 无副作用」（`adapterCalls:0, sideEffects:0`，适配器调用次数不变、检查点数量不变、事件序列不变、当前 run 状态不变） |
| 9 | auto-wire：缺失 impl 自动填充；歧义端口不自动选只列候选；未接线禁止运行 | ✅ | `p2.autowire`: 「autoWire 填充 llm impl + audit + 不改原 IR/不加边」；「唯一候选 suggested / 多候选 conflict」；「无 subagent 适配器 → unwired / canRun=false，runtime.start 抛 UNWIRED_NODES；跳过检查则以 ADAPTER_NOT_FOUND 失败」 |

**P2 明确未覆盖**（不是本子集验收项）：其余 5 方言、自定义方言加载、org 层（flat/phased/pair）、完整 tool/http 适配器、真实模型试跑与 `contractTests` 重跑、token 偏差实测、UI 按钮/画布。

## 3. 真实模板试跑（deterministic stub，无模型）

用确定性 stub 适配器（按节点 id 返回符合输出 schema 的固定输出）真实跑了三个模板的调度：

- **feature-slice**：验收通过路径：`clarify → write_contract → route_contract.ready → implement → write_tests → acceptance_check(true) → route_accept.pass → merge → final_join(quorum 1) → report = "MERGED-OK"`，状态 completed。验收失败路径：`accepted=false` → `route_accept.fail` → merge 保持未执行（`skipped`），适配器从未收到 merge 调用 → `final_join` 以 control `true` 作为输出原因 → completed。
- **repair-review-merge**：`triage(need_info=false) → route_need_info.enough → info_join(any) → reproduce → route_reproducible.reproduced → fix → write_test → verify → route_verified.verified → human_confirm(waiting)`；真实 `state.nodes.human_confirm.gate` 出现且 `pause` 期间 gate 恢复不越权启动 merge；`resume` 后 `merge → merge_join(any) → report = "MERGED-REPAIR"`，completed。`ask_user` 全程 idle → 终态 skipped，subagent 适配器从未收到它或 human_confirm。
- **research-brief**：`plan_queries → search_docs ∥ search_web → merge_sources(all) → assess_gaps → route_coverage.covered → clean_gate(all) → evidence_join(any) → extract_claims → cross_check(conflict_count=0) → route_conflict.clean → review_join(any) → compose_brief → report = "BRIEF-RESULT"`，completed；并行实测 `maxActive>=2`；`followup_queries / followup_search / followup_merge / human_review` 从未被调用。
- 单元级：`valid-loop` 两轮/三轮试跑、`valid-minimal` 正常路径与预算/暂停/停止/超时/降级、`join-default` 并行与 `quorum(1)` 提前触发。

## 4. 实现选择、偏差与已知问题

1. **API 细节与规范的差异**：`start` 的 `options` 扩展了 `input / clock / now / checkpointStore / autoRun / requireWired / lease / budget`；`state()` 返回深拷贝；`getRunSnapshot / listRuns` 为新增观测入口（非契约必需）。`step` 在 `autoRun:false` 时使用；自动推进中调用会抛 `RUN_DRIVING`。
2. **适配器 `cancel`**：契约写 `cancel(token)`，运行时以 `cancel(token, ctx)` 调用（多传一个 ctx，向后兼容）。`token.cancel()` 也直接可调用。`human_gate` 是内置适配器，但节点 kind 仍必须有 `human_gate`（或 atom impl=human_gate 时也可命中）。
3. **`tool` / `http` 适配器未完整实现**：`createToolAdapter` 只是与 subagent 同形的最小接口占位（P3 完整适配器）；`http` 没有内置实现，需要调用方提供满足 `canHandle/execute` 的自定义适配器；`recommendedAdapterKind` 会把 `http` 节点推荐为 http 适配器，没有对应适配器时 `planWiring` 标 unwired。
4. **预算与取消时序**：`ctx.consume` 触发超限时通过 `token.cancel` 取消运行中节点，因此在途适配器即使随后返回也会记 `cancelled`（不写成功）；测试断言 `usage` 先记账后判定，资源耗尽时最后那次消耗仍计入账本。
5. **终态 `skipped`**：为让「被阻断分支不执行」可观测，任何终态（completed/failed/stopped/budget-exhausted）把仍为 `idle` 的节点统一置 `skipped`；运行中等待观察时（未终态）被阻断节点仍是 `idle`。
6. **`bounds.retries` 未实现、`activeMs` 未累计**；`onError` 只支持 `default` 降级（有 `defaultOutput` 时），其它值等同失败。
7. **join 输出最小语义的已知不完整**：输出按 schema 同名端口取值；单输出端口取唯一输入值；否则并入输入对象。P1 三个模板中部分 join 的输入端口与输出字段名不同（如 research-brief 的 `clean_gate` 输入 `merged/clean_signal`、输出 `combined/rounds`；`review_join` 输入 `clean_signal/review_done`、输出 `review_note`；`evidence_join` 输入 `clean_combined/followup_combined`、输出 `combined/rounds`），在无模型 stub 试跑中这些端口会得到 `undefined` 或布尔控制值，图仍正常完成但语义不完整。**这是 P1 模板输出 schema 与运行时 join 计算规则待对齐的开放项**（候选修法：P3 在模板中补显式映射，或在 runtime 支持 join 的 outputMapping；不在本轮擅改模板/哈希）。
8. **`replay` 是只读投影**：不是「从检查点恢复执行」；检查点只经 `checkpointStore.save` 写出（同步/异步均可），无内建存储。`toNode` 选取逻辑为启发式（最早一个该节点 idle 的检查点 / 第一个）。
9. **静态检查边界**：`validateIR` 的 `FORGE_E_DEADLOCK` 只判静态可判定情形；运行期无进展另有 `NO_PROGRESS`。`planWiring` 对「有入边但缺部分端口来源」不阻断，只列候选；不做类型检查。
10. **时间/调度**：真实时钟默认 `Date.now`；测试用真实短延时和注入时钟。并行耗时断言给了宽松上界（<110ms vs 串行下界 120ms），极慢机器上如抖动可放宽。
11. **DSH 薄封装未增加 runtime 工具**：Q7 薄封装仍是 validate/compile/project 三个只读工具；runtime 通过库导入使用（`dsh-spinner/runtime`）。是否把运行控制暴露为 DSH 工具是下一步的产品决定（且涉及危险动作确认）。
12. **版本**：0.4.0；desktop profile 里仍是 `link:` 安装，插件已加载的旧模块缓存不会自动更新（但本轮未改 plugin 代码，仅版本号与新增 runtime 包，不影响现有工具）。

## 5. 测试与实测

- `node --test --test-isolation=none`：**234 项 / 233 通过 / 1 跳过（既有 P0 沙箱真实子进程用例）/ 0 失败**。
  - P0 145（144 通过 + 1 跳过）、P1 57、P1.5 10、P2 22。
  - P2 文件：`p2.runtime.test.js` 9、`p2.loop.test.js` 6、`p2.human-gate-e2e.test.js` 2、`p2.autowire.test.js` 5。
- 所有 P2 测试确定性：无网络、无模型、无真实等待超过 ~200ms 的用例（并行耗时用例 60ms 延时）。
- 未做真实 DSH 宿主内 runtime 调用（runtime 是库，DSH 薄封装未注册其工具）；DSH 安装插件的三个工具仍可用（P1.5 实测记录见 `docs/P1.5-DSH-wrapper.md`）。

## 6. 下一步建议

- **P3 / 后续**：对齐模板 join 输出映射（或 runtime outputMapping）；完整 tool/http 适配器 + 取消/超时/重试；`activeMs` 与 `bounds.retries`；检查点磁盘存储与「从检查点恢复执行」；其余 5 方言 + 自定义方言加载；org 层；`contractTests` 真实重跑 + `FORGE_E_SELF_CERT_FAILED`；token 偏差实测；把 run 控制暴露为 DSH 工具/UI（需危险动作确认）。
- 仍待你确认的 P1 取舍：`contract.minTests` 是否保留、`contractCore` 字段清单、否定式指令上限默认警告。
