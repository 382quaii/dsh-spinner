# P2 · forge-runtime 设计与契约

- 版本：`0.4.0`（P0 + P1 + P1.5 + P2 runtime）
- 后续：P3a（`0.5.0`）加入 `outputMapping`（`mapping.js`）、完整 tool/http 适配器与超时语义修正；本文 §9 的对应限制已被 P3a 解除或部分解除，见 `docs/P3-align-adapters.md`。
- 日期：2026-12-18
- 依据：主规范 §4（runtime 职责边界、公开契约、调度语义、auto-wire、验收）/ §12 P2 行 / 计划 §9 的 P2 轮廓。
- 本轮只交付 **P2 的 runtime 子集**：调度器 + runState + auto-wire + `subagent` / `human_gate` 适配器 + 单环试跑与检查点 + 暂停/恢复/停止/单步/重放 + 预算。其余 5 种方言、自定义方言加载、org 层、tool/http 完整适配器、真实模型评测留待后续。
- 运行时**不调用模型、不起子进程、不联网**；节点执行交给注入的适配器（`subagent` 适配器把调用交给注入的 `run(node,input,ctx)`）。

## 1. 模块

| 文件 | 职责 |
|---|---|
| `packages/forge-runtime/index.js` | 统一导出 + 默认单例便捷函数；`createRuntime()` 返回独立实例 |
| `scheduler.js` | `next(state, ir)` 纯函数（就绪、并行集合、join 策略、分支信号、单环动作、阻断）；`nodeInputs`；`parseJoinStrategy`；`buildLoopInfo`；`sortedNodes / sortedEdges` |
| `runState.js` | `createInitialState`、`cloneState`、`resolveBudget`、`RuntimeError`、`TERMINAL_STATUSES / isTerminal` |
| `expr.js` | 受限条件表达式求值 `evaluateCondition(expression, scope)`（不 `eval` / 不 `Function`）：`true/false/null`、数字、字符串、标识符、点号取值、`=== !== == != >= <= > <`、`&& || !`、括号、数组字面量；其它一律视为未命中（`onMissing:"deny"` 语义） |
| `adapters.js` | 适配器契约、`normalizeAdapters`、`resolveAdapter`、`createSubagentAdapter`、`createToolAdapter`、`createHumanGateAdapter`、`recommendedAdapterKind`、`isSystemNode` |
| `autoWire.js` | `planWiring(ir, {adapters, concurrency})`、`autoWire(ir, {adapters})` |
| `runtime.js` | `createRuntime()` 与全部运行控制方法 |

导出子路径（`package.json`）：`dsh-spinner/runtime`（index）、`/runtime/scheduler`、`/runtime/runtime`、`/runtime/runState`、`/runtime/adapters`、`/runtime/autoWire`、`/runtime/expr`。

## 2. 公开 API（主规范 §4.2）

```js
const rt = createRuntime();            // 或 import { start, pause, ... } from "dsh-spinner/runtime"（默认单例）
const id = rt.start(ir, {
  adapters: [createSubagentAdapter({ run: async (node, input, ctx) => ({ ... }) })],
  input: { request: "..." },           // 给 impl=user_input 节点
  lease: { concurrency: 4, tokens: 100000, cost: 1, wallMs: 600000 },
  budget: { /* 同字段，覆盖 contract.budget */ },
  clock: () => Date.now(),             // 或 now: <ms>（可注入时钟，测试确定性）
  onEvent: (evt) => {},                // 见 §4
  checkpointStore: { save: async (snapshot) => {} },
  autoRun: true,                       // false 时由 step() 驱动
  requireWired: true                   // 默认：planWiring 不通过抛 UNWIRED_NODES
});
```

| API | 行为 |
|---|---|
| `start` | `validateIR` 失败抛 `RuntimeError`（`code` = 第一个 `FORGE_*`，`diagnostics` 全量）；`requireWired` 失败抛 `UNWIRED_NODES`（`wiringPlan`）；成功返回 `runId`，`autoRun` 默认在微任务里启动调度循环 |
| `pause(runId)` | 状态 `running → paused`；不再启动新节点；已运行适配器被允许完成；已处于非 running 返回 false |
| `resume(runId)` | 仅暂停态可恢复；恢复 ready set 的调度；返回 boolean |
| `step(runId)` | 自动推进禁用（`autoRun:false`）时使用：推进一个循环动作或一波就绪节点（受 `concurrency` 限制），等它们离开 running（human_gate 进入 waiting 也算本波结束），再做一次收尾判定；返回状态拷贝 |
| `stop(runId, {reason})` | 向运行中适配器发 `token.cancel()`（AbortSignal abort + 适配器 `cancel` + gate reject）；idle→`skipped`；终态 `stopped`（幂等） |
| `state(runId)` | 状态深拷贝 |
| `checkpoint(runId, reason="manual")` | 立即保存检查点（返回 snapshot；写入失败 → `failed / CHECKPOINT_FAILED`） |
| `resumeGate(runId, {eventId, data})` | 与 `resume` 不同：恢复等待中的人工/外部节点并注入 `data`（成为该节点输出）。找不到 → `{ok:false, error:{code:"GATE_NOT_FOUND"}}`；缺 eventId → `GATE_EVENT_REQUIRED` |
| `replay(runId, {toNode?})` | 从内存检查点做只读重放：`state` 副本 + `next` 计划；返回 `adapterCalls:0, sideEffects:0`；不调适配器、不写检查点、不发事件、不改当前 run |
| `getRunSnapshot(runId)` / `listRuns()` | 观测用：状态、事件、检查点索引 |

`RuntimeError.code` 可能值：`RUN_NOT_FOUND`、`RUN_DRIVING`、`RUN_BUSY`、`UNWIRED_NODES`、`FORGE_E_*`（IR 校验）、运行中的 `ADAPTER_NOT_FOUND` / `ADAPTER_FAILED` / `TIMEOUT` / `BRANCH_NO_MATCH` / `LOOP_MAX_ITERATIONS` / `NO_PROGRESS` / `CHECKPOINT_FAILED` / `UNSUPPORTED_SYSTEM_NODE` 等（运行失败记录在 `state.error`，不向调用方抛出）。

## 3. 状态形状（可 JSON 序列化）

```jsonc
{
  "runId": "run-...",
  "formatVersion": 1,
  "status": "running",            // running | paused | completed | failed | stopped | budget-exhausted
  "startedAt": 0, "finishedAt": null, "activeMs": 0,
  "nodes": {
    "draft": { "state": "completed", "attempts": 1, "startedAt": 0, "finishedAt": 0,
               "inputs": { "topic": "..." }, "output": { "text": "..." },
               // 可选：error{code,message}、fallback:true、selectedPort（branch）、gate{eventId,question,maxAsks?,requiredParams?,resumeSchema?,input}
               // 节点状态：idle | running | waiting | completed | failed | cancelled | skipped
             }
  },
  "loops": { "loop_main": { "phase": "running|done", "iteration": 2, "entry": {"seed":"..."}, "bodyValue": "...", "startedAt": 0 } },
  "usage": { "total": { "tokens": 0, "cost": 0, "calls": 0 }, "loops": { "loop.revise": { "tokens": 0, "cost": 0, "calls": 0 } } },
  "budget": { "tokens": 50000, "cost": 0, "wallMs": 600000, "concurrency": 4 },
  "iteration": 3,                 // 全局 loop-start/loop-next 计数
  "reason": null, "error": null   // error: {code, message, resource?, nodeId?, loopId?}
}
```

终态时仍为 `idle` 的节点统一记 `skipped`。`usage.total.calls` 在每次适配器真正被调用时 +1；`ctx.consume({tokens,cost})` 只累加 tokens / cost（显式传 `calls` 时也累加）。

## 4. 事件（`onEvent`）

`run/started`、`run/paused`、`run/resumed`、`run/finished`、`node/started`、`node/finished`、`node/failed`、`node/cancelled`、`node/waiting`、`gate/resumed`、`loop/iteration`、`loop/finished`、`budget/exhausted`、`checkpoint/saved`。每个事件带 `{type, runId, at}`，节点类带 `nodeId`，循环类带 `loopId/iteration`。监听器抛错被吞掉，不影响调度。

## 5. 调度语义

- **纯函数**：`next(state, ir)` 节点按 id 升序、边按规范化 key 升序；同一 state/IR 恒等，打乱数组顺序结果相同；不写 state/ir、不读时钟（测试断言）。
- **就绪**：普通节点（atom / human_gate / branch）要求所有非回边入边都 active（`AND`）；`branch` 按 `cases` 顺序求值（首个为真），无命中走 `elsePort`，都没有 → 运行期 `BRANCH_NO_MATCH`；`branch` 只让选中端口有信号，未选端口 inactive；控制边向下游传 `true`。被 inactive 入边卡住的普通节点/`all` join 进入 `blocked`。
- **join**：`all` = 全部入边 active；`any` = 至少 1 路 active；`quorum(n)`/`nth(n)` = 至少 n 路 active；`nth` 视作 quorum(1)；声明位置：`node.join.strategy` → `node.strategy` → `ir.joins[]` 条目（`node` 或 `id` 匹配）→ 默认 `all`。`any`/quorum 只看已 active 的入边，未到的入边不参与值；`all` 的任一 inactive 入边使其 blocked。
- **并行**：drive 每轮取 `ready.slice(0, concurrency - running.size)` 启动；超出的 ready 留在集合中，完成一个补一个，不丢弃。`next().ready` 始终是「当前可激活的全集」（不是截断后）。
- **循环**：见 README §12.3。要点：`loop-start →（body 执行）→ back-edge 反馈 → termination 为真 ? loop-finish : iteration>=maxIterations ? failed(LOOP_MAX_ITERATIONS) : loop-next`。`loop-start` 与每个 `loop-next` 都先落检查点（`reason:"loop-round"`）再执行 body；写检查点失败立即中止（不执行 body）。`loop-next` 重置 body 节点为 idle（清 output/selectedPort/error/timestamps，保留 attempts 累计）；`entry` 保留。终止求值作用域：`{...entry, ...feedback 对象字段, feedback, iteration}`。
- **循环输出**：按 loop 节点 `schema.output.properties`：`body` = bodyValue；其它端口取 feedback 同名字段；feedback 无同名字段时回退 `done/text/result/value/merged/answer` → 标量 feedback → entry 第一个值；没有输出属性时 `{done: 回退值}`。
- **终止判定**：`status=running && ready=[] && loopActions=[] && running=[] && waiting=[] && 无 running 的 loop && 至少一个 output 节点 completed` → `complete`；drive 据此 `completed`。没有可推进项且没有等待 gate → `failed / NO_PROGRESS`。
- **死锁**：静态死锁由 `validateIR` 在 `start` 前拒绝（`FORGE_E_DEADLOCK`，`start` 抛 `RuntimeError` 带 diagnostics）；运行期不会进入死锁等待（无进展即 `NO_PROGRESS` 失败）。

## 6. 适配器契约

```ts
{
  name?: string,
  canHandle(node): boolean,
  execute(node, input, ctx): output | Promise<output>,   // output 为对象；标量包成 {value}
  cancel?(token, ctx): void                               // stop / 预算耗尽 / 超时触发
}
```

- 顺序解析：`adapters` 数组中第一个 `canHandle(node) === true` 的适配器；内置 `human_gate` 适配器总是追加在用户适配器之后（用户可提供自己的 human_gate 适配器覆盖）。
- `ctx`：`{runId, nodeId, token, signal: AbortSignal, state(): 状态副本, consume({tokens?,cost?,calls?}): boolean, requestHumanGate(node, input): Promise, emit(evt)}`。
- `token`：`{runId, nodeId, cancelled, cancelReason, signal, cancel(reason)}`。`ctx.consume` 返回 `false` 表示已触发预算耗尽（状态已转 `budget-exhausted`，后续返回的 output 不会记成功）。
- `bounds.timeoutMs` → `TIMEOUT`；`bounds.retries` **未实现**。
- 失败与 `onError:"default"`：有 `defaultOutput` 时降级为 `completed + fallback:true`（error 保留），否则节点 `failed`、run `failed`。
- `human_gate`：节点 `waiting`，`nodes[id].gate` 带 `eventId/question/maxAsks/requiredParams/resumeSchema/input`；`resumeGate(runId,{eventId,data})` 注入输出。等待期间 `pause` 仍生效（gate 恢复只完成该节点，不启动后继）；`resume` 后继续。`maxAsks` 等参数只做展示，打断/追问次数计数由宿主/后续实现负责。

## 7. 预算与检查点

- `options.budget` 与 `options.lease` 都可覆盖 `contract.budget`（优先级：`budget` > `lease` > 契约）；`concurrency` 同样（默认 4）。
- 总预算 `tokens / cost / wallMs`：`consume` 后超额 → `budget-exhausted`（`resource: "tokens" | "cost"`）；每轮调度前检查 wall 时钟（`>= wallMs` → `"wallMs"`）；超额后取消运行中适配器（token.cancel），超限节点不记成功，未启动节点 `skipped`。已完成的节点不追溯回写。
- 循环独立预算 `loops[i].budget.tokens / cost / wallMs` 单独记账在 `usage.loops[loop.id]`，超限时 `resource: "loop-tokens" | "loop-cost" | "loop-wallMs"`；不误记到总预算。
- 检查点：`{schemaVersion:1, runId, seq, reason, nodeId?, createdAt, state}`（state 是 clone）；保存顺序：先 `checkpointStore.save(snapshot)` 成功，再进内存列表并发 `checkpoint/saved`；失败 → `CHECKPOINT_FAILED` 中止。
- `replay(runId,{toNode?})`：默认最新检查点；`toNode` 给定时取最早一个该节点为 idle 的检查点（找不到则取第一个）。**只做规则与投影**；恢复/继续执行不在 P2 replay 范围（它在 P3 路由图里）。

## 8. auto-wire

`planWiring` 输出见 README §12.6。本轮未做「一键恢复到 auto 之前」（restore）与 UI；`audit` 记录了自动填充动作，调用方可用原始 IR 副本还原。`candidates` 只做端口名同名匹配，不做类型推导；`conflicts` 不自动选择。类型不匹配 / 必填输入缺来源的严格校验未接线扩展未做（只对完全无来源的孤立节点记 unwired）。

`runtime.start` 的 `requireWired` 使用 `planWiring(ir, { adapters: 运行时的适配器数组 })`；未接线抛 `UNWIRED_NODES`。

## 9. 已知限制（P2 子集边界）

1. **不调用模型**：`subagent` 适配器只调用注入的 `run`；`tool` / `http` 适配器只提供工厂接口（`createToolAdapter` 最小占位），没有完整的工具/HTTP 适配器。
2. **P2 仅单环**：一个环一个控制器；不支持嵌套环、跨迭代预算以外的环并发、`loops[i].termination` 的模板/函数形式（只求值表达式字符串）。
3. **join 输出最小语义**：按输出 schema 同名端口取值；单输出端口取唯一输入值；否则把输入对象并入输出。模板中端口名与输出字段名不一致的 join（如 research-brief 的 `clean_gate.merged → combined`、`review_join.clean_signal → review_note`）输出值可能是 `undefined` 或布尔控制值——不影响调度与完成，但语义不完整；属 P1 模板与运行时输出映射的待对齐项（见本报告已知问题）。
4. **replay 只读**：只从内存检查点做状态/计划投影，不做「从检查点恢复执行」；检查点只通过 `checkpointStore.save` 写出，没有内建磁盘存储/加载器。
5. **未接线严格性**：`planWiring` 只把「无可处理适配器 / 完全无入边的非系统节点」记 unwired；对于有部分入边但缺少某些端口来源的节点不阻断，只进入 `candidates`；没有类型检查。
6. **重试 / 超时后的重试策略**未实现（`bounds.retries` 忽略）；`activeMs` 目前未累计（字段保留为 0）。
7. **org 层、其余 5 方言与自定义方言加载、真实 contractTests 重跑、token 偏差实测、UI/画布**均未做。
8. `step` 用 1ms 轮询等待本波节点离开 running；不适用于需要人工 gate 的长等待（它会在 waiting 时及时返回）。

## 10. 与验收（§4.6）的对照

见 `P2-completion-report.md` §2（逐条证据）。
