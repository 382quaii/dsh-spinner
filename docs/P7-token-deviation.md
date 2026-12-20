# P7 · A2（v0.16.0）· token 估算 vs 实际 usage 偏差实测

目标（路线图 A2）：采集「估算 token vs 实际 usage」，按模板 / 方言 / 节点输出偏差报告；≤20% 口径可计算；用假 usage 单测，不把真实模型调用引入单测。

## 1. 口径

- **估算侧**：默认取编译器为该 IR 生成的节点级 prompt 估算 `compile(ir, dialect).nodes[].tokenEstimate` 与总 `tokenEstimate`（P1 的确定性估算器 `estimateTokens`，≈ chars/4 等规则）。也可用 `tokenDeviation.estimates` 显式覆盖（只读视图/实验/单测用），按节点给数。
- **实际侧**：适配器通过既有 `ctx.consume({ tokens, promptTokens?, completionTokens?, calls?, cost? })` 上报；runtime 在 `state.usage.nodes[nodeId]` 按节点聚合 `{tokens,cost,calls,promptTokens,completionTokens,hasPromptTokens}`（`state.usage.total / loops` 仍保留原语义）。
- **比较**：
  - `deviation = (actual - estimated) / estimated`；`absDeviation = |deviation|`。
  - `withinTarget = absDeviation <= targetTolerance + 1e-9`（默认 0.2，恰好 20% 算达标）。
  - **优先 prompt 口径**：节点有 `promptTokens`（>0 且 `hasPromptTokens`）时 `basis:"prompt"`、`actualComparedTokens = actualPromptTokens`；否则退回 `tokens` 总量 `basis:"total"`；聚合里两者混合 `basis:"mixed"`。
  - 只有「有估算 + 有实际用量（>0）且估算 > 0」的节点才参与偏差计算；估算分母缺失或实际为 0 的节点 `comparable:false`，如实列出但不混入。
- **状态**：`disabled`（`tokenDeviation:false`）/ `unavailable`（估算不可得，如未知方言编译失败）/ `no-usage`（有估算但没有可比用量）/ `measured`（至少一个可比节点）。
- **不改变运行时行为**：不因偏差阻断/返工（Sprint B 才讨论）；只记录，不做真实模型调用。

## 2. 选项（`tokenDeviation`）

`start(ir, { tokenDeviation?: false | { enabled?, dialect?, target?, estimates?, total? } })`

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | true | `tokenDeviation:false` 关闭 |
| `dialect` | `"deepseek"` | 估算用哪个编译方言语（应选实际执行使用的方言） |
| `target` | `0.2` | 目标偏差阈值（`>=0` 的有限数字） |
| `estimates` | null | `{nodeId: number>=0}` 显式节点估算；覆盖编译估算 |
| `total` | 估算节点之和 | 显式总估算（可选） |

非法（非对象真值、空方言、负 target、非有限数、负/非数字估算、数组估算、total<=0）→ `TypeError`。

## 3. 模块 `packages/forge-runtime/tokenDeviation.js`

导出（并经 `packages/forge-runtime/index.js` 再导出）：

- `normalizeTokenDeviationOptions(options)`
- `resolveTokenEstimates(ir, options)` → `{ok:true, source:"compiler"|"provided", dialect, nodes:{nodeId:estimatedPromptTokens}, total, estimator:{id,version?}}` 或 `{ok:false, error:{code:"TOKEN_DEVIATION_DISABLED"|"TOKEN_ESTIMATE_COMPILE_FAILED"|"TOKEN_ESTIMATE_COMPILER_ERROR", message,...}}`
- `buildTokenDeviationReport({enabled?, templateId?, dialect?, targetTolerance?, estimates, usageNodes})` → 报告：
  ```json
  {
    "enabled": true, "status": "measured", "info": "…",
    "templateId": "tpl.feature-slice", "dialect": "deepseek", "targetTolerance": 0.2,
    "estimateSource": "compiler", "estimatedTotalTokens": 2503,
    "totals": { "estimatedTokens": 300, "actualTokens": 420, "comparableNodes": 2,
                "deviation": 0.4, "absDeviation": 0.4, "withinTarget": false, "basis": "mixed",
                "nodesWithEstimate": 6, "nodesWithUsage": 2, "nodesSkipped": 1 },
    "nodes": [ { "id": "clarify", "hasEstimate": true, "hasUsage": true,
                 "estimatedPromptTokens": 100, "actualPromptTokens": 120, "actualTotalTokens": 150,
                 "actualComparedTokens": 120, "basis": "prompt", "comparable": true,
                 "deviation": 0.2, "absDeviation": 0.2, "withinTarget": true, "calls": 1 } ],
    "byTemplate": { "<templateId>": {…同 totals 结构…} },
    "byDialect": { "deepseek": {…} },
    "error": null
  }
  ```
- `aggregateTokenDeviation(reports[])` → 跨 run 汇总 `{runs, info, targetTolerance, totals, byTemplate, byDialect, nodes}`；只统计 `status:"measured"` 的报告；`nodes[id]` 跨 run 合并同 id 节点（estimated/actual/comparableNodes/deviation/absDeviation/withinTarget）。
- 常量 `TOKEN_DEVIATION_TARGET = 0.2`、`TOKEN_DEVIATION_INFO`（口径说明，不宣称已验证真实模型误差）。

## 4. Runtime 集成

- `start()` 计算估算并在 state 写入初始 `state.tokenDeviation`（通常 `no-usage`；`unavailable`/`disabled` 如实）。
- `ctx.consume(usage)` 更新 `state.usage.nodes[nodeId]`（tokens/cost/calls 累加；`promptTokens`/`completionTokens` 若为 >=0 有限数字则累加并置 `hasPromptTokens`），随后重算 `state.tokenDeviation`。多次 consume 累加到同一节点。
- 报告随 `state(id)` / `getRunSnapshot()` 可直接读取；不影响事件、调度、预算与完成状态。
- `usage.nodes` 是新增字段；旧检查点缺该字段时 `consume` 会按需创建。

## 5. 单测（`test/p7.token-deviation.test.js`，9 项）

选项归一/禁用/非法；编译估算（feature-slice deepseek total 2503、clarify 160、write_contract 180、implement 161，换 claude 方言）与显式 estimates 覆盖/自定义方言不可用；偏差口径（prompt 优先、无 prompt 退回 total、20% 恰好边界、±21% 出界）；不可比/无 usage/未声明估算/编译器不可用/disabled 状态；跨 run 汇总按模板/方言/节点；runtime 三种路径（prompt 口径、total 退回 + 多次 consume 累加、disabled/非法选项/初始 no-usage + compiler 默认估算 + unavailable）；全部使用假 usage，无真实模型调用。

全套 **326 项：325 通过 + 1 项既有沙箱跳过 + 0 失败**。

## 6. 边界与后续

- 真实偏差数值需要真实适配器上报 `usage.promptTokens`（或 `tokens`）后由运行方调用 `aggregateTokenDeviation([...state(id).tokenDeviation])` 观测；本包不内置任何模型调用。
- 估算器本身未改（仍 P1 规则）；若实测偏差超 20%，后续可调 `estimateTokens` 或按方言校准。默认阈值按草稿 D2。
