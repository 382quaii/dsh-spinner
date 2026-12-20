# P7 · A3（v0.17.0）· Worker 会话跨 run 持久化 + 同 key FIFO 并发排队

用户确认：同一个 Worker 会话（同 key）代表一段连续对话/记忆体，同一时刻只能跑一个 turn；默认策略 **同 key FIFO 排队，不同 key 并行**。

## 1. 新模块 `packages/forge-runtime/workerSessions.js`

从 `packages/forge-runtime/index.js` 再导出：`createWorkerSessionManager`、`workerSessionsFile`、`WORKER_SESSION_STORE_VERSION = 1`。

### `createWorkerSessionManager(options)`

| 选项 | 默认 | 说明 |
|---|---|---|
| `file` | `null`（仅内存，不写盘） | 持久化 JSON 文件路径；推荐 `workerSessionsFile(env)` = `<DSH_HOME 或 ~/.dsh>/storages/dsh-spinner/worker-sessions.json` |
| `create(key, node, ctx)` | `{ key, turns: [], meta: { nodeId, createdAt, updatedAt } }` | 首次创建会话 |
| `restore(data, key, node, ctx)` | 浅克隆 data + `key` | 从磁盘快照恢复会话对象（可重建方法/句柄） |
| `serialize(session, key)` | JSON 往返 | 会话 → 可序列化快照；函数/句柄不入盘 |
| `clock()` | `new Date().toISOString()` | 时间源 |
| `onError(error, {phase, key?})` | — | load / restore / serialize / persist 错误回调；不向业务流程抛出 |

返回对象：

- `acquire(key, node, ctx, fn(session, info))` → Promise：**同 key 先来先服务（FIFO）独占执行**；不同 key 可并行；`info = { key, queued }`；`fn` 的返回值/异常原样传递；`fn` 抛错时会话已变动的部分仍持久化；执行结束自动持久化该 key（无需手动 flush）。
- `get(key, node, ctx)`：同步取/创建/恢复会话（不排队，给旧式 pool 接口用）。
- `has / keys / size / delete / clear / flush / reload / close / isBusy / pending / queuedKeys / snapshot / lastError`。
- 排队取消：`ctx.signal`（AbortSignal）在排队中被 abort → 该请求不执行，Promise 以 `code:"WORKER_QUEUE_ABORTED"` 拒绝并移出队列；已开始运行的请求不受影响（由 runner 自己响应 signal）；已 abort 的 signal 直接拒绝且不创建会话。`close()` 后排队请求以 `WORKER_POOL_CLOSED` 拒绝。
- 文件格式 `{ version: 1, updatedAt, sessions: { [key]: { data, updatedAt } } }`；写盘 = 同目录临时文件 + `rename` 原子替换；文件损坏时回退为空库并 `onError({phase:"load"})`，后续写盘覆盖修复。
- 恢复失败 → `onError({phase:"restore",key})` 并回退 `create`；默认序列化失败（如循环引用/不可 JSON 化）→ `onError({phase:"serialize",key})`，节点结果不受影响，`lastError()` 留痕。
- `acquire` 失败持久化：fn 先改了会话再抛错 → 该 key 仍 persist 变更，错误原样 reject。

### `createSubagentAdapter` 集成

适配器现在优先使用 Worker 管理器的 `acquire`（若 `sessions.acquire` 是函数）：

```
return await sessions.acquire(key, node, ctx, async (session) => {
  const leasedCtx = { ...ctx, workerKey: key, workerSession: session };
  const result = await run(node, input, leasedCtx);
  return result === undefined ? {} : result;
});
```

旧的 `createWorkerSessionPool`（无 `acquire`）路径保持不变：`sessions.get(key)` 同步取，行为向后兼容。key 解析仍走 `resolveWorkerSessionKey`（`sessionKey(node,ctx)` → `node.sessionKey / worker / params.* / role`）。

## 2. 语义 / 边界

- key = 同一个长期对话/记忆体；同 key 并发会让历史交错、输出串戏、取消/usage 归属不清，所以默认 FIFO 串行。
- 不同 key 永不互相阻塞（含在 `acquire` 层和运行时两个并发 run 之间）。
- 跨进程：新 manager（新版进程）用同一 `file` 首次 `get/acquire` 该 key 时从磁盘恢复；再次 acquire 延续会话（如 `turns`）。
- 持久化错误不导致节点失败（fail-safe），通过 `onError` / `lastError` / `flush()` 可见。
- 未做（按用户确认暂不做）：fork-per-turn、同 key 池化、fail-fast 模式；跨机器同步；自动清理旧会话（当前只有 `delete/clear` 手动）。

## 3. 测试（`test/p7.worker-sessions.test.js`，9 项，全过）

1. 持久化跨 manager 恢复、不同 key 独立、原子写（无 `.tmp` 残留）、`delete/clear` 落盘。
2. 同 key FIFO 严格串行（b1→b2→b3）、不同 key（reviewer）并行且 maxActive=2；队列空后 `isBusy=false / pending=0 / snapshot.queues={}`。
3. 排队取消：abort 排队中的 acquire → `WORKER_QUEUE_ABORTED`、fn 不执行、不阻塞后续；已 abort 直接拒绝。
4. 失败仍持久化：fn 抛错原样 reject、部分变更落盘、新 manager 可见。
5. 自定义 serialize/restore；损坏文件回退 load 错误 + 自愈；restore 抛错回退 create；不可序列化回退 serialize 错误。
6. 选项/参数校验、`workerSessionsFile`（`DSH_HOME` 覆盖）、内存模式不写盘、`close()` 拒绝排队与后续 acquire。
7. 默认会话形状 `{key,turns,meta}`、`get` 返回同一实例。
8. 适配器集成跨 run：`ctx.workerSession.turns` 延续（run2 看到 run1 的 turn），持久化后新 manager 恢复。
9. 适配器集成并发 run：同 key 第二个 run 的 runner 在第一个结束后才开始（`events = start1,end1,start2,end2`），`pending=1`、第二 run 节点状态 running；不同 key 并行不被阻塞。

全套 **335 项：334 通过 + 1 项既有沙箱跳过 + 0 失败**（本次全量运行）。
