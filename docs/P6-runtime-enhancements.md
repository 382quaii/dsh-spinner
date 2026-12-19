# P6 · runtime 增强（v0.14.0）

> 2026-12-19。在冻结前端（v0.13.1）后按用户指示先做 runtime 增强；本轮只改 `packages/forge-runtime` 与测试/文档，不动画布/设置页/IR 契约。

## 1. `bounds.retries` 自动重试

- **位置**：`node.bounds.retries`（首次尝试之外允许的重试次数，总尝试次数 = `retries + 1`）；`node.bounds.retryDelayMs`（可选，每次重试前等待毫秒，默认 0）。
- **适用范围（v0.14.1 修正）**：`bounds.retries` **默认只给程序节点**——由 `tool` / `http` / 自定义非 AI 适配器执行的节点（适配器 name 不是 subagent/llm/ai，且 node.impl 不是 subagent/llm、kind 不是 llm/subagent）。**AI 节点（subagent / llm）默认不自动重试**：AI 不会因为输出不理想而抛错，往往只是「将就着做完」，重试同一任务只会换一份将就的结果并重复烧 token；AI 的质量问题交给 org 层的独立评审 / 返工 / human_gate 处理（`requestRework` 等）。确需对 AI 做传输层重试（如上游 429 / 超时）时在节点上显式声明 `bounds.retryAi: true` 或 `node.retryPolicy: "always"`。
- **触发条件**：仅对适配器节点的**普通失败**与 **`TIMEOUT`**（`bounds.timeoutMs` 到期）生效（AI 节点需显式 `retryAi` 才进入此路径）。外部 `stop`/取消、预算耗尽（`budget-exhausted`）、`onError:"default"` + `defaultOutput` 降级（按成功处理）**不重试**。
- **语义**：
  - 每次尝试仍是 `node/started`（`attempt` = 节点累计 `ns.attempts`），每次失败后发 `node/retry`：`{nodeId, attempt, nextAttempt, retry, maxRetries, error, delayMs}`；`ns.state` 短暂为 `retrying`。
  - 重试在**同一个逻辑节点**内进行，`run.running` 保持占位（驱动循环不会误判完成）；每次尝试有新的取消 token / AbortSignal，`run.tokens` 指向最新 token。
  - `ns.attempts` 累计总尝试次数；`ns.retryCount` 为当前轮次已重试次数（新一轮 loop 迭代/`launchReady` 重新进入时清零）。`usage.total.calls` 每次实际调用 +1。
  - 重试耗尽后按原失败路径：`ns.state=failed`、`ns.error` 为最后一次错误、`failRun`（run failed，`error.code`/`nodeId` 保留）。
  - `retryDelayMs > 0` 时等待后若 run 已 stopped → 节点记 `cancelled`；已 `budget-exhausted` → 记 `failed`；暂停期间等待，resume 后继续。`finally` 按 token 身份清理 `run.running` / `run.tokens`，不会误删新尝试。
- **未改**：不重试系统节点（branch/join/loop/output/user_input）；`onError` 语义与 `defaultOutput` 不变；无指数退避（仅固定延迟）。

## 2. `activeMs` 活跃时长

- 状态新增 `pausedMs`（累计暂停时长，默认 0；仅 `pausedAt` 存在时）。`activeMs = (finishedAt ?? now) - startedAt - 暂停中已计入的时长`：
  - `pause(runId)`：记录 `pausedAt`；`state(runId).activeMs` 冻结在暂停时刻。
  - `resume(runId)`：把 `now - pausedAt` 累计进 `pausedMs`，清 `pausedAt`；之后 `activeMs` 继续累计。
  - `settleRun` / `budgetExceeded` / 暂停中 `stop`：先冻结（把当前暂停段计入 `pausedMs`）再写终态；终态后 `activeMs` 不再随墙钟变化。
  - `state(runId)` 返回实时 `activeMs`（只读克隆，不污染内部状态）；`checkpoint` 快照前刷新 `state.activeMs`；`checkpointStore` 中的快照同样带准确值。
- **wallMs 预算仍按墙钟**（含暂停时间）计算：`checkWallBudget` 不改；`activeMs` 是观测指标，不改变预算判定。`state.pausedAt` 暂停时为时间戳，恢复/结束后为 `null`。
- 与既有 `ctx.requestHumanGate` waiting 时间的关系：当前 `activeMs` 仅排除 `pause/resume` 的暂停段；等待 human_gate 仍计入活跃时长（后续可按需扩展）。

## 3. Worker 会话复用（P6 执行层预留）

- `createWorkerSessionPool({ create(key, node, ctx) })`：返回 `{ get(key,node,ctx), has, keys, size, delete, clear }`；同一个 key 只 `create` 一次（懒创建），`get` 返回同一会话对象；会话对象由调用方构造（通常包装一个 DSH subagent 会话/连续对话句柄）。
- `resolveWorkerSessionKey(node, ctx, sessionKey)`：优先 `sessionKey(node,ctx)` 回调，其次 `node.sessionKey` / `node.worker` / `node.params.sessionKey` / `node.params.worker` / `node.role`；都没有返回 `null`。
- `createSubagentAdapter({ run, cancel, name, sessions, sessionKey })` 新增可选 `sessions` / `sessionKey`，校验失败抛 TypeError（`sessions 需要是 ... 会话池`）。
  - 命中 key 时，适配器把 `{ ...ctx, workerKey: key, workerSession: sessions.get(key,node,ctx) }` 传给注入的 `run`，因此多个节点 / 重试可复用同一「工人」会话（builder / reviewer / researcher）。
  - 不传 `sessions` 时行为与 P2/P3 完全一致（ctx 不带新字段）。
  - 并发调用同一会话的串行化/排队与取消语义由会话实现（或上层调度）负责；本层只做 key→session 复用与身份透传；runtime 仍不自己调模型。
- 导出：`packages/forge-runtime/index.js` 增加 `createWorkerSessionPool`、`resolveWorkerSessionKey`。

## 4. 测试

新增 `test/p6.runtime-enhancements.test.js`（6 项）：
1. `bounds.retries`：失败两次后第三次成功；`attempts=3/retryCount=2`、3 次 `node/started`、2 次 `node/retry`、`delayMs/error.code` 正确、`usage.total.calls` 增加。
2. 重试用尽：`retries=1` → 总尝试 2 次、run failed、`error.code` 与最后一次消息正确、只发 1 次 `node/retry`。
3. 超时重试：首次永不 resolve → `TIMEOUT` → 第二次成功；外部 `stop` 不触发重试（调用次数仍为 1）。
4. `activeMs`：注时钟 1000→1100(pause)→1150(resume)→1170(completed)；暂停时 `activeMs=100`，完成后 `pausedMs=50 activeMs=120`，终态后再过 999ms 仍 120。
5. 暂停中停止：`activeMs` 冻结在 80，含暂停段 `pausedMs=1500`；暂停中 checkpoint 的 `activeMs=80`。
6. Worker 会话池：两节点同 `builder` 会话且重试复用同一对象、`lead` 单独；`delete/clear/size/keys`；`resolveWorkerSessionKey` 各来源与回调异常；旧用法不带新字段；非法 `sessions` 抛错。

全套：**307 项：306 通过 + 1 项既有沙箱用例跳过 + 0 失败**（其中 runtime 增强 7 项，含 v0.14.1 retry 策略测试）。

## 5. 仍未做

`contractTests` 的真实模型重跑（需要注入 runner 执行测试，属执行层下一项）、token 偏差实测、其余 17 个模板、跨轮 Worker 会话持久化/并发排队、暂停期间等待 human_gate 的 activeMs 扣除（当前只扣 pause/resume）。前端（画布/设置页）按用户决定暂缓。
