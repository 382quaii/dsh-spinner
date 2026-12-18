# P3a · join 输出映射对齐 + 完整 tool / http 适配器

- 日期：2026-12-18
- 版本：`0.5.0`
- 依据：`P2-completion-report.md` §4.7（join 输出映射不完整）/ §4.3（tool/http 适配器未完整）；主规范 §4.2 适配器契约（`subagent / tool / human_gate / http`）。
- 本轮范围（用户指定）：① 对齐 join 输出映射；② 完整 `tool` / `http` 适配器。不含：其余 5 方言、org 层、重试策略、真实模型评测、UI。
- 后续：P3b（`0.6.0`）已补齐其余 5 个内置方言（gemini / kimi / qwen / grok / generic）与自定义方言加载器，见 `docs/P3b-dialects.md`。

## 1. join 输出映射语义（`node.outputMapping`）

IR Schema（P0 起）已有 `node.outputMapping: object` 字段但无运行时语义；P3a 定义它并让 join 节点在运行时使用。

### 1.1 表达式语法

`outputMapping` 的键是输出端口名；值是一条表达式：

| 写法 | 结果 |
|---|---|
| 字面量（string / number / boolean / null / 数组） | 常量（返回克隆） |
| `{ "from": "port" }` | 输入端口 `port` 的值的克隆；缺端口 → `undefined` |
| `{ "const": <JSON 值> }` | 常量（返回克隆） |
| `{ "coalesce": [<arg>…], "default"?: <JSON 值> }` | 依次求值，返回第一个非 `undefined`/`null`；`false/0/""/[]` 算有值；全空时返回 `default`（无 default 则 undefined） |
| `{ "concat": [<arg>…], "unique"?: true }` | 逐个求值；数组展开、标量作为单元素、undefined/null 跳过；`unique:true` 按稳定键保序去重 |
| `{ "length": <arg> }` | 数组长度 / 字符串长度 / 对象键数；undefined/null → 0；其它标量 → 0 |

- 在 `coalesce` / `concat` 数组（以及 `length` 的直接值、`from`）里，**字符串 = 输入端口引用**；需要字面量字符串时写 `{ "const": "..." }`。
- 可嵌套：如 `{ "length": { "concat": ["docs","web"], "unique": true } }`。
- 端口之间不互相引用（没有“引用另一个输出端口”的语法），所以求值结果与映射键的书写顺序无关。
- 稳定键（去重）：基本类型按类型+值；数组有序；对象按键排序后序列化；`-0` 归一为 0。因此 `{a:1,b:2}` 与 `{b:2,a:1}` 视为同一个对象。
- 纯函数、无 `eval`/`Function`、不读时钟、不联网；输入不被修改（返回克隆）。

### 1.2 运行时校验与错误

- 运行时 `runSystemNode` 的 join 分支：节点有 `outputMapping` → 用映射结果作为节点输出；否则走 P2 兜底（同名端口 / 单输出端口取唯一输入 / 否则并入输入）。
- 有 `schema.output.properties` 时：映射键必须**恰好覆盖**全部输出端口（缺端口 / 多出未声明端口 → `JOIN_MAPPING_INVALID`，消息里列出端口名）。
- 表达式不合法（未知对象形式、`from` 非字符串、`coalesce`/`concat` 非非空数组等）→ `MappingError`（`code:"JOIN_MAPPING_INVALID"`，`path` 指向出错端口/子路径）。
- 这些错误在节点执行时抛出 → 节点 `failed`（`error.code = JOIN_MAPPING_INVALID`），整体 run `failed`，不写输出、不静默产出 undefined。
- 新增导出：`dsh-spinner/runtime/mapping` → `evaluateOutputMapping`、`evaluateExpression`、`stableKey`、`MappingError`。

### 1.3 契约归属（重要变更）

- `contractCore.boundaries` 的字段清单新增 **`outputMapping`**：join 的输出映射是可观测的契约语义，改映射必须改变 `contractHash`。`inputMapping` 仍属接线，不进契约。
- 因 fixtures/模板已有节点带 `outputMapping`，以下哈希更新（`test/p1.contract.test.js`、`p1.templates.test.js`、`dsh-plugin.test.js` 的黄金值已同步）：
  - valid-minimal：`sha256:3ed5c0fa92c80a9fc5c15c2faaf4cad102481641dc88b721aba735f7ad32400a`（原 `6594f33a…`）
  - valid-loop：不变 `sha256:8b860fa7118ac0a575f9b7fb0c626e5af9444c24936b835755ada8ebcf0d4af5`
  - feature-slice：`sha256:edbf853d46a7ac5d6acfce4c7b42a3fae9f17dd56589b64195ad09f81e544d73`
  - repair-review-merge：`sha256:5a965f27926efc55743a673a6269b5010d2f05f34b40481d6202390ec7d152b3`
  - research-brief：`sha256:4a99f1ef5d51cf170253273cd985cb7ce9af990003a168f78f0d022783602ca4`
- 这是对 Q3 边界字段清单的有意扩展（回写 README §10.3、`docs/P1-decisions.md` §3 的修订注记）；模板版本号仍为 0.1.0（模板内容变化由哈希体现）。

### 1.4 三个模板的 join 映射

| 模板 | join | outputMapping | 语义 |
|---|---|---|---|
| feature-slice | final_join | `final_text: coalesce(["merged"], default:"未交付：契约缺失或验收未通过")` | 合并成功给合并结果；验收失败 / 契约缺失给可读原因 |
| repair-review-merge | info_join | `report_ready: coalesce(["clarification"], default:"复现信息充分，无需补充")` | 追问路径给用户澄清；否则给固定说明 |
| repair-review-merge | merge_join | `final_report: coalesce(["merged"], default:"修复未合并：验证未通过或无法复现")` | 合并成功给 merged；拒绝路径给可读原因 |
| research-brief | merge_sources | `merged: concat(["docs","web"], unique:true)`；`source_count: length(concat(...unique))` | 两路来源去重合并 + 计数 |
| research-brief | clean_gate | `combined: from("merged")`；`rounds: const(1)` | 首轮证据直接通过，轮次 1 |
| research-brief | followup_merge | `combined: concat(["first_pass","extra_sources"], unique:true)`；`rounds: const(2)` | 首轮 + 补检去重合并，轮次 2 |
| research-brief | evidence_join | `combined: coalesce(["clean_combined","followup_combined"])`；`rounds: coalesce(["clean_rounds","followup_rounds"])` | any 汇合两路之一，携带对应轮次 |
| research-brief | review_join | `review_note: coalesce(["review_done"], default:"无冲突：无需人工裁决")` | 人工裁决给意见；无冲突路径给默认说明 |

- research-brief 为 `evidence_join` 新增输入端口 `clean_rounds` / `followup_rounds`（number，可选）与两条数据边：`e-clean-rounds`: clean_gate.rounds → evidence_join.clean_rounds；`e-followup-rounds`: followup_merge.rounds → evidence_join.followup_rounds。
- 所有模板仍通过 `validateIR`（0 错 0 警）、`validateTemplate` 与 strict 三方言编译；`test/p2.*` 与新增 `test/p3.mapping.test.js` 用确定性 stub 验证 pass / fail / covered / gap 路径的输出均为真实值。

## 2. 完整 tool 适配器

```js
import { createToolAdapter, resolveToolName } from "dsh-spinner/runtime";
const adapter = createToolAdapter({
  invoke: async (toolName, args, ctx) => result,   // ctx: 运行时 ctx + {node, input, signal, token}
  cancel?: (token, ctx) => void,
  canHandle?: (node) => boolean,                    // 默认 impl=="tool" || kind=="tool"
  name?: "tool"
});
```

- 工厂校验：缺 `invoke` 与 `run` → `TypeError`。
- **工具名**：`resolveToolName(node)`：`node.tool` → `node.toolName` → `node.params.tool` → `node.params.name`（非空 trim）；都没有 → 抛 `TOOL_NAME_MISSING`。
- **参数**：`node.toolArgs`（优先）→ `node.arguments` → 整个 `input`。
- **execute**：调用 `invoke(toolName, args, {...ctx, node, input, signal, token})`；返回值 undefined 归一 `{}`；其它原样交回运行时（运行时按 `{value}` 包装标量）。
- **旧式兼容**：只传 `run(node, input, ctx)` 时按旧行为执行（此时不解析工具名）。
- **取消**：运行时 abort `ctx.signal`、调用适配器的 `cancel(token, ctx)`（转发给注入的 `cancel`）。DSH 工具执行器应在 `invoke` 内响应 `ctx.signal` 或交给可取消调用。
- **错误**：`invoke` 的异常原样冒泡；运行时按 `onError` 处理（无 default → 节点 `failed`、run `failed`，`error.code` 取异常的 `code` 或 `ADAPTER_FAILED`）。
- **canHandle 安全**：自定义 `canHandle` 抛错视为 false，不外泄到调度。

## 3. 完整 http 适配器

```js
import { createHttpAdapter } from "dsh-spinner/runtime";
const http = createHttpAdapter({ fetchImpl, defaultHeaders, throwOnError: true, canHandle?, name?: "http" });
```

- `fetchImpl`（或 `fetch`）不传时用 `globalThis.fetch`；环境无 fetch → `HTTP_FETCH_UNAVAILABLE`。
- 默认 `canHandle`：`impl=="http" || kind=="http" || isPlainObject(node.http)`；自定义 `canHandle` 优先。
- 节点配置：`node.http`（或 `node.request` / `node.config.http`），字段见 README §13.3。要点：
  - `url` 必填（或 `input.url`）；支持 `{{输入端口}}` 模板，替换值做 `encodeURIComponent`；非法 URL → `HTTP_URL_INVALID`。
  - `query` 对象 / `queryFrom` 输入端口；数组值重复参数；对象值 JSON.stringify。非对象 query → `HTTP_QUERY_INVALID`。
  - `headers` + `defaultHeaders`（键小写归一）；默认 `accept: application/json`（`responseType:"text"` 时 `text/plain`）。
  - `bodyFrom` / `body` / `input.body`：仅非 GET/HEAD 发送；对象自动 `JSON.stringify` 并补 `content-type: application/json`（已有 content-type 不覆盖）；字符串原样发送。
  - `responseType`: `auto`（默认，尝试 JSON 解析，失败回退文本）/ `json`（解析失败抛 `HTTP_INVALID_JSON`）/ `text`。
  - 响应对象：`{ status, ok, headers, body, json?, text? }`；JSON → `body === json` 解析值；文本 → `body === text` 字符串。
  - 非 2xx：`throwOnError`（节点级覆盖全局，默认 true）→ 抛 `HTTP_ERROR`（`status` / `response` / `responseBody`）；false → 返回 `ok:false` 的结果对象。
  - 网络异常 → `HTTP_NETWORK`；被 ctx.signal 取消（AbortError / signal.aborted）→ `HTTP_ABORTED`；读 body 失败 → `HTTP_BODY_READ_FAILED`。
  - **取消**：`init.signal = ctx.signal`，运行时 `stop` / 超时 / 预算耗尽会 abort；不内置重试、不缓存。
- 库本身不主动联网：只有被运行时执行 http 节点时才调用注入的 fetch。

## 4. 运行时超时语义修正

之前 `bounds.timeoutMs` 到期时：`token.cancel("timeout")` 把 `token.cancelled=true`，`catch` 先命中 `token.cancelled` 分支 → 节点被记为 `cancelled`，`TIMEOUT` 与 `onError:"default"` 降级都被吞掉。P3a 修正为：

- 外部取消 = `run.status === "stopped"` 或 `token.cancelled && token.cancelReason !== "timeout"` → 节点 `cancelled`。
- `timeout` → 按普通失败处理：`onError:"default"` 且有 `defaultOutput` → 节点 `completed + fallback:true`、`error.code:"TIMEOUT"`，图继续；否则节点 `failed / TIMEOUT`、run `failed`。
- 预算耗尽仍优先：状态 `budget-exhausted` 下节点结果绝不记成功。

## 5. 测试

- `test/p3.mapping.test.js`（6）：表达式语义（from/const/coalesce/concat unique/length/克隆/稳定键）、非法映射 `JOIN_MAPPING_INVALID`、`outputMapping` 进入契约边界且改映射改哈希、旧 IR 兜底仍可用、运行时映射输出与错误、research-brief gap 路径（rounds=2）。
- `test/p3.adapters.test.js`（14）：tool 的工厂校验/工具名/参数/ctx/取消/运行时集成/错误传播；http 的 canHandle、GET URL 模板+query+headers+signal、POST body/queryFrom、文本与 JSON 解析、错误码全集、运行时成功/取消、超时 + onError 降级、planWiring 识别 tool/http 适配器。
- 全套 254 项：253 通过 + 1 既有沙箱跳过。

## 6. 仍待后续

- `bounds.retries` 重试策略（运行时仍未实现）、`activeMs` 统计。
- join 输出映射的类型校验（目前只校验端口名与表达式形状；不推断输出类型是否与 schema 一致）。
- HTTP 高级选项（认证签名、代理、证书 pinning、重定向限制、响应大小上限）不在本轮；由注入的 fetch 或后续版本负责。
- 其余 5 方言、自定义方言加载（**已由 P3b 交付**）、org 层、真实模型 contractTests / token 实测、UI。
