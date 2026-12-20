# P7 · A1：contractTests 真实重跑（可注入 runner，结果入 runState / 事件审计）

- 日期：2026-12-20
- 版本：`0.15.0`
- 范围：把 P1 只做「声明 + 本地确定性检查」的 `contract.contractTests` 接入真实执行管线，并接到运行时启动前的前置门禁。**不改前端/画布；不引入真实模型调用；不新增依赖**。

## 1. 新增模块 `packages/forge-runtime/contractTests.js`

从 `packages/forge-runtime/index.js`（也是包导出 `dsh-spinner/runtime`）导出：

- `CONTRACT_TESTS_POLICIES = ["record", "fail"]`
- `DEFAULT_CONTRACT_TEST_TIMEOUT_MS = 5000`
- `CONTRACT_TEST_ERROR_CODES`（见下）
- `collectContractTests(ir)`：读取 `ir.contract.contractTests`（数组）；没有则 `[]`。
- `normalizeContractTestsOptions(options)`：把 `undefined/false/true/{...}` 归一为
  `{ enabled: boolean, runner: null|function|{name?,run|execute}, runnerName: string, timeoutMs: number, policy: "record"|"fail" }`。
  非法 `policy` / `timeoutMs` / `runner` 抛 `TypeError`（配置错误在 start 处快速失败，不静默放过）。
  * 默认 `enabled: true`（有声明的 contractTests 即前置执行）；`contractTests: false` 或 `{enabled:false}` 关闭。
  * 默认 `policy: "record"`；`policy: "fail"` 时测试未全通过会阻断 run。
  * 默认 `timeoutMs: 5000`；`0` 表示不设超时（仍响应外部 abort signal）。
  * `runner` 可以是函数 `(test, ctx) => boolean | {ok, reason?, evidence?, output?, skipped?}`，或对象 `{name, run(test,ctx)}` / `{name, execute(test,ctx)}`；`runnerName` 显式优先，其次 runner.name，否则 `"injected"`；不传 runner 时 `runnerName="builtin"`。
- `normalizeContractTestOutcome(raw)`：归一 runner 返回值：
  * `true` → pass；`false` → fail；
  * `{ok:true|pass:true|status:"pass"}` → pass；`{skipped:true|status:"skipped"}` → skipped（**不算通过**）；`{status:"timeout"}` → timeout；其它对象 → fail；
  * 其它类型 → error（`CONTRACT_TEST_BAD_RESULT`）。
- `runContractTests(ir, options)` → `Promise<report>`：
  * options：`runner, runnerName, timeoutMs, policy, signal, clock, templateId, context, onResult, evaluate`。
  * 内置 runner（不传 runner）：调用 `evaluateAssertion(ir, test.assert[, context])`（P1 `forge-authoring/validate-template.js` 的确定性断言求值器，完全离线）。
  * 注入 runner 的第二个参数 `ctx`：`{ ir, templateId, test, testIndex, timeoutMs, signal, context, evaluate(assertion?) }`。`evaluate()` 用内置断言求值器，方便自定义 runner 混用。
  * 每个用例独立计时（`durationMs`）与超时（`test.timeoutMs` 可覆盖全局 `timeoutMs`）；超时/异常/取消都继续跑后续用例（除非 signal 已中止则后续记 cancelled）。
  * 结果 `report`：`{ ok, status, mode:"builtin"|"injected", runnerName, policy, templateId, total, passed, failed, errored, timedOut, skipped, cancelled, startedAt, finishedAt, durationMs, results:[{index,id,description,assertionType,status,ok,reason,durationMs,error?,evidence?,output?}], gate:{ok, policy, applicable, blocking, failedIds, failedCount}, error:null|{code,message} }`。
  * `status`：有声明时 `passed` / `failed` / `cancelled`（被 abort 且无失败）；无声明时 `none`。`ok = total>0 && passed===total`（skipped 不算通过）。`gate.blocking = policy==="fail" && !ok`。
  * 失败类 status：`fail` / `error` / `timeout` / `skipped` / `cancelled`；错误码：`CONTRACT_TEST_TIMEOUT`、`CONTRACT_TEST_ERROR`（runner 抛错或返回非法值）、`CONTRACT_TEST_ABORTED`。
  * `evidence` / `output` 经 JSON 安全拷贝（不可序列化的退化为字符串），避免 runner 返回不可序列化对象污染 `state` / 事件。

## 2. Runtime 集成（`start` → `drive` / `step`）

`start(ir, options)` 的 `options.contractTests` 接受 `false | true | {enabled?, policy?, runner?, runnerName?, timeoutMs?, context?}`：
- **默认开启**：只要 IR 声明了 `contract.contractTests`，在**第一个节点启动前**执行一次（`autoRun` 默认 true 的 drive 里自动跑；`autoRun:false` 时首次 `step()` 先跑完测试再推进一个调度步）。每个 run 只跑一次，幂等。
- 无声明 → `state.contractTests.status = "not-declared"`，`gate.applicable=false`，不阻断、不发事件（不把「没声明」伪装成通过）。
- `contractTests:false` → `status="disabled"`，不发事件，不阻断。
- 开始：`state.contractTests.status = "running"`，事件 `contractTests/started {templateId,total,mode,runnerName,policy}`。
- 每个结果：事件 `contractTests/result {id,status,ok,reason,durationMs,assertionType,error?}`。
- 结束：`state.contractTests` 写入完整 report（`results`、`gate`、计数、耗时、runner 信息、error），事件 `contractTests/finished {ok,status,total,passed,failed,errored,timedOut,skipped,cancelled,policy,durationMs,gate}`。
- **policy="record"（默认）**：测试失败只记录 + `state.contractTests.gate` 可读（`ok:false`, `blocking:false`, `failedIds`）；run 继续正常执行节点。`gate.failedIds` 为所有非 pass 用例 id；`gate.failedCount`。
- **policy="fail"**：有声明且 `!ok` 时，不启动任何业务节点，`failRun(run, "CONTRACT_TESTS_FAILED", "契约测试未通过（passed/total）：失败 id …", { failedIds, failedCount, policy })`；`state.status="failed"`、`state.error.code="CONTRACT_TESTS_FAILED"`、`state.error.details` 带失败 id。已发出的 `contractTests/finished` 在 `run/finished` 之前。`runContractTests` 自身抛出的配置/内部错误在 runtime 里转成 `CONTRACT_TESTS_ERROR` 记录并 `ok:false`。
- 取消：`stop(runId)` 会先 abort 正在进行的 contractTests（signal），再取消节点；被取消的测试记 `cancelled`，run 终止为 `stopped`，不触发 policy 失败。
- 其他 API 不变：`state()` / `getRunSnapshot()` 里可见 `contractTests`；`replay()` 仍是只读规则投影，不重跑 contractTests。`step()` 在测试 pending 时先完成测试；`policy:"fail"` 且失败时直接返回 failed 状态不推进节点。
- 事件即审计：`getRunSnapshot(runId).events` 保留 `contractTests/started`、逐个 `contractTests/result`、`contractTests/finished` 与 `run/finished` 的顺序，可追溯每个断言的结果与耗时。

## 3. 测试（`test/p7.contract-tests.test.js`，10 项）

1. 内置 runner：三个启动模板的声明测试全部通过（feature-slice 8 / repair-review-merge 5 / research-brief 3），结果字段/耗时/assertionType 完整、gate applicable。
2. 结果归一化与计数：pass/fail/error/timeout/skipped/bad-result 归类；skipped 不算通过；evidence JSON 安全化。
3. 注入 runner 三种形式（函数 / `{name,run}` / `{name,execute}`）与 ctx 字段（ir/templateId/test/testIndex/timeoutMs/signal/context/evaluate）。
4. 超时：挂起测试记 timeout 且后续继续；`test.timeoutMs` 覆盖全局；`timeoutMs:0` 不超时。
5. 取消：AbortSignal 后首项及后续均 cancelled，不误记 fail。
6. 选项归一：默认值、非法 policy/timeout/runner 抛 TypeError、`enabled:false`、显式 runnerName。
7. runtime 默认 record：通过时节点正常执行，事件顺序在节点之前；失败时 run 仍完成、`contractTests.status="failed"`、`gate.ok=false/blocking=false`、failedIds。
8. runtime policy fail：未通过直接 failed（`CONTRACT_TESTS_FAILED`），无节点启动，failedIds/failedCount 与错误 details 正确。
9. 无声明 / disabled：不偷偷通过不阻断；`autoRun:false` 时 `step()` 先完成 contractTests 再推进；注入 runner 生效并进 state（含 runnerName）。
10. 运行中 `stop()`：contractTests 被中止、state.cancelled 计数正确、run 终止 stopped、不触发 CONTRACT_TESTS_FAILED。

全套：**317 项：316 通过 + 1 项既有沙箱用例跳过 + 0 失败**（原 307 + 本阶段 10）。

## 4. 边界与后续

- 本阶段 runner 默认内置离线断言求值；真实命令/模型 runner 由调用方注入（单测全部 fake，不联网）。
- `policy` 的默认是 `record`（D2 默认：记录 + gate 可读，不悄悄当通过；调用方可用 `policy:"fail"` 阻断）。
- 失败目前阻断后成 failed；尚未自动触发返工/回滚（属于 Sprint B org↔runtime）。
- 不改 P1 模板门禁、不改 IR/模板、不改前端。
