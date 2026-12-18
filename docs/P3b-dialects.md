# P3b · 八个内置方言与自定义方言加载器

- 日期：2026-12-18
- 版本：`0.6.0`
- 依据：主规范 §5.2（8 个内置方言、用户自定义方言两项检查）/ §5.4 / §5.5；P1 决定 Q1（其余 5 方言推迟）；P3a 报告 §6 下一步。
- 范围：补齐 `gemini / kimi / qwen / grok / generic` 五个内置方言（合计 8 个）；实现自定义方言加载 `loadCustomDialects / loadAllDialects / verifyDialectContract / explainDialectErrors`；CLI `forge-compile --custom-dialects / --dialects-dir`。不改 runtime。

## 1. 八个内置方言

注册表目录：`packages/forge-authoring/dialects/<id>.json`，纯数据；`BUILTIN_DIALECT_IDS = ["deepseek","claude","gpt","gemini","kimi","qwen","grok","generic"]`（此顺序也是 `compileAll` 默认产出顺序）。全部描述通过 `validateDialectDescriptor`（含起止标记唯一、占位符白名单等）。

| 方言 | 主规范特质（§5.2） | 落地外壳 / 规则要点 |
|---|---|---|
| deepseek（P1） | 强推理、防客服腔/老板腔；正向锚定 + 结构化字段 | Markdown 分区；`<!-- dsh-spinner:contract:begin/end -->`；`### 节点 {{title}}` |
| claude（P1） | 吃 XML / 长上下文 | `<contract>…</contract>`；`<node id="{{id}}"><title>{{title}}</title>`；`<instructions>` |
| gpt（P1） | Goal-Context-Output-Boundaries 四段 + 显式停止条件 | `<!-- CONTRACT:BEGIN/END -->`；`## Node: {{title}} ({{id}})`；输出自检清单 |
| **gemini（新）** | 思考层级可调；声明思考层级 + 正面示例、少否定 | 规则先声明思考层级（浅 / 中 / 深）；`<!-- GEMINI:CONTRACT:BEGIN/END -->`；`## 输出要求与示例`（简短示例） |
| **kimi（新）** | 长文友好；四要素（任务 / 材料 / 约束 / 输出）+ 章节锚点 | `==== CONTRACT BEGIN/END ====`；`---- [节点] {{title}} ----`；`---- [材料与约束] ---- … ---- [/材料与约束] ----` |
| **qwen（新）** | 分节偏好；五段式（背景 / 任务 / 步骤 / 输出 / 校验）+ ASCII 分隔线、层级不深 | `========== 契约开始/结束 ==========`；`【节点：{{title}}】`；`# 【背景与契约】` / `# 【任务与步骤】` / `# 【输出与校验】` |
| **grok（新）** | 敏感于模式声明；先声明模式（分析 / 创作 / 裁决）再给任务 | `----- CONTRACT BEGIN/END -----`；任务节开头「模式声明（先做）」要求只使用一种模式 |
| **generic（新）** | OpenAI 兼容兜底；最小结构 + 显式输出 schema | `[CONTRACT BEGIN/END]`；英文骨架 `## Contract` / `## Task` / `## Output Requirements`；intent 标题英文 |

**一致性**：8 个方言对同一 IR 的 `contractHash`、`contractSnapshot`、内嵌 `canonicalContract` 逐字节一致；外壳（标题 / 规则 / 输出要求 / 标记）各不相同，因此 8 个 `promptDigest` 互异。新增 5 个方言未改契约核心、未改已有三方言与模板哈希。约 30 行的 `rules` / `outputContract` 是方言描述数据的一部分，不是作者 intent。

**`compileAll` 顺序与自定义方言**：`compileAll(ir, {dialects})` 先按 `BUILTIN_DIALECT_IDS` 过滤出注册表中存在的内置方言，再按 id 排序追加其余（自定义）方言。默认（不传 dialects）从 `DIALECT_DIR` 加载 8 个内置。预算检查（总 token 合计 ≤ 预算）覆盖全部产出的方言，模板预算（100000 / 80000 / 120000）下 8 方言合计约 1.9 万–3 万 tokens，未超限。

## 2. 自定义方言

### 2.1 文件位置与格式

- 默认目录：`defaultCustomDialectDir()` = `<DSH_HOME || os.homedir()/.dsh>/forge/dialects`（本机当前 `C:\Users\86135\.dsh\forge\dialects`）。
- 文件：该目录下 `*.json`，文件名 `<id>.json`；id 需匹配 `[a-z][a-z0-9_-]*` 且与文件内 `id` 字段一致。不允许与内置 8 方言重名（内置不可被覆盖）。
- 内容：与内置完全相同的方言描述格式（见 §1 / `validateDialectDescriptor`），例如克隆 `deepseek.json` 后修改 `id / label / targetModelFamily / blocks / contractTitle / taskTitle / ...`。只读取 JSON 数据，不执行任何脚本。
- 目录不存在视为无自定义方言（`ok:true`）；空目录同。

### 2.2 两项检查

1. **字段完整**：`validateDialectDescriptor`（复用 P1）：`id / label / targetModelFamily / description`、`style.{tone,languagePolicy,reasoningPolicy,outputFormat,roles}`、`blocks.{contractOpen,contractClose,nodeOpen,nodeClose,promptOpen,promptClose}`（起止标记非空、唯一、占位符只能用 `{{title}}`/`{{id}}` 等白名单）、`contractTitle / taskTitle / outputContractTitle / intentTitles.goal`、`rules[]`、`outputContract[]` 等。错误 `FORGE_E_DIALECT_INVALID`，消息指出缺失/非法字段。
2. **契约一致性**：`verifyDialectContract(dialect)`：
   - 用包内 `packages/forge-authoring/probe-ir.json`（带一个 intent 节点 `draft` 的最小合法 IR，`validateIR` 通过）作为探针。
   - 以该自定义方言为唯一注册表编译探针 IR。
   - 要求编译成功（无残留占位符、契约块抽取与复核通过、预算内），且 `artifact.contractHash`、`artifact.contractSnapshot` 与内置基准（`deepseek`）完全相等。
   - 失败（如 nodeOpen 残留 `{{not_a_known_token}}` → 编译报 `FORGE_E_COMPILE_UNRESOLVED_PLACEHOLDER`，或契约块被破坏）→ 统一报 `FORGE_E_DIALECT_INVALID`，消息前缀「契约一致性检查失败：…」，并给出原因。
   - 含义：自定义方言只能改外壳（标题、分隔标记、风格、规则文本、输出要求文本），不能改 schema / 验收 / 边界等契约。

### 2.3 API

```js
import { defaultCustomDialectDir, loadCustomDialects, loadAllDialects, verifyDialectContract, explainDialectErrors } from "./packages/forge-authoring/dialect-loader.js";
```

| API | 返回 / 说明 |
|---|---|
| `defaultCustomDialectDir()` | 默认自定义方言目录路径 |
| `loadCustomDialects({ dir?, probeIr? } = {})` | `{ok, dir, dialects, errors, fileCount}`；`dialects` 只含通过两项检查的自定义方言；任一文件失败 → `ok:false`，`errors` 列出每个失败原因（`FORGE_E_DIALECT_INVALID`，带 path）；合格的文件仍保留在 `dialects` 中 |
| `verifyDialectContract(dialect, { probeIr?, builtinId? } = {})` | `{ok, errors, contractHash?, tokenEstimate?}` |
| `explainDialectErrors(errors)` | 中文可读清单（拒绝加载时说明缺什么）；空数组返回「没有方言加载错误。」 |
| `loadAllDialects({ dir?, builtinDir?, probeIr? } = {})` | `{ok, dialects, builtin, custom, builtinIds, customIds, errors, customDir}`；`dialects = {…builtin.dialects, …custom.dialects}` |

- 加载自定义方言是**显式**的：`compile(ir, id)` / `compileAll(ir)` 默认不扫描自定义目录；需把 `loadCustomDialects(...).dialects` 或 `loadAllDialects(...).dialects` 作为 `options.dialects` 传入。
- 校验失败的自定义方言被拒绝，不会进入合并表；`loadAllDialects().ok === false` 时调用方应停止编译（内置表本身仍可用）。
- 包导出：`dsh-spinner/authoring` 与 `dsh-spinner/authoring/dialect-loader`。

### 2.4 CLI

```
forge-compile --ir <file> [--dialect <ids>] [--custom-dialects] [--dialects-dir <dir>] [...]
```

- `--custom-dialects`：额外加载默认自定义目录；省略 `--dialect` 时编译「8 内置 + 全部合格自定义」。
- `--dialects-dir <dir>`：指定自定义目录（隐含 `--custom-dialects`）。
- 只能通过 `--dialect <自定义 id>` 选择自定义方言（需同时给 `--custom-dialects` 或 `--dialects-dir`；否则按未知方言退出 1）。
- 任一自定义方言不合格 → 退出码 1；stderr 输出 `✘ 方言加载失败：N 个错误` + 每条 `[FORGE_E_DIALECT_INVALID] path: message（hint）`；`--json` 时 stdout 输出 `{ok:false, errors, warnings:[], artifacts:[]}`，不产出 artifact（`--out` 不会写文件）。
- `--out` 文件名：`<manifest.id>.<dialect>.prompt.md`（含自定义方言）；`manifest.json` 记录全部产物与统一 `contractHash`。

## 3. 测试（`test/p3b.dialects.test.js`，9 项）

1. 八方言全部合法、各自外壳标记、内嵌同一 canonical、contractHash/snapshot 一致、8 个 promptDigest 互异、五个新方言独有特征。
2. `defaultCustomDialectDir` 遵循 `DSH_HOME`，否则 `~/.dsh/forge/dialects`。
3. 目录不存在 / 空目录：`ok:true`、0 个自定义；`loadAllDialects` 给 8 内置。
4. 合法自定义 `team-x`：加载成功；单编通过且 hash/snapshot 与内置一致、外壳生效；`loadAllDialects` 9 方言、`compileAll` 顺序 8 内置 + `team-x`、hash 全一致；默认不加载自定义（compile 未知方言）。
5. 字段缺失（缺 contractClose / rules）、坏 JSON、坏文件名：被拒并逐条解释；同目录合格 `good-x` 仍可加载。
6. 自定义 id 与内置冲突：拒绝加载，不覆盖内置 deepseek。
7. 契约一致性：字段合法但 nodeOpen 残留未知占位 → 被拒，「契约一致性检查失败」。
8. 探针 IR 合法且带 intent 节点；内置 deepseek 一致性基准哈希正确。
9. CLI `--dialects-dir` 全量（9 份）与单方言（team-x）、不带标志时 team-x 未知（退出 1）；不合格目录 → 退出 1 + `FORGE_E_DIALECT_INVALID` + 「方言加载失败」+ JSON 错误载荷。

全套：**263 项 = 262 通过 + 1 既有沙箱跳过 + 0 失败**（P0 145 / P1 57 / P1.5 10 / P2 22 / P3a 20 / P3b 9）。

## 4. 已知限制

- 自定义方言只能在「外壳」层面变化；不能新增 / 改写契约字段（按设计拒绝）。
- 契约一致性检查用单一探针 IR（含一个 intent 节点）；不能证明方言对任意 IR 的渲染都无问题，但能抓住绝大多数模板错误（占位符残留、契约块破坏、哈希/快照不一致）。
- 不支持自定义方言里写函数 / 模板逻辑（纯 JSON 数据）。
- 自定义目录仅支持单层 `*.json`（不递归子目录）；文件名必须合法 id。
- `loadCustomDialects` 的 CLI 没有 `--no-custom` 等；默认不加载，足够。
- 未做：org 层、其余 17 模板、`bounds.retries` / `activeMs`、真实 contractTests、token 偏差实测、UI。
