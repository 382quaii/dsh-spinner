# dsh-spinner · P3a Completion Report（join 输出映射对齐 + 完整 tool / http 适配器）

- **日期**：2026-12-18
- **版本**：`0.5.0`（P0 + P1 + P1.5 + P2 + P3a）
- **后续**：P3b（`0.6.0`）已补齐其余 5 个内置方言（gemini / kimi / qwen / grok / generic）与自定义方言加载器，见 `P3b-completion-report.md`；本文 §6 的笔误名单（glm / doubao / minimax）已更正。
- **仓库**：`382quaii/dsh-spinner`；本地 `D:\86135\Documents\dsh\workspace\dsh-spinner`
- **用户指定范围**：① 对齐 join 输出映射；② 完整 tool / http 适配器。**其余仍未做**：其余 5 方言、自定义方言加载、org 层、重试策略、真实模型 contractTests / token 实测、UI。

## 1. 交付物

| 交付物 | 位置 | 说明 |
|---|---|---|
| join 映射求值器 | `packages/forge-runtime/mapping.js` | `evaluateOutputMapping / evaluateExpression / stableKey / MappingError`；from / const / coalesce / concat(unique) / length / 字面量；无 eval；纯函数；错误 `JOIN_MAPPING_INVALID` 带 path |
| 运行时接入 | `packages/forge-runtime/runtime.js` | join 节点有 `outputMapping` 时：校验端口恰好覆盖 schema 输出 → 用映射结果；错误 → 节点/整体 `JOIN_MAPPING_INVALID`；无映射旧 IR 走原兜底；超时不再误记 cancelled |
| 适配器（完整） | `packages/forge-runtime/adapters.js` | `createToolAdapter`（invoke(toolName,args,ctx) / 自定义 canHandle / cancel / 兼容旧 run；`resolveToolName`）；`createHttpAdapter`（可注入 fetchImpl；URL 模板 / query / queryFrom / headers / bodyFrom / body / responseType / throwOnError；取消经 ctx.signal；9 种 HTTP_* 错误码） |
| 导出 | `packages/forge-runtime/index.js`、`package.json` | `createHttpAdapter`、`resolveToolName`、mapping 导出；`./runtime/mapping` 子路径；版本 `0.5.0`；files 加 `P3a-completion-report.md` |
| 契约边界修订 | `packages/forge-authoring/contract.js` | `BOUNDARY_FIELDS` 加入 `outputMapping`（改 join 输出映射即改契约哈希）；`inputMapping` 仍不算 |
| 模板对齐 | `templates/*.json` | 8 个 join 全部加显式 `outputMapping`；research-brief 增 `clean_rounds` / `followup_rounds` 输入端口与两条 rounds 边（最小 diff 编辑，保留原格式化） |
| 黄金值同步 | `test/p1.contract.test.js`、`test/p1.templates.test.js`、`test/dsh-plugin.test.js`、README §10.6/§13 | 新哈希：valid-minimal `3ed5c0fa…400a`、feature-slice `edbf853d…4d73`、repair-review-merge `5a965f27…52b3`、research-brief `4a99f1ef…2ca4`；valid-loop 不变 |
| 测试 | `test/p3.mapping.test.js`（6）、`test/p3.adapters.test.js`（14）；更新 p1/p2/dsh-plugin 期望 | P3a 新增 20 项；全套 **254 项：253 通过 + 1 既有沙箱跳过 + 0 失败** |
| 文档 | `README.md` §13、`docs/P3-align-adapters.md`、本报告；P2 报告/P1 decisions 加后续注记 | 语法表、模板映射表、适配器契约、超时语义修正、限制 |

**未改**：scheduler、runState、human_gate 适配器行为、P0/P1 校验规则、DSH 薄封装代码（仅版本断言从 0.4.0 → 0.5.0）。

## 2. join 输出映射验收

| 项 | 状态 | 证据 |
|---|---|---|
| 三个模板的每个 join 都有显式 `outputMapping`，键恰好等于输出 schema 端口 | ✅ | `p3.mapping`: 「契约归属」遍历 8 个 join |
| 表达式语义（from / const / coalesce / concat unique / length / 克隆 / 稳定键） | ✅ | `p3.mapping` 用例 1–2（含 false/0/空数组算有值、对象去重、嵌套表达式、非法形状报错） |
| 非法映射不静默：缺端口 / 多端口 / 未知表达式 → `JOIN_MAPPING_INVALID` | ✅ | `p3.mapping` 用例 5（运行时 failed，merge 节点 failed 无输出）；表达式单元用例 |
| outputMapping 进入 contractCore；改映射改哈希；label 仍不影响 | ✅ | `p3.mapping` 用例 3 |
| 无 outputMapping 的旧 IR / fixtures 仍按兜底工作 | ✅ | `p2.runtime`（valid-minimal / join-default 等）全部通过；`p3.mapping` 用例 4 前半（兜底） |
| 有 outputMapping 时运行时按映射产出 | ✅ | `p3.mapping` 用例 4（join-default + `{merged: concat(left,right) unique}` → `["A","B"]`） |
| feature-slice pass：`final_join.final_text = "MERGED-OK"`；fail：可读原因字符串（不再输出 true） | ✅ | `p2.runtime` 「真实模板试跑」更新断言 |
| repair-review-merge：info_join.report_ready 默认说明；merge_join.final_report = "MERGED-REPAIR" | ✅ | `p2.human-gate-e2e` 更新断言 |
| research-brief covered：merge_sources `{merged:["doc-a","web-a"], source_count:2}`；clean_gate/evidence_join `{combined:[...], rounds:1}`；review_join 默认说明 | ✅ | `p2.human-gate-e2e` 更新断言 |
| research-brief gap：merge_sources 去重；followup_merge `["doc-a","web-a","extra-c"], rounds:2`；evidence_join 同值；clean_gate 被阻断 skipped | ✅ | `p3.mapping` 用例 6（gap 路径 e2e） |
| 三模板仍通过 validateIR（0 错 0 警）、validateTemplate、strict 三方言编译 | ✅ | 全套 p1 测试通过（黄金值已更新） |

## 3. tool / http 适配器验收

| 项 | 状态 | 证据（`test/p3.adapters.test.js`） |
|---|---|---|
| tool：工厂校验；`resolveToolName` 四级解析；默认 canHandle 只接 impl/kind=tool；自定义 canHandle 抛错安全 | ✅ | 用例 1–2 |
| tool：`invoke(toolName, args, ctx)` 收到 toolArgs 或整个 input；ctx 透传 signal/token/node/input；缺工具名 `TOOL_NAME_MISSING` | ✅ | 用例 3 |
| tool：旧式 `run(node,input,ctx)` 兼容；cancel 转发；undefined → `{}` | ✅ | 用例 4 |
| tool：运行时集成——atom impl=tool 正常完成并把 text 交给 output；invoke 抛错（带 code TOOL_FAILED）→ run failed / 节点 failed | ✅ | 用例 5 |
| tool：运行时 stop → 自定义 cancel(token, ctx) 被调用、signal abort、节点 cancelled 无输出 | ✅ | 用例 6 |
| http：canHandle（impl/kind/node.http）；可注入 fetchImpl；无真实网络 | ✅ | 用例 7 + 全部 http 用例用假 fetch |
| http GET：URL `{{topic}}` 编码、既有 query 保留、query 对象（数组重复 key）、headers 合并、signal 透传；JSON → body/json | ✅ | 用例 8 |
| http POST：bodyFrom 对象 → JSON + content-type；显式字符串 body 原样 + 显式 content-type；queryFrom | ✅ | 用例 9 |
| http 响应：text/plain、responseType=text 不解析、responseType=json 非法 JSON 报错、auto 回退文本 | ✅ | 用例 10 |
| http 错误：非 2xx 默认 `HTTP_ERROR`（status/response/responseBody）；throwOnError=false 返回 ok:false；网络 `HTTP_NETWORK`；缺 url / 坏 url / 坏 query / 无 fetch | ✅ | 用例 11 |
| http 运行时集成：成功输出进 output；stop 时 signal.abort 且节点 cancelled 无输出 | ✅ | 用例 12 |
| http 超时 + onError=default：TIMEOUT 降级 defaultOutput，节点 completed + fallback，图继续 | ✅ | 用例 13（15ms timeout） |
| planWiring 识别注入的 tool / http 适配器对象；不匹配时仍 UNWIRED_NODES | ✅ | 用例 14 |

## 4. 测试结果

- `node --test --test-isolation=none`：**254 项 / 253 通过 / 1 跳过（既有 P0 沙箱真实子进程用例）/ 0 失败**。
  - P0 145（144 过 + 1 skip）、P1 57、P1.5 10、P2 22、P3a 20。
- 全部确定性：无网络（http 用假 fetch）、无模型、仅 15ms 超时用例与既有短延时。
- 真实的 `globalThis.fetch` 仅在用户使用默认 `createHttpAdapter()` 且执行 http 节点时被调用；本轮未对外发任何真实请求。

## 5. 设计取舍与已知限制

1. **`outputMapping` 进契约边界是有意扩展 Q3**：join 的输出语义属于可验收契约；因此三个模板与 valid-minimal 的黄金哈希更新（模板内容也因此有最小 diff）。历史 P1 报告里的旧哈希是 P1 当时快照；当前值以 README §10.6、§13 和测试为准。
2. **映射无输出端口互引**：为保持与键序无关，`source_count` 用 `length(concat(...))` 重算而不是引用 `merged`；代价是重复表达式，收益是纯函数确定性。
3. **research-brief 新增两条 rounds 边**：`clean_gate.rounds`（const 1）与 `followup_merge.rounds`（const 2）分别进入 `evidence_join.clean_rounds/followup_rounds`，使 `rounds` 输出是真值而不是猜测。`evidence_join.schema.input.required` 未加入这两个新端口（any join 时另一路恒缺，required 仅作声明；运行时不做 required 校验）。
4. **映射类型不做推导**：只做端口名与表达式形状校验；类型与 schema 的一致性仍依赖作者 / 模板测试 / 未来类型检查。
5. **tool 适配器不绑定 DSH 内部**：通过 `invoke` 注入，库不 import DSH 宿主；真正的 DSH 工具调用封装由宿主侧接线（本轮未接 DSH 插件工具，薄封装保持不变）。
6. **http 适配器只转发注入的 fetch**：不实现认证 / 重试 / 响应大小上限 / 代理 / 证书 pinning；`ctx.signal` 取消依赖 fetch 尊重 signal。
7. **超时语义修正**：`TIMEOUT` 不再等同于 cancelled；`stop` / 预算耗尽仍是 cancelled。此修正也让 `onError:"default"` 对超时生效（有测试）。
8. **未做（沿用 P2 遗留）**：`bounds.retries` 重试、`activeMs` 累计、join 映射类型校验；其余 5 方言 / 自定义方言 / org 层 / contractTests 真跑 / token 实测 / UI 仍待后续。

## 6. 下一步

- 可选后续按主规范 P2 剩余项：其余 5 方言（gemini / kimi / qwen / grok / generic）+ 自定义方言加载器（**已由 P3b 交付**）；org 层（flat / phased / pair）；`bounds.retries` / `activeMs`；`contractTests` 真实重跑 + `FORGE_E_SELF_CERT_FAILED`；token 偏差实测；把 runtime 控制与适配器接到 DSH 工具/UI（需危险动作确认）。
