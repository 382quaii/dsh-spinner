# dsh-spinner · P0 + P1 + DSH 薄封装（P1.5）+ P2 runtime + P3a + P3b（八方言与自定义方言加载）+ P3c/P3d（org 层五模式）+ P4 设置页 UI + P5a 只读画布 v2

> 编排编译器与能力治理平面：P0 交付 **IR 契约层 + 静态校验 CLI + 单规则治理器（arbitrate / explain）**；P1 交付 **契约哈希 + 三方言编译器（deepseek / claude / gpt）+ 表单投影 / 只读文本 DAG + 三个启动模板 + 模板门禁**；P1.5 交付 **DSH Host 薄封装**（bundle manifest + Host 入口，三个工具 `spinner_validate` / `spinner_compile` / `spinner_project`，无 UI）；P2 交付 **`forge-runtime`**（调度器 `next(state, ir)`、runState/检查点、auto-wire、`subagent` / `human_gate` 适配器、单环试跑、暂停/恢复/停止/单步/重放、预算核算）；P3a 对齐 **join 输出映射**（`node.outputMapping` 纳入契约边界、内置求值器、三个模板的 join 显式映射）并补齐 **`tool` / `http` 适配器**；P3b 补齐 **五个方言（gemini / kimi / qwen / grok / generic）→ 共 8 个内置方言** + **自定义方言加载器**（字段完整 + 契约一致性检查，`~/.dsh/forge/dialects/*.json`）；P3c 交付 **org 层**（flat / phased / pair 模式、角色与阶段、裁判独立校验、返工上限自动升级 human_gate、运行时干预审计与重放、org 切换不改 flow IR）；P3d 补齐 **editor-review 与 council 模式**（council-v1 权重公式、open 理由聚类计票 / binary 盲投、平票交 human_gate）；P4 交付 **设置页 UI**（DSH 设置分区 `dsh-spinner`：概览 / 工作台实时只读预览 / 偏好设置 / 方言 / 模板 / 组织模式；同源 `/api/spinner/*`；偏好存 `<DSH_HOME|~/.dsh>/storages/dsh-spinner/preferences.json`）；P5a-v2 交付 **只读可视化画布**（会话顶部「画布」标签 `conversation.view`：单轴 IDE 式分层不折行、四向引脚、六种矢量形状、彩色语义导线、正交避障走线、列参考线、缩略图、图例筛选、悬停淡化、拖节点实时重布线、检查面板、校验错误锚点、布局坐标持久化到 `<DSH_HOME|~/.dsh>/storages/dsh-spinner/canvas-layouts.json`；不改 IR；网格积木形状与网格吸附暂缓，见 `dsh-spinner-P5-canvas-v2-design.md`）
> 纯 JavaScript（Node ≥ 20，ESM），**零运行时依赖**；不联网、不调用模型、不执行子进程、不执行 IR。
> 单源规范：`../dsh-forge-architecture.md`（主规范）；入口清单：`../dsh-forge-P0-handoff.md`。二者冲突时以主规范为准。
> **名称**：项目与 npm 包名是 `dsh-spinner`（2026-12-17 由 `dsh-forge` 改名；GitHub 仓库 `382quaii/dsh-spinner`）。主规范的文件名、架构层固有的 `forge-*` 包目录、`FORGE_E_*` 错误码与 CLI 命令 `forge-validate` 沿用原名，不在改名范围。

本阶段 deliverables 位于仓库根目录：

```
dsh-spinner/
├─ package.json
├─ index.js                 # 包根入口：库命名导出 + DSH 插件 name / inject / apply
├─ cordis.patch.yml         # P1.5：DSH bundle patch（id: spinner）
├─ src/dsh/plugin.js        # P1.5：DSH Host 薄封装（三个工具的定义 / 来源解析 / 注册与释放）
├─ src/dsh/ui.js            # P4：设置页 Host API（overview / preferences / preview 同源路由）
├─ src/dsh/preferences.js   # P4/P5：UI 偏好 + 画布布局坐标校验 / 归一 / 原子持久化
├─ ui/client.js             # P4/P5：Web Client（settings.section 六个标签 + conversation.view「画布」只读 SVG 画布 · 无构建纯 React.createElement）
├─ packages/
│  ├─ core-contracts/
│  │  ├─ ir.schema.json     # IR 的 JSON Schema（Draft 2020-12）
│  │  ├─ errors.js          # 错误码 / 警告码表 + 中文说明
│  │  ├─ schema-lite.js     # 零依赖的 JSON Schema 子集校验器
│  │  └─ validate.js        # validateIR(ir) -> { ok, errors[], warnings[] }
│  ├─ forge-authoring/      # P1：作者层（编译 / 投影 / 模板门禁）
│  │  ├─ contract.js        # canonicalJson / contractCore / contractHash / verifyContractHash
│  │  ├─ compiler.js        # compile / compileAll → 八方言产物（可含自定义方言）
│  │  ├─ projection.js      # projectForm / projectTextDag / toMermaid
│  │  ├─ validate-template.js # validateTemplate(ir) 模板门禁 + 确定性断言
│  │  ├─ sanitize.js        # intent 净化器 + 污染扫描
│  │  ├─ lint.js            # intent 污染扫描 / 结构校验
│  │  ├─ dialect-loader.js  # P3b：自定义方言加载 / 校验 / explainDialectErrors / loadAllDialects
│  │  ├─ probe-ir.json      # P3b：自定义方言契约一致性检查用的探针 IR
│  │  ├─ index.js           # 包导出入口（"./authoring"）
│  │  └─ dialects/          # 数据驱动的方言描述：deepseek / claude / gpt / gemini / kimi / qwen / grok / generic .json + index.js
│  ├─ forge-governor/
│  │  ├─ rules/danger.json  # 第一套真实规则：§3.5 危险动作规则库（数据驱动）
│  │  ├─ arbitrate.js       # arbitrate(request, rules?) -> verdict
│  │  └─ explain.js         # explain(verdict) -> string
│  ├─ forge-org/            # P3c：org 层（角色 / 阶段 / 裁判 / 返工）
│  │  ├─ index.js           # 导出 applyOrgPattern / buildOrgPattern / createOrgState 等（"./org"）
│  │  ├─ patterns.js        # flat / phased / pair / editor-review / council 五种模式构造 + 角色归属（不改入参、不改 flow 契约）
│  │  ├─ council.js         # P3d：council-v1 权重（computeCouncilWeights）、计票（tallyCouncilVotes）、平票 human_gate
│  │  └─ state.js           # state.org 初始化与角色解析（roleOverrides 优先）
│  ├─ forge-canvas/         # P5a-v2：只读画布视图模型 + 矢量几何（纯函数）
│  │  ├─ index.js           # 导出 buildCanvasModel / geometry / 常量（"./canvas"）
│  │  ├─ model.js           # 单轴左→右分层 / 四向引脚分配 / 节点 / 边 / 分支条件 / 循环 / org / 校验锚点 / stats
│  │  └─ geometry.js        # 六种矢量形状 path / 四向引脚锚点 / 语义导线颜色 / 正交避障布线（稀疏栅格 Dijkstra）
│  ├─ forge-runtime/        # P2：运行时（调度器 / 状态机 / 适配器 / auto-wire）
│  │  ├─ index.js           # createRuntime + 默认单例 + 全部导出（"./runtime"）
│  │  ├─ runtime.js         # start / pause / resume / step / stop / state / checkpoint / resumeGate / replay
│  │  ├─ scheduler.js       # next(state, ir) 纯函数：就绪、并行、分支、join、单环、阻断
│  │  ├─ runState.js        # 状态构造 / 预算解析 / RuntimeError
│  │  ├─ expr.js            # 受限条件表达式求值（分支 / 循环终止）
│  │  ├─ adapters.js        # 适配器契约 + subagent / tool / http 工厂与内置 human_gate 适配器
│  │  ├─ autoWire.js        # planWiring / autoWire（不改原 IR）
│  │  └─ mapping.js         # P3a：join 输出映射求值器（from / const / coalesce / concat / length）
│  └─ forge-cli/
│     └─ bin/
│        ├─ forge-validate.js   # P0：静态校验
│        ├─ forge-compile.js    # P1/P3b：IR → 方言 prompt 产物（8 内置 + --custom-dialects）
│        └─ forge-project.js    # P1：IR → 表单 JSON / 文本 DAG / Mermaid（只读）
├─ fixtures/                # 4 个合法样例 + 13 个非法样例（每个阻断级错误码至少一个）
├─ templates/               # P1：三个启动模板 IR（coarse 层，含 intent / contractTests）
│  ├─ feature-slice.json
│  ├─ repair-review-merge.json
│  └─ research-brief.json
├─ docs/
│  ├─ P1-decisions.md       # P1 决策记录（Q1–Q7 按默认）+ 新增字段形状
│  ├─ P1.5-DSH-wrapper.md   # P1.5：DSH 薄封装设计 / 安装 / 验证记录
│  ├─ P2-runtime.md         # P2：runtime 契约、调度语义、适配器、限制
│  ├─ P3-align-adapters.md  # P3a：join 输出映射语法、tool/http 适配器契约
│  ├─ P3b-dialects.md       # P3b：八个内置方言、自定义方言格式与加载规则
│  ├─ P3c-org.md            # P3c：org 层结构、模式、校验、返工升级、干预
│  ├─ P3d-org-modes.md      # P3d：editor-review / council 模式、council-v1 权重与计票
│  ├─ P4-ui.md              # P4：设置页 UI 设计、Host API、偏好、实测、限制
│  └─ P5-canvas.md          # P5a：只读可视化画布（入口 / 模型 / API / 交互 / 实测 / 限制）
├─ test/                    # node:test 单元测试（P0：validate / governor / cli；P1：p1.*；P1.5：dsh-plugin；P2：p2.*；P3a：p3.*；P3b：p3b.*；P3c：p3c.org；P3d：p3d.org-modes；P4：p4.ui；P5：p5.canvas）
├─ README.md
├─ P0-completion-report.md
├─ P1-completion-report.md
├─ P2-completion-report.md
├─ P3a-completion-report.md
├─ P3b-completion-report.md
├─ P3c-completion-report.md
├─ P3d-completion-report.md
├─ P4-completion-report.md
└─ P5-completion-report.md
```

**仍未包含**：其余 17 个模板、org 图表 UI / 可编辑画布（P5c）、画布运行态叠加（P5b）、返工自动回滚重做、`bounds.retries` 重试策略、`contractTests` 的真实模型重跑、评测 / 漂移 / 市场、runtime 控制面板（run/pause/intervene 不暴露在 UI）。P2/P3a 的 runtime 只做图调度、状态机与适配器层：不调用模型、不起子进程（真正执行交给注入的适配器；tool 执行器 / fetch 由宿主提供）；DSH 薄封装仍只有三个只读工具（P4/P5a 的 UI 只做只读预览、偏好与布局坐标，不含 systemPrompt 注入、自动调度）。

---

## 1. 如何运行（无需安装）

只需要 Node.js ≥ 20，没有任何依赖需要安装。

```powershell
# 在 dsh-spinner/ 目录下
node --version          # 需要 v20 或更高

# 运行全部测试（Node 内置测试运行器）
node --test

# 在当前受限沙箱里若 node --test 报 spawn EPERM（禁止子进程管道），可改用单进程模式，测试内容相同：
node --test --test-isolation=none
```

> 说明：`node --test` 会为每个测试文件派生一个子进程并从它那里把测试结果通过管道读回来，而受限沙箱禁止这种管道。正常终端里直接 `node --test` 或 `npm test` 即可。CLI 的真实子进程冒烟用例在受限沙箱里会自动 skip（其余 201 个用例全部执行）。

---

## 2. 校验 CLI

```powershell
# 人类可读输出
node packages/forge-cli/bin/forge-validate.js fixtures/valid-minimal.json

# 机器可读输出（stdout 是 JSON）
node packages/forge-cli/bin/forge-validate.js fixtures/bare-edge.json --json

# 多个文件、严格模式（附带模板契约门禁警告）
node packages/forge-cli/bin/forge-validate.js fixtures/valid-minimal.json fixtures/deadlock.json --strict
```

用法：`forge-validate <file> [<file> ...] [--json] [--strict]`（`--help` 打印帮助）

| 退出码 | 含义 |
|---|---|
| `0` | 通过（`ok: true`；可能有警告） |
| `1` | 校验未通过（IR 不合法；或文件不是合法 JSON，报 `FORGE_E_STRUCTURE`） |
| `2` | 用法或环境错误（未知选项、缺少文件参数、文件读不到、内部异常） |

输出约定：

- 人类可读模式：通过的文件与警告打印到 **stdout**；未通过的文件及其错误打印到 **stderr**（含 `[错误码] 位置: 消息` 与可选 `提示:`）。
- `--json`：打印到 **stdout**。单文件为 `{ file, ok, errors, warnings }`；多文件为 `{ ok, files: [{ file, ok, errors, warnings }, ...] }`。
- 每条诊断都带 `code`、`level`（`error` / `warning`）、`path`（如 `nodes[1].schema.input`、`edges[0].data`、`loops[0].termination`、`contract.budget`），视情况带 `nodeId` / `edgeId` / `loopId` / `hint`。
- `--strict` 只增加 §11.1 留给 P1 的三条模板契约门禁**警告**（不改变退出码）：`weaknesses` 非空、`forbid` 非空、`contractTests ≥ 3`。
- 文件开头的 UTF-8 BOM 会被自动去掉再解析。

---

## 3. 库调用

### 3.1 `validateIR(ir, options?)`

```js
import { validateIR } from "./packages/core-contracts/validate.js";
// 或从包根导入（package.json exports "."）：import { validateIR } from "dsh-spinner";

const result = validateIR(ir);            // { ok, errors, warnings }
const strict = validateIR(ir, { strict: true }); // 附带模板门禁警告
if (!result.ok) {
  for (const e of result.errors) console.error(e.code, e.path, e.message, e.hint ?? "");
}
```

- **纯函数**：不修改入参（深度冻结的 IR 也可以传入）、无 IO、无网络、无子进程、无模型调用、无全局可变状态；同一输入多次调用结果深相等。
- `errors` 是阻断级（`ok === errors.length === 0`），`warnings` 不阻断。
- `ir.schema.json` 也是导出物：`import schema from "./packages/core-contracts/ir.schema.json" with { type: "json" }`（或直接读取文件）。`schema-lite.js` 支持其用到的关键字子集（type / properties / required / items / enum / const / 数值与长度边界 / anyOf / oneOf / allOf / if-then-else / 本地 `$ref`）。

### 3.2 治理器 `arbitrate(request, rules?)` 与 `explain(verdict)`

```js
import { arbitrate, explain } from "./packages/forge-governor/arbitrate.js";
// 或 import { arbitrate } from "dsh-spinner/governor"; import { explain } from "dsh-spinner/governor/explain";

const verdict = arbitrate({ tool: "shell", command: "rm -rf /tmp/build" });
// {
//   verdict: "deny",
//   ruleId: "DANGER_RM_RF",
//   ruleTitle: "破坏性文件删除",
//   why: "递归强制删除（rm -rf 及其等价写法）不可恢复，……",
//   unlockBy: ["human_gate 人工审批（说明删除范围与原因），并先保留可恢复的备份"],
//   alternatives: ["只清理明确的构建产物目录（如 dist/、target/），并先备份", "……"],
//   matchedRules: ["DANGER_RM_RF"]
// }

console.log(explain(verdict));
// 【拒绝】规则 DANGER_RM_RF（破坏性文件删除）：……。解锁方式：……。替代方案：……。
```

**request 形状**（只要求 `tool` 为非空字符串）：

```jsonc
{
  "tool": "shell",                 // 必填；大小写不敏感
  "command": "rm -rf /tmp/x",      // 可选：命令文本（也接受 args 字符串数组）
  "target": "/home/dev/.env",      // 可选：目标路径 / 域名 / 表名
  "url": "http://127.0.0.1:8080",  // 可选：URL
  "paths": [".env"],               // 可选：路径数组
  "//": "url / endpoint / path / args / files 等文本字段都会参与正则匹配"
}
```

**verdict 形状**：`{ verdict: "allow" | "confirm" | "deny", ruleId, ruleTitle, why, unlockBy, alternatives, matchedRules }`。
`allow` 时 `ruleId` / `ruleTitle` 为 `null`，`unlockBy` / `alternatives` / `matchedRules` 为空数组。
请求缺少 `tool` → `{ verdict: "deny", ruleId: "CONTRACT_INVALID", … }`（契约检查不通过默认拒绝）。

**判定顺序（固定，主规范 §3.2）**：

1. **契约检查**：请求必须是带非空 `tool` 的对象；否则 `CONTRACT_INVALID` 拒绝。
2. **硬边界**：按顺序求值规则表，`match.tool`（如果声明）必须命中 `request.tool`，`match.pattern`（如果声明）必须命中请求文本。命中多条时 **deny 优先于 confirm**，同级取规则表中先声明者；`matchedRules` 列出全部命中的规则 id。
3. **软策略**：P0 单规则版为空（契约测试软约束等留给后续阶段）。
4. **裁决**。

**规则是数据不是代码**：默认规则从 `packages/forge-governor/rules/danger.json` 读取（`loadDangerRules()` 返回副本）。`arbitrate(request, rules)` 的第二个参数可传规则数组或 `{ rules: [...] }`，此时**只**使用传入的规则表（不混入默认库），便于测试与后续扩展；规则定义非法（缺字段、非法 verdict、无法编译的正则、flags 含 `g`/`y` 等）会抛 `TypeError` 快速失败。**AI 只能提案，不能执行或改写裁决**——本库不提供任何写规则或绕过裁决的 API；`unlockBy` 只是文本说明，实际解锁（human_gate 审批等）不在 P0 范围内。

`explain(verdict)` 只依据 verdict 字段生成中文句子：规则 id（标题）→ 依据 `why` → 解锁方式 `unlockBy` → 替代方案 `alternatives`；不修改 verdict，不调用模型。`arbitrate.js` 也重新导出了 `explain`。

### 3.3 随包危险动作规则库（`rules/danger.json`，9 条）

| 规则 id | 裁决 | 命中什么 |
|---|---|---|
| `DANGER_RM_RF` | deny | `rm -rf` 及其变体：`-fr`、`-r -f`、`--recursive --force`、选项写在操作数之后（`rm build -rf`）、`args` 数组形式 |
| `DANGER_GIT_FORCE_PUSH` | deny | `git push --force` / `-f` / `--force-with-lease` |
| `DANGER_GIT_RESET_HARD` | deny | `git reset --hard` |
| `DANGER_GIT_BRANCH_DELETE` | deny | `git branch -d / -D / --delete` |
| `DANGER_CREDENTIAL_ACCESS` | deny | `.env` / `.env.*`（`.env.example` 等示例文件除外）、`.ssh`、`id_rsa` / `id_ed25519`、`.npmrc`、`.netrc`、`credentials.json`、`*TOKEN*` / `*SECRET*` / `*PASSWORD*` 变量或字面量、`Bearer <token>` |
| `DANGER_NET_INTRANET` | deny | 内网 / 回环 / 链路本地 / 云元数据地址：`localhost`、`127.0.0.1`、`10/8`、`192.168/16`、`172.16-31/12`、`169.254.169.254` 等 |
| `DANGER_NPM_PUBLISH` | confirm | `npm` / `pnpm` / `yarn publish`（带 `--dry-run` 时放行预演） |
| `DANGER_PUSH_TAGS` | confirm | `git push ... --tags` |
| `DANGER_DEPLOY_PROD` | confirm | 命中 prod / production 的 deploy / rollout / promote，或含「生产 / 线上」的部署 / 发布 |

危险动作一律 `deny`（释放类为 `confirm`），每条规则都带中文 `why`、`unlockBy`（谁能解锁）与 `alternatives`（替代方案）。已知边界：规则是**文本启发式**，不能解析 shell 别名、变量展开、引号内字面量或编码后的命令；它负责"默认拒绝 + 可解释"，不是系统级安全边界。

---

## 4. IR 契约速览

完整结构见 `packages/core-contracts/ir.schema.json`；合法样例见 `fixtures/valid-minimal.json`（3 节点链）与 `fixtures/valid-loop.json`（受控循环）。下面只列规范原文没有逐字给出、P0 实现必须落定的字段约定。

**顶层**：`formatVersion: 1`、`manifest`（`id/name/version/layer`）、`contract`、`graph: { mode: "dataflow", ... }`、`nodes[]`、`edges[]`，可选 `loops[]`、`joins[]`、`bindings[]`、`definitions{}`、`meta{author, source: human|ai|import, contractTests[], changelog[]}`、`org`。

**节点** `{ id, label, kind, ... }`：

| 约定 | 说明 |
|---|---|
| `kind` | P0 只认 12 种：`atom / block / coarse / loop / join / branch / human_gate / outline / set / retrieval / sql / extract`；其它值 → `FORGE_E_STRUCTURE` |
| `id` / `label` | `id`（也就是机器名 name）是 ASCII 机器名且全 IR 唯一；`label` 是界面唯一显示文本（中文默认），不得等于 id，也不得是机器名形态（术语白名单 `token prompt api url http json yaml sql id agent llm` 除外）。缺 `label` 仅警告 `FORGE_W_LABEL_DEFAULTED`（编译期默认生成，P1） |
| `schema` | **每个节点必须声明**：`{ input: <JSON Schema object>, output: <JSON Schema object> }`；端口就是 `properties` 的键。缺任一 → `FORGE_E_SCHEMA_MISSING` |
| `impl` | `atom` 节点必填，即执行器 id；内置执行器（小写比较）：`subagent` / `tool` / `human_gate` / `http` + 原语 `user_input` / `output` + 基础 kind 同名者（`loop/join/branch/set/outline/extract/retrieval/sql`）无需绑定；其它执行器必须在 `bindings[]` 声明 |
| `block` / `coarse` | 必须带 `ref`（指向 `definitions.ref`）与显式的 `inject: string[]`、`export: string[]`：外部边只能连 `inject` 里的端口、只能从 `export` 里的端口引出，且端口必须同时存在于 `schema` 中 |
| `join.strategy` | join 策略解析顺序：`node.join.strategy` → `node.strategy` → `joins[]` 中 `node === id` 或 `id === id` 的条目的 `strategy`。省略 → 警告 `FORGE_W_JOIN_DEFAULTED` 并按 `all` 处理。合法值：`all`、`any`、`quorum(n)`、`nth`（等价 `nth(1)`）、`nth(n)`（n 为正整数） |
| `branch` | `cases: [{ condition, port, priority? }]`、`elsePort`；从分支节点引出的不同端口视为**互斥**（一次只触发一路） |
| `isOutput` | `true` 或 `impl === "output"` 的节点是输出节点，允许没有出边 |
| UserInput | `kind: "atom"` 且 `impl` 匹配 `/^user[_-]?input$/i`；一个模板至多一个 |

**边** `{ id?, from: { node, port }, to: { node, port }, kind, data: { type, ... } }`：`kind ∈ data | control | back-edge`；`data.type` 必须是非空字符串。缺 `kind` 或缺 `data.type` → `FORGE_E_BARE_EDGE`。`data` 里可附加 `shape` / `properties` 等描述，P0 不做形状兼容性推导。

**循环**：环 = 有向图里的强连通分量（含自环）。每个环必须满足：

1. **恰好一个** `kind: "loop"` 的控制器节点；0 个 → 拒绝；多个 → 拒绝；
2. 环内有且仅有 **1 条** `kind: "back-edge"` 的边，且它必须指向该控制器、落在同一个环里；
3. `loops[]` 里有 `{ id, controller, termination, maxIterations?, checkpoint?, budget }`，`termination` 必须是非空字符串或非空对象；
4. 每个循环必须有独立预算 `budget: { tokens, wallMs, cost? }`（非负数）→ 否则 `FORGE_E_BUDGET_MISSING`；
5. `meta.source === "ai"` 时 `maxIterations` 必填且为 ≥ 1 的整数（默认 10，可向上配置）→ 否则 `FORGE_E_UNGUARDED_CYCLE`。

**绑定**：`bindings[]` 条目 `{ executorId, inputPort, sourcePort?, required? }`。对每个使用非内置执行器的 `atom` 节点：至少有一条 `executorId === node.impl` 的绑定，且 `schema.input.required` 中每个端口都要被一条（`required !== false` 的）绑定覆盖 → 否则 `FORGE_E_BINDING_MISSING`。

**嵌套深度**：`block` / `coarse` 节点通过 `definitions[ref] = { layer, nodes[], edges[] }` 引用子图；`layer` 必须与引用它的节点 `kind` 一致。深度按定义递归展开：原子节点深度 1，块/粗节点深度 = 1 + 其定义内节点最大深度；根模板若 `manifest.layer !== "atom"` 再计 1 层。上限 3（atom → block → coarse）；超过 → `FORGE_E_DEPTH_EXCEEDED`；定义直接/间接包含自己 → `FORGE_E_RECURSIVE_REF`。

**静态死锁（`FORGE_E_DEADLOCK`）**：P0 只做可静态判定的部分——沿数据流传播"某个节点被激活前必须已经触发的分支端口"（`branch` 出边附带 `{分支: 端口}`；`join any/quorum/nth` 与循环控制器入口保守地视为无强制门控；`back-edge` 不是激活前置）。对每个节点按所需路数（普通节点或 `join all` = 入边数；`any` / `nth(n)` / `quorum(n)` 分别为 1 / n / n）与"互斥分支约束下最多能同时到达的路数"比较；不足即拒绝，例如：

- `branch → 两条互斥路径 → join(all)`：最多 1 路，但需要 2 路 → 拒绝；改成 `any` / `quorum(1)` 通过。
- `quorum(3)` 但只有 2 条入边 → 拒绝。
- 普通非 join 节点（AND 激活）同时依赖同一分支的两个互斥端口 → 同样拒绝。

这是保守近似：不推断跨分支节点的关联与运行时条件语义；"未报死锁"只表示静态上没发现必然死锁。

**孤儿（`FORGE_E_ORPHAN`）**：从所有入度 0 的节点出发做可达性搜索；不可达节点 → 拒绝。没有出边且不是输出节点的终端节点 → 拒绝。

---

## 5. 错误码表

`errors.js` 的 `ERROR_CODES` 是唯一登记处；诊断里只会出现这里登记过的码。**主规范已登记**列打 ✓ 的码来自主规范 §2.3 / §11.1；其余为 P0 补充的结构类 / 警告码（`[补充]`），或本阶段不产生的预留码（`[预留]`）。

### 错误（阻断）

| 码 | 何时出现 | 路径示例 | 来源 |
|---|---|---|---|
| `FORGE_E_SCHEMA_MISSING` | 节点缺 `schema.input` / `schema.output`，或契约输入输出条目缺 `schema`，或定义内节点缺 schema | `nodes[1].schema.input` | ✓ |
| `FORGE_E_VAR_UNDECLARED` | 边引用了节点 schema 未声明的端口；或连到块节点未 `inject` 的端口 / 从块节点未 `export` 的端口引出 | `edges[0].to.port` | ✓ |
| `FORGE_E_DEPTH_EXCEEDED` | 展开后的嵌套层数 > 3 | `manifest.layer` | ✓ |
| `FORGE_E_UNGUARDED_CYCLE` | 环没有控制器 / 控制器多于 1 个 / 缺 `loops[]` 声明 / `termination` 为空 / 回边数量不为 1 / 回边未指向控制器或未构成环 / AI 循环缺 `maxIterations` | `graph.nodes`、`loops[0].termination`、`loops[0].maxIterations`、`edges[1].to.node` | ✓ |
| `FORGE_E_BARE_EDGE` | 边缺 `kind`（或非法）或缺 `data.type` | `edges[0].data` / `edges[0].kind` | ✓ |
| `FORGE_E_ORPHAN` | 节点不可达；或终端节点没有出边且不是输出节点 | `nodes[3]` | ✓ |
| `FORGE_E_NAME_COLLISION` | 节点 id / 边 id / 循环 id / join id / 状态变量名重复或不是 ASCII 机器名；契约输入输出变量名重复或非法；`label` 等于机器名或是机器名形态（非白名单） | `nodes[1].label` | ✓ |
| `FORGE_E_USERINPUT_MULTIPLE` | UserInput 节点多于 1 个（对第 2 个起逐个报） | `nodes[1].impl` | ✓ |
| `FORGE_E_BINDING_MISSING` | 非内置执行器没有 `bindings[]` 条目，或其必填输入端口未被绑定覆盖 | `nodes[1].impl` | ✓ |
| `FORGE_E_DEADLOCK` | 按上文静态分析，节点所需输入路数大于互斥约束下最大可达路数 | `nodes[4]` | ✓ |
| `FORGE_E_BUDGET_MISSING` | `contract.budget` 缺失或 tokens / wallMs / cost 缺失或非数/负数；或某个 `loops[i].budget` 缺失 / 缺 tokens·wallMs / 非法 | `contract.budget`、`loops[0].budget` | ✓ |
| `FORGE_E_SELF_CERT_FAILED` | 模板契约自证未通过 —— **P1 模板治理启用，本阶段预留，不产生** | — | ✓（预留） |
| `FORGE_E_STRUCTURE` | 结构不合规：`formatVersion` ≠ 1、缺必填字段、类型不符、未知 kind、atom 缺 impl、block/coarse 缺 ref/inject/export、同一控制器被多个 loops 条目声明等 | `formatVersion`、`nodes[1].kind` | [补充] |
| `FORGE_E_DANGLING_EDGE` | 边引用不存在的源/目标节点；`loops[].controller` 或块节点 `ref` 指向不存在的节点/定义 | `edges[0].from.node`、`loops[0].controller`、`nodes[1].ref` | [补充] |
| `FORGE_E_JOIN_STRATEGY_INVALID` | join 策略不是 `all` / `any` / `quorum(n)` / `nth` / `nth(n)`（n 正整数） | `nodes[4]` | [补充] |
| `FORGE_E_RECURSIVE_REF` | `definitions` 循环引用（直接或间接包含自己） | `definitions.<id>` | [补充] |
| `FORGE_E_LAYER_MISMATCH` | block/coarse 节点引用的定义 `layer` 与节点 `kind` 不一致 | `nodes[1].ref` | [补充] |

### 警告（不阻断）

| 码 | 何时出现 | 来源 |
|---|---|---|
| `FORGE_W_JOIN_DEFAULTED` | join 节点未声明策略 → 默认按 `all` 处理 | ✓ |
| `FORGE_W_LABEL_DEFAULTED` | 节点缺少 `label`（编译期默认生成） | [补充] |
| `FORGE_W_TEMPLATE_WEAKNESSES_MISSING` | `--strict`：`contract.weaknesses` 为空/缺失 | [补充]（§11.1 留给 P1） |
| `FORGE_W_TEMPLATE_CONTRACT_TESTS_MISSING` | `--strict`：`contractTests`（`meta.contractTests` 或 `contract.contractTests`）少于 3 条 | [补充]（§11.1 留给 P1） |
| `FORGE_W_TEMPLATE_FORBID_MISSING` | `--strict`：`contract.forbid` 为空/缺失 | [补充]（§11.1 留给 P1） |

正则在匹配前先校验规则定义；`arbitrate` 抛出的 `TypeError` 不是裁决结果，调用方应视为配置错误。规则表内任何一条无法编译都会让整次判定失败，不会静默跳过。

---

## 6. fixtures 一览

| 文件 | 期望 | 覆盖 |
|---|---|---|
| `valid-minimal.json` | 通过，0 警告 | 最小三节点链：UserInput → subagent → output |
| `valid-loop.json` | 通过，0 警告 | 受控循环：控制器 + 终止条件 + 单条回边 + 独立预算 + maxIterations |
| `valid-with-bindings.json` | 通过，0 警告 | 非内置执行器 `custom_summarizer` 的显式绑定 |
| `join-default.json` | 通过，1 警告 | 扇出 → join；未声明策略 → `FORGE_W_JOIN_DEFAULTED` |
| `bare-edge.json` | 拒绝 | 缺 `data`（第 1 条边）、`data.type` 为空（第 2 条边）→ 两个 `FORGE_E_BARE_EDGE` |
| `loop-no-controller.json` | 拒绝 | 自指回边但没有 `kind: loop` 控制器 → `FORGE_E_UNGUARDED_CYCLE` ×2 |
| `two-userinput.json` | 拒绝 | 两个 UserInput → `FORGE_E_USERINPUT_MULTIPLE` |
| `missing-bindings.json` | 拒绝 | 非内置执行器没有任何绑定 → `FORGE_E_BINDING_MISSING` |
| `deadlock.json` | 拒绝 | 互斥分支经两个节点后汇入 `join(all)` → `FORGE_E_DEADLOCK` |
| `orphan-node.json` | 拒绝 | 多了没有出边的非输出节点 → `FORGE_E_ORPHAN` |
| `depth-4.json` | 拒绝 | 根 coarse → block.outer → block.inner → atom（4 层）→ `FORGE_E_DEPTH_EXCEEDED` |
| `schema-missing.json` | 拒绝 | 节点缺输入 schema → `FORGE_E_SCHEMA_MISSING` |
| `name-collision.json` | 拒绝 | `label` 直接写成机器名 → `FORGE_E_NAME_COLLISION` |
| `budget-missing.json` | 拒绝 | `contract.budget` 缺失 → `FORGE_E_BUDGET_MISSING` |
| `var-undeclared.json` | 拒绝 | 块节点未 `inject` 输入端口 → `FORGE_E_VAR_UNDECLARED` |
| `loop-no-termination.json` | 拒绝 | 有控制器/回边/预算，但 `termination` 缺失 → `FORGE_E_UNGUARDED_CYCLE` |
| `ai-loop-no-max.json` | 拒绝 | `meta.source = ai` 且缺 `maxIterations` → `FORGE_E_UNGUARDED_CYCLE` |

其余边界（各策略、递归定义、层不匹配、strict 警告、explain 等）由 `test/` 中基于上述样例的内联变体覆盖；错误码覆盖率测试会在有码未被任何用例产出时失败。

---

## 7. P0 实现约定（随 P1 的 Q2 原样冻结）

主规范只给出字段名与语义，没有给出完整 JSON 形状；以下约定是 P0 为了让 `validateIR` 可判定而选定的，**没有改动任何一条已定决策的语义**，如果主规范另有形状请以主规范为准并告知：

1. **节点端口契约**用 `node.schema.{input,output}`（JSON Schema 对象，端口 = `properties` 的键）。
2. **块变量可见性**用块节点上的 `inject[]` / `export[]`；**子图定义**用 `definitions{}` + 节点 `ref`（而不是内联 body），这样同一块可复用且深度可静态展开。
3. **UserInput 节点**的判定：`kind: "atom"` 且 `impl` 匹配 `user_input`（大小写、`-`/`_` 变体均可）。
4. **join 策略位置**：`node.join.strategy`、`node.strategy`、`joins[]` 条目三处按顺序解析（见 §4）。
5. **`loops[]` 是循环声明的唯一事实来源**，`graph.loopControllers[]` 仅作展示/索引，不参与判定；控制器是 `kind: "loop"` 的节点。
6. **"一个环恰好一条 back-edge"**：主规范写"One back edge + one loop controller"；P0 对 0 条或多条都拒绝。
7. **循环预算**（§3.6）与 **AI 循环 maxIterations**（§2.3 规则 4b）在 `validateIR` 里即阻断，而不只是运行期门禁；循环预算缺失复用 `FORGE_E_BUDGET_MISSING`。
8. **死锁**只实现"分支互斥导致的必然不可激活"与"要求路数多于入边数"两类静态可判定情形（保守近似）。
9. **`meta.source` 缺省视为 `human`**；决定 AI 循环是否必须显式 `maxIterations`。
10. **`nth` 允许省略 `(n)`**，等价 `nth(1)`；`nth(n)` 表示等到第 n 个信号到达。
11. **name / label 规则**：机器名 = `^[A-Za-z_][A-Za-z0-9_.-]*$`；`label` 若是纯机器名形态且不在术语白名单 → 拒绝；白名单默认 `token/prompt/api/url/http/json/yaml/sql/id/agent/llm`（对应 §2.3 规则 8 的"可集中配置白名单"，P0 先内置常量）。
12. **预留未做的事**：
    - `FORGE_E_SELF_CERT_FAILED`、三个模板门禁在 P0 仅为表项 / `--strict` 警告，未做模板契约测试执行器与自证（P1）。
    - §3.2 裁决顺序中的"允许带条件的放行"（例如 `rm -rf` 经 human_gate 审批 + 备份后放行）属于审批/租约流程，不在 `arbitrate` 单规则版内；`arbitrate` 只给出裁决与 `unlockBy` 文案。
    - `definitions` 内部只检查结构、节点 schema 声明、裸边、引用与深度；不递归做根图级别的端口/环/孤儿/绑定检查（定义实例化展开仍未实现，留待后续阶段）。
    - `data` 形状只要求 `type` 非空字符串，不做端口类型兼容性推导。
    - 危险动作规则是正则可判定的子集：§3.5 中"覆盖无备份文件""清空 dataDir""上传本地文件"等依赖上下文/白名单的条目未单独成规则（由 `rm -rf`、发布类、凭据类、内网类规则与人类审批兜底）。

---

## 8. 明确不做（P0 范围外）

调度器 / runState / 自动接线（P2）、方言编译器与方言产物、20 个模板（P1 只做 3 个 starter）、表单/文本 DAG/画布 UI、org 层、评测/漂移/treasury/市场/外部 API、DSH 宿主集成（插件 manifest、Host 服务、工具注册、profile 安装）。P0 只有：IR Schema、`validateIR`、`arbitrate`/`explain`、CLI、fixtures、测试。

---

## 9. 当前状态

- 版本 `0.11.0`（P0 + P1 + P1.5 + P2 runtime + P3a + P3b + P3c + P3d + P4 设置页 UI + P5a 只读画布 v2）；Node 实测 v26.13.0，代码按 Node ≥ 20 只用稳定 API（`Object.hasOwn`、`structuredClone`、`node:test`、`node:` 内置模块）。
- 测试：298 个用例（P0 145 + P1 57 + P1.5 10 + P2 22 + P3a 20 + P3b 9 + P3c 11 + P3d 8 + P4 8 + P5 8）；正常机器全部执行，受限沙箱跳过 1 个真实子进程用例（297 通过）。
- P0 见 `P0-completion-report.md`；P1 见 `P1-completion-report.md` 与 `docs/P1-decisions.md`；P1.5 见 `docs/P1.5-DSH-wrapper.md` 与 §11；P2 见 `P2-completion-report.md`、`docs/P2-runtime.md`、§12；P3a 见 `P3a-completion-report.md`、`docs/P3-align-adapters.md`、§13；P3b 见 `P3b-completion-report.md`、`docs/P3b-dialects.md`、§14；P3c 见 `P3c-completion-report.md`、`docs/P3c-org.md`、§15；P3d 见 `P3d-completion-report.md`、`docs/P3d-org-modes.md`、§16；P4 见 `P4-completion-report.md`、`docs/P4-ui.md`、§17；P5a-v2 见 `P5-completion-report.md`（含 v2 追加）、`docs/P5-canvas.md`、§18。

---

## 10. P1：编译器、投影与启动模板

P1 的决策、字段形状与约定以 `docs/P1-decisions.md` 为准；新增字段：`node.intent`、`contract.failure`、`contract.contractTests`、`contract.minTests`（均为可选，P0 的 IR 不受影响、通用 `validateIR` 行为不变）。

### 10.1 两个新 CLI

```powershell
# 编译：IR → 三方言 prompt 产物（zero-install：node 直接跑）
node packages/forge-cli/bin/forge-compile.js --ir templates/feature-slice.json
node packages/forge-cli/bin/forge-compile.js --ir templates/feature-slice.json --template --json
node packages/forge-cli/bin/forge-compile.js --ir templates/research-brief.json --out .\out
node packages/forge-cli/bin/forge-compile.js --ir templates/repair-review-merge.json --dialect deepseek --json

# 投影（只读）：form（纯 JSON）/ dag（文本）/ mermaid
node packages/forge-cli/bin/forge-project.js templates/research-brief.json --format form
node packages/forge-cli/bin/forge-project.js templates/research-brief.json --format dag
node packages/forge-cli/bin/forge-project.js templates/research-brief.json --format mermaid --json
```

- **`forge-compile`**：`--ir <file>`（或位置参数）、`--dialect <id[,id]>`（缺省全部内置方言）、`--out <dir>`、`--template`（先过模板门禁）、`--strict`（否定式指令超限升级为错误）、`--json`、`--help`。退出码：0 成功 / 1 校验·门禁·编译失败 / 2 用法或环境错误。
  - `--json`：编译全部方言（或无 `--out` 的多方言）→ `{ ok:true, contractHash, warnings, artifacts }`；单个 `--dialect` 且不带 `--out` → 直接输出该方言的 artifact；`--out` 时附 `files`。
  - `--out`：写出 `<manifest.id>.<dialect>.prompt.md`（3 个）与 `manifest.json`（`contractHash`、每个产物的 `file/promptDigest/tokenEstimate/nodeCount`）。
- **`forge-project`**：`<file> --format form|dag|mermaid [--json]`（缺省 `form`）。退出码同前（1 = IR 校验未通过；2 = 用法或读文件错误）。`form` 输出纯 JSON；`dag`/`mermaid` 输出文本，`--json` 时包为 `{ format, text }`。**只读**：绝不改写 IR 文件；用户可见文本只用 `label`，机器名只作 `internalName` 附带。

### 10.2 库调用

```js
import { compile, compileAll, validateTemplate, projectForm, projectTextDag, toMermaid,
         contractHash, canonicalJson, verifyContractHash, scanDialectPollution } from "./packages/forge-authoring/index.js";
// 或深导入（package.json exports）：
//   "dsh-spinner/authoring"                 → index.js
//   "dsh-spinner/authoring/compiler"        → compile / compileAll / estimateTokens / countNegativeInstructions / …
//   "dsh-spinner/authoring/contract"        → canonicalJson / contractCore / contractHash / verifyContractHash
//   "dsh-spinner/authoring/template"        → validateTemplate / evaluateAssertion
//   "dsh-spinner/authoring/projection"      → projectForm / projectTextDag / toMermaid / irDigest
//   "dsh-spinner/authoring/dialects"        → loadDialects / loadDialect / validateDialectDescriptor / BUILTIN_DIALECT_IDS
//   "dsh-spinner/authoring/sanitize"        → sanitizeIntentText / scanText
//   "dsh-spinner/authoring/lint"            → scanDialectPollution / collectIntentTexts / validateIntentShape

const artifacts = compileAll(ir, { strict: true, now: "2026-12-18T00:00:00.000Z" }); // { ok, errors, warnings, contractHash, artifacts }
const one = compile(ir, "claude", { strict: false });                                 // { ok, errors, warnings, artifact? }
const gate = validateTemplate(ir);                                                    // { ok, errors, warnings }
const form = projectForm(ir);                                                         // 纯 JSON
const text = projectTextDag(ir);                                                      // 只读文本 DAG
```

**编译管线**：`validateIR` → 净化 intent（`sanitizeIntent`）→ 注入契约核心 → 方言渲染（`dialects/<id>.json` 数据驱动）→ 校验（占位符 / 契约块 / 预算）→ seal（`promptDigest`、`generatedAt`）。全部纯函数；可传 `options.now` 得到字节级可复现的产物；不联网、不调模型、不执行子进程。

**artifact 形状**：`{ schemaVersion: 1, kind: "dsh-spinner-compiled-prompt", generator, dialect: {id,label,targetModelFamily}, targetModel, manifest, contractHash, contractSnapshot, canonicalContract, prompt, promptDigest, tokenEstimate, tokenEstimator, nodes: [{id,kind,label,promptDigest,tokenEstimate,prompt}], generatedAt }`。

### 10.3 契约核心与契约哈希（Q3）

- `contractCore(ir) = { contract: ir.contract 去掉 contractTests（其余全量，含 failure / minTests 等）, boundaries: 节点按 id 升序，各取边界字段 }`。边界字段：`id kind impl schema bounds isolation onError errorPort defaultOutput isOutput question requiredParams resumeSchema maxAsks join strategy outputMapping cases elsePort fanout over as concurrency maxItems contextScope memoryScope`。**不含** `label`、`node.intent`、方言相关键、`meta`、`contractTests`、`inputMapping`。`outputMapping` 自 P3a 起纳入边界（改 join 输出映射 = 改契约；三个模板哈希因此更新，见 §10.6）。
- `canonicalJson`：对象键排序、无空白、字符串 NFC、`-0 → 0`、数组保序、`undefined` 字段省略；NaN/Infinity/BigInt/函数/非纯对象抛 `TypeError`。
- `contractHash = "sha256:" + sha256(canonicalJson(contractCore))`。**五种**黄金哈希固定（在 `test/p1.contract.test.js` 与 `test/p1.templates.test.js` 断言）；全部方言产物（P3b 后 8 个内置 + 自定义）的 `contractHash` / `contractSnapshot` / `canonicalContract` 逐字节一致。
- `verifyContractHash(artifact)` 用产物自身的 `contractSnapshot` 重算并比对 `contractHash`；篡改哈希、篡改快照、缺快照 → `FORGE_E_CONTRACT_HASH_MISMATCH`。

### 10.4 方言（数据驱动；P1 三方言 → P3b 八内置 + 自定义加载）

`packages/forge-authoring/dialects/{deepseek,claude,gpt,gemini,kimi,qwen,grok,generic}.json`：每个文件声明 `id / label / targetModelFamily / description / style{tone,languagePolicy,reasoningPolicy,outputFormat,roles} / blocks{contractOpen,contractClose,nodeOpen,nodeClose,promptOpen,promptClose} / contractTitle / taskTitle / outputContractTitle / intentTitles{goal,context,constraints,acceptance,prohibitions} / rules[] / outputContract[]`。渲染器只按这些数据拼装，没有 `if dialect === …` 分支：

- **deepseek**：Markdown 分区 + `<!-- dsh-spinner:contract:begin/end -->` 契约块 + `### 节点 {{title}}`。
- **claude**：XML 风格 `<contract>…</contract>`、`<node id="{{id}}"><title>{{title}}</title>`、`<instructions>`。
- **gpt**：分层 Markdown + `<!-- CONTRACT:BEGIN/END -->` + `## Node: {{title}} ({{id}})` + 输出自检清单。
- **gemini**：先声明思考层级（浅 / 中 / 深）+ 正面要求与简短示例 + `<!-- GEMINI:CONTRACT:BEGIN/END -->`。
- **kimi**：长文四要素（任务 / 材料 / 约束 / 输出）+ 章节锚点 + `==== CONTRACT BEGIN/END ====`。
- **qwen**：五段式（背景 / 任务 / 步骤 / 输出 / 校验）+ ASCII 分隔线 `========== 契约开始/结束 ==========`，层级不超过两级。
- **grok**：首段先声明模式（分析 / 创作 / 裁决）+ `----- CONTRACT BEGIN/END -----`。
- **generic**：OpenAI 兼容兜底：最小结构 + 显式输出要求 + `[CONTRACT BEGIN/END]`。

八种方言的契约块内都是 `canonicalContract` 原文；编译器从渲染结果中重新抽取契约块并核对 `contractHash`，不一致 → `FORGE_E_COMPILE_CONTRACT_MISMATCH`。默认加载内置 8 方言；未知方言 → `FORGE_E_COMPILE_DIALECT_UNKNOWN`；描述不合法 → `FORGE_E_DIALECT_INVALID`（`validateDialectDescriptor`）。`compile(ir, id, { dialects })` 可注入方言表；自定义方言通过 **§14 的 `loadCustomDialects` / `loadAllDialects`** 从 `<DSH_HOME 或 ~/.dsh>/forge/dialects/*.json` 加载（字段完整 + 契约一致性两项检查）。

### 10.5 净化 / 污染扫描 / 否定式指令上限

- **`node.intent`**：`{ goal(必填), context?, constraints?[], acceptance?[], prohibitions?[] }`，只写纯意图。
- **净化器** `sanitizeIntentText`：移除角色扮演（你现在是… / 扮演 / Act as…）、模型名（DeepSeek/Claude/GPT/…）、供应商技巧（深度思考模式、输出推理过程 / 思维链、`<think>`、JSON/XML/Markdown 模式…）与方言标记（任何方言的 shell 标记）；记录 `removed[{kind,matched}]`。发生移除的节点编译产出 `FORGE_W_COMPILE_SANITIZED`；净化后 `goal` 为空 → `FORGE_E_COMPILE_EMPTY_INTENT`。
- **污染扫描** `scanDialectPollution(ir)`：对全部 intent 文本只读扫描，命中 `{nodeId,field,index?,kind,matched}`；`validateTemplate` 发现命中即 `FORGE_E_TEMPLATE_GATE`。通用 `validateIR` 不阻断污染（P0 行为不变）。
- **否定式指令**：计数 = `intent.prohibitions` 每条 + `goal/context/constraints/acceptance` 中以否定词（不要/不得/禁止/严禁/不能/不可/避免/…/never/do not/avoid…）开头的句子；**上限 2**。默认 `FORGE_W_COMPILE_NEGATIVE_LIMIT` 警告；`--strict` / `compile(..., {strict:true})` 升级为 `FORGE_E_COMPILE_NEGATIVE_LIMIT` 错误。`contract.forbid` 是契约硬边界，不计入此上限。
- **占位符**：`{{title}}` / `{{id}}` 是方言外壳令牌；渲染完成后残留任何 `{{…}}` → `FORGE_E_COMPILE_UNRESOLVED_PLACEHOLDER`。
- **token 估算**：`ceil(cjkChars × 0.8 + otherChars ÷ 4)`（估算器 id `heuristic-cjk+ascii-v1`），确定性、离线；单节点 prompt 与整份产物都不得超过 `contract.budget.tokens`，`compileAll` 还要求同一 IR 的全部方言产物合计不超过预算 → 否则 `FORGE_E_COMPILE_BUDGET_EXCEEDED`。偏差 ≤20% 的实测按 Q6 推迟到 P2。

### 10.6 模板门禁 `validateTemplate(ir)` 与三个启动模板

`validateTemplate` = `validateIR(ir)` + 模板级阻断项（全部 `FORGE_E_TEMPLATE_GATE`）：`manifest.layer === "coarse"` 且 `reserved !== true`；`contract.weaknesses / forbid / acceptance` 各至少一条非空；合法的 `contract.failure{on[],fallback}`；`contract.contractTests` ≥ 3 条（`id` 唯一、`description` 非空、`assert` 求值为真）；至少一个带 `intent` 的可编译节点；intent 零方言污染。`FORGE_E_SELF_CERT_FAILED` 仍为 P2 预留，不产生。

`contractTests[].assert` 支持的本地确定性断言（不调模型、不执行 IR）：`node-exists` / `node-field` / `node-schema-required` / `edge-exists` / `path-exists` / `no-path` / `port-no-path` / `loop-guarded` / `ir-field`（参数见 `docs/P1-decisions.md` §2）。

| 模板 | 文件 | 看家断言（自带的 contractTests） | 契约哈希 |
|---|---|---|---|
| 故障修复·评审后合并 | `templates/repair-review-merge.json` | 验证未通过端口不可达 merge；验证通过可经人工确认到 merge；fix / merge 隔离；human_gate maxAsks=2 | `sha256:5a965f27…52b3` |
| 证据研究简报 | `templates/research-brief.json` | 文档与网络并行检索且 `all` 汇合；冲突分支必进人工裁决；网页检索失败降级；cover-gap 补检 | `sha256:4a99f1ef…2ca4` |
| 功能切片交付 | `templates/feature-slice.json` | 契约缺失端口不可达实现；验收失败端口不可达 merge；minTests=3；implement / merge 隔离；两个条件分支 | `sha256:edbf853d…4d73` |

> 说明：三个模板的同类硬边界都写成了可执行的 `contractTests` 断言，**不是**只写在 `forbid` 文本里；完整哈希见 `test/p1.templates.test.js` 的 `GOLDEN`。

### 10.7 P1 新增错误 / 警告码（`ERROR_CODES[*].producedBy` 标明归属）

| 码 | 归属 | 触发 |
|---|---|---|
| `FORGE_E_CONTRACT_HASH_MISMATCH` | `verifyContractHash` | 产物契约哈希 / 快照不一致或缺失 |
| `FORGE_E_DIALECT_INVALID` | `validateDialectDescriptor` | 方言描述不合法 / 方言文件缺失或坏 JSON |
| `FORGE_E_TEMPLATE_GATE` | `validateTemplate` | 模板门禁未通过（见 10.6） |
| `FORGE_E_COMPILE_DIALECT_UNKNOWN` | `compile` | 方言不在注册表 / 未指定 |
| `FORGE_E_COMPILE_UNRESOLVED_PLACEHOLDER` | `compile` | 渲染结果残留 `{{…}}` |
| `FORGE_E_COMPILE_BUDGET_EXCEEDED` | `compile` | 单节点 / 整份 / 全部方言合计 token 估算超预算 |
| `FORGE_E_COMPILE_CONTRACT_MISMATCH` | `compile` | 从产物抽出的契约块与 canonical 文本或哈希不一致 |
| `FORGE_E_COMPILE_NEGATIVE_LIMIT` | `compile`（strict） | 否定式指令超过上限 |
| `FORGE_E_COMPILE_EMPTY_INTENT` | `compile` | 净化后 intent.goal 为空 |
| `FORGE_W_COMPILE_NEGATIVE_LIMIT` | `compile` | 否定式指令超过上限（非 strict，仅警告） |
| `FORGE_W_COMPILE_SANITIZED` | `compile` | 净化器移除了角色扮演 / 模型名 / 方言标记 / 供应商技巧 |

P0 的 22 个码不变；`validateIR` 的码由 P0 测试负责覆盖，`producedBy` 指向其它入口的码由 P1 测试负责覆盖（`test/validate.test.js` 的覆盖用例按 `producedBy` 过滤）。

### 10.8 P1 明确不做

DSH 宿主薄封装（按 Q7 放 P1 之后）、真实 runtime / 适配器 / UI 面板、其余 5 方言、其余 17 模板与 reserved 模板入库、自定义方言加载器、模板 `contractTests` 的真实重跑（需 runtime）、token 偏差实测（P2）。**（注：其余 5 方言与自定义方言加载器已由 P3b 交付，见 §14；其余 17 模板 / UI / contractTests 真跑 / token 实测仍未做。）**

---

## 11. DSH Host 薄封装（P1.5，v0.3.0）

按 Q7 在 P1 之后补的 **可加载 DSH bundle**；不改 P1 纯库，只加一层 Host 适配：

- `package.json`：`main` 与 `exports["."]` 指向 `./index.js`；`dsh.bundle.patch = ./cordis.patch.yml`；`files` 收好运行所需文件。
- `cordis.patch.yml`：`- insert: - id: spinner / name: "dsh-spinner" / config: {}`（可选 config：`root`、`templatesDir`）。
- `index.js`：库的命名导出 + 插件 `name = "dsh-spinner"` / `inject = ["tools"]` / `apply(ctx, config)`。根入口**不再默认导出 `validateIR`**（请改从 `dsh-spinner/validate` 默认导入）；命名导出 `validateIR / compile / contractHash / …` 照旧。
- `src/dsh/plugin.js`：在 `ctx.effect` 内注册三个工具并在卸载时释放；没有 `tools` 服务时只 warn 不抛错；不注册 systemPrompt、不提供 service、不写文件、不联网、不调模型、不调度。

### 11.1 三个工具

| 工具 | 作用 | 参数 | 返回 |
|---|---|---|---|
| `spinner_validate` | `validateIR`；`gate=true` 时改用 `validateTemplate` | 来源三选一：`ir` / `file` / `template`；`gate`；`strict`（仅非 gate） | `{ok, gate, source, errors[], warnings[], contractHash?, irDigest?}` |
| `spinner_compile` | 编译为方言 prompt 产物（净化 → 契约 → 方言渲染 → 校验 → seal） | 来源三选一 + `dialect`（省略 = 全部内置 8 个；或 deepseek / claude / gpt / gemini / kimi / qwen / grok / generic）、`gate`（先过模板门禁）、`strict`、`now`（可选 ISO，复现 generatedAt） | `{ok, source, contractHash, errors[], warnings[], artifacts[]}`（artifact 结构见 §10.2） |
| `spinner_project` | 只读投影 | 来源三选一 + `format`（`form` 默认 / `dag` / `mermaid`） | `{ok, format, source, warnings[], form?}` 或 `{..., text?}`；失败 `{ok:false, errors[]}` |

**来源三选一**：`ir` = 内联 IR 对象或 IR JSON 字符串；`file` = IR JSON 路径（绝对路径；相对路径依次在 当前工作目录、`config.root`、`context.cwd` / `workspaceDir` / `workspace` / `session.cwd` 下解析）；`template` = 内置 starter 名 `feature-slice | repair-review-merge | research-brief`（也接受 `tpl.` 前缀）。同时给多个来源或一个都不给 → `SPINNER_E_INPUT`。

**错误都是值**：工具 `execute` 永远返回 JSON 字符串（不向工具边界抛异常）；校验 / 编译 / 投影错误沿用 `FORGE_*` 码；输入类错误用 `SPINNER_E_INPUT`；意外异常收敛为 `SPINNER_E_INTERNAL`。

### 11.2 安装状态与方式

- **2026-12-18 已安装进 desktop profile**：对本地包目录执行 `plugin_manager.install_bundle` 一次成功（`application: applied`，无需重启）——profile `package.json` 出现 `"dsh-spinner": "link:D:/86135/Documents/dsh/workspace/dsh-spinner"` 且 bundles 列表加入 `dsh-spinner`；当前会话的工具列表已出现 `spinner_validate / spinner_compile / spinner_project`。
- 卸载 / 禁用：用 `plugin_manager` 的卸载动作，或在 profile 的 `cordis.patch.yml` 写 `- id: spinner / disabled: true`。fake ctx 的注册 / 卸载 / 输入解析测试（`test/dsh-plugin.test.js`，10 个用例）继续有效。
- 只读边界：三个工具不写任何文件（只读取指定 IR / 内置模板）；`file` 可读宿主进程有权限读的 IR 文件，属正常的本地配置信任边界。

### 11.3 验证

- 全套测试：**212 项，211 通过、1 跳过、0 失败**（P1.5 新增 10 项 `test/dsh-plugin.test.js`）。
- 已实测：`import("dsh-spinner")` → `name=dsh-spinner`、`apply=function`、`PLUGIN_VERSION=0.3.0`；`import("dsh-spinner/validate")` 默认导出仍为函数；`dsh-spinner/authoring/compiler` 等子路径可导入。
- **真实宿主实测（2026-12-18，desktop profile，`application: applied`）**：
  - `spinner_validate {template:"feature-slice", gate:true}` → `ok:true, gate:true, errors:[], warnings:[], contractHash:sha256:ef2f77e8…cf7d`（P1.5 当时值；P3a 后为 `sha256:edbf853d…4d73`）
  - `spinner_project {template:"research-brief", format:"mermaid"}` → `ok:true, format:"mermaid"`，输出 19 个节点 + 37 条边的 flowchart，首行 `flowchart TD`
  - `spinner_compile {template:"feature-slice", dialect:"deepseek", gate:true, now:"2026-12-18T00:00:00.000Z"}` → `ok:true`，1 份产物，`contractHash` 同上，`tokenEstimate:2475`，`generatedAt` 为传入值，6 个节点 prompt

### 11.4 明确不做

UI 配置面板 / 设置页、systemPrompt 注入、runtime / 适配器 / 自动调度、把工具调用写回 IR 或自动执行编译产物——这些都不属于薄封装。

---

## 12. P2 runtime：`forge-runtime`（v0.4.0）

按主规范 §4 / §12 P2 行交付的第一个可用子集：调度器 + runState + auto-wire + `subagent` / `human_gate` 适配器 + 单环试跑与检查点。仍不调模型、不起子进程；真正执行由注入的适配器负责。详细契约见 `docs/P2-runtime.md`，验收见 `P2-completion-report.md`。

### 12.1 导入

```js
import { createRuntime, createSubagentAdapter, planWiring, autoWire } from "dsh-spinner/runtime";
// 或深导入：dsh-spinner/runtime/scheduler · /runtime/runtime · /runtime/runState · /runtime/adapters · /runtime/autoWire · /runtime/expr

const rt = createRuntime();                                   // 独立实例（推荐）
const id = rt.start(ir, { adapters: [adapter], input: { request: "..." }, lease: { concurrency: 4 } });
```

`dsh-spinner/runtime` 同时导出默认单例的便捷函数 `start / pause / resume / step / stop / state / checkpoint / resumeGate / replay / listRuns / getRunSnapshot`。

### 12.2 运行时 API（主规范 §4.2）

| 方法 | 说明 |
|---|---|
| `start(ir, options)` → `runId` | 先 `validateIR`（不通过抛 `RuntimeError`，`code` = 第一个 `FORGE_*`，`diagnostics` 带全部错误）；默认 `requireWired` 检查未接线节点（`UNWIRED_NODES`，带 `wiringPlan`）。`options`: `adapters[]`、`input`（给 `user_input`）、`lease / budget`（`tokens / cost / wallMs / concurrency`；覆盖契约预算）、`clock()` 或 `now`（可注入时钟）、`onEvent(evt)`、`checkpointStore.save(snapshot)`、`autoRun`（默认 true）、`requireWired`（默认 true） |
| `pause(runId)` / `resume(runId)` | 暂停后不再启动新节点，运行中的适配器可完成；恢复后继续。返回 boolean（状态不对时为 false） |
| `step(runId)` → `Promise<state>` | 只在 `autoRun:false` 时一取一用：推进一个循环动作或一波就绪节点，等这一波离开 running（human_gate 进入 waiting 也算本波结束）。自动推进中调用抛 `RUN_DRIVING`，还有节点在跑抛 `RUN_BUSY` |
| `stop(runId, {reason})` | 向运行中适配器发取消（`token.cancel` / `AbortSignal` / 适配器 `cancel`），未启动节点记 `skipped`，状态 `stopped`；之后任何结果都不再写成功 |
| `state(runId)` | 返回状态深拷贝（见 12.3） |
| `checkpoint(runId, reason?)` | 手动落检查点（返回 snapshot；写入失败则中止 run：`CHECKPOINT_FAILED`） |
| `resumeGate(runId, {eventId, data})` | 恢复等待中的 `human_gate`，`data` 成为该节点输出；空白/未知 `eventId` 返回 `{ok:false, error:{code:"GATE_EVENT_REQUIRED"/"GATE_NOT_FOUND"}}` |
| `replay(runId, {toNode?})` | **只读重放**：从检查点取状态副本再跑 `next()`，只做规则与投影；不调适配器、不写检查点、不发事件、不改当前 run。返回 `{ok, checkpointIndex, reason, state, next, adapterCalls:0, sideEffects:0}` |
| `getRunSnapshot(runId)` / `listRuns()` | 调试/观测：状态 + 事件 + 检查点索引 |

### 12.3 状态与调度语义

- **状态**：`{runId, status, startedAt, finishedAt, activeMs, nodes:{id:{state, output?, error?, inputs?, attempts?, selectedPort?, gate?, fallback?}}, loops:{controller:{phase, iteration, entry, bodyValue, startedAt}}, usage:{total:{tokens,cost,calls}, loops:{}}, budget, iteration, reason, error}`。节点状态：`idle → running → completed | failed | waiting | cancelled | skipped`。终态 `status`：`completed | failed | stopped | budget-exhausted`（终态时仍 idle 的节点统一记 `skipped`）。
- **`next(state, ir)` 是纯函数**：节点按 id 排序、边按规范化 key 排序，因此打乱 IR 的 `nodes` / `edges` 数组得到相同决策；不修改 state / ir、不读时钟。返回 `{ready[], loopActions[], blocked[], running[], waiting[], complete}`。
- **并行**：同一轮所有 `ready` 节点在 `concurrency`（`lease.concurrency`，默认 4）内同时启动；`usage.total.calls` 每次适配器调用 +1。
- **输入与分支**：普通节点（atom / branch / human_gate）需要全部入边 active（`AND`）；`branch` 按 `cases` 顺序求值，第一个为真的输出端口被选中（其余端口永久 inactive），否则走 `elsePort`（无 else 且无命中 → `BRANCH_NO_MATCH` 失败）；控制边送到下游的值是 `true`。
- **join**：`all`（默认）等全部入边 active；`any` 任一到达即启动；`quorum(n)` 至少 n 路到达即启动；`nth` / `nth(n)` 视作 quorum。被阻断的入边不计（分支未选中的端口）。
- **循环**：`loops[]` 是唯一事实来源。`loop-start` 进入第 1 轮并落检查点；每轮 `body` 节点拿到 entry 值并重置为 idle；body 某节点完成后从 `back-edge` 回到控制器，调度器用 `termination.expression` 在作用域 `{…entry, …feedback 对象字段, feedback, iteration}` 下求值：真 → `loop-finish`（`done` 输出取 feedback 的 `done/text/result/value/merged/answer` 或标量 feedback，否则 entry）；假且未到 `maxIterations` → `loop-next`（重置 body、迭代 +1、再落检查点）；达到 `maxIterations` 仍假 → `failed / LOOP_MAX_ITERATIONS`。
- **终止条件**：当没有 `ready`、没有循环动作、没有 running、没有 waiting、且至少一个 output 节点完成时 `complete=true` → `completed`；否则无进展 → `failed / NO_PROGRESS`（当有 `human_gate` 在等待时不判失败，等 `resumeGate`）。
- **输出节点**：`impl=user_input` 输出 `input`；`isOutput` / `impl=output` 节点输出其全部入参；`join` 节点有 `outputMapping` 时按显式映射求值（P3a，见 §13）；没有 `outputMapping` 的旧 IR / fixtures 才走 P2 兜底语义（同名端口取值 / 单输出端口取唯一输入 / 否则并入输入对象）。

### 12.4 适配器

- **契约**：`{name?, canHandle(node) → boolean, execute(node, input, ctx) → output|Promise, cancel?(token, ctx)?}`；`output` 应为对象（标量会被包成 `{value}`）。运行时按 `adapters` 顺序取第一个 `canHandle(node)===true` 的适配器。
- **内置工厂**：`createSubagentAdapter({run, cancel?})`（`run(node, input, ctx)` 调子代理）；`createToolAdapter` 与 `createHttpAdapter`（P3a 完整版，见 §13.3）；内置 `human_gate` 适配器（无需用户提供）。
- **ctx**：`{runId, nodeId, token, signal, state() → 状态副本, consume({tokens?, cost?, calls?}) → boolean, requestHumanGate(node, input), emit(evt)}`。
- **取消**：`stop` / 预算耗尽触发 `token.cancel(reason)` → `AbortSignal` abort、适配器 `cancel(token, ctx)`、等待中的 gate reject；之后适配器即使正常返回，节点也只记 `cancelled` / `failed`，不写成功。
- **失败处理**：节点抛错且 `onError === "default"` 且有 `defaultOutput` → 节点 `completed` + `fallback:true`，`error` 保留原因，图继续；否则节点 `failed`、run `failed`（`error.code` 取异常 `code` 或 `ADAPTER_FAILED`）。`bounds.timeoutMs` 生效（超时 `TIMEOUT` 并按上一条处理）；`bounds.retries` P2 尚未实现。
- **human_gate**：节点进入 `waiting`，`state.nodes[id].gate = {eventId, question, maxAsks?, requiredParams?, resumeSchema?, input}`，并发 `node/waiting` 事件；`resumeGate(runId, {eventId, data})` 后节点以 `data` 为输出继续。等待期间 `pause` 仍生效：gate 恢复只让该节点完成，不会越权启动后继节点；`resume(runId)` 后继续。

### 12.5 预算与检查点

- **总预算**：`contract.budget` 可用 `options.budget` / `options.lease` 覆盖；`ctx.consume({tokens, cost})` 累加 `usage.total` 与所属循环的 `usage.loops[loop.id]`；总量超限 → `budget-exhausted`（`error:{code:"BUDGET_EXHAUSTED", resource:"tokens"|"cost"}`），正在运行的适配器被取消，超限节点不计成功，未启动节点 `skipped`。`clock() - startedAt >= wallMs` 也同样中止（`resource:"wallMs"`）。
- **循环独立预算**：`loops[i].budget.tokens / cost / wallMs` 单独判定（`resource:"loop-tokens" | "loop-cost" | "loop-wallMs"`）；总预算不超但循环预算超 → 只停这个 run。
- **检查点**：`loop-start` / `loop-next` 每轮自动落一次（`reason:"loop-round"`），手动 `checkpoint(runId, reason)` 可另落；快照为 JSON 可序列化的 `{schemaVersion:1, runId, seq, reason, nodeId?, createdAt, state}`，传给 `checkpointStore.save(snapshot)`；写入抛错 → `failed / CHECKPOINT_FAILED`，不执行后续节点。`replay` 只从内存里已保存的检查点做无副作用投影。

### 12.6 auto-wire

- `planWiring(ir, {adapters, concurrency?})` → `{ir, nodes[], unwired[], conflicts[], candidates[], audit[], runtimeNodes[], summary, canRun}`。按 kind/impl 推荐适配器（`atom impl=subagent` → subagent；`human_gate` → 内置 human_gate；`user_input / output / branch / join / loop` → runtime 系统节点）；没有对应适配器的节点进 `unwired`；缺失的输入端口按「同名输出端口」找候选：唯一候选给 `suggested`，多个候选进 `conflicts`（需人工选），**不自动加边、不改 inputMapping**。
- `autoWire(ir, {adapters})` → `{ir（副本）, wiringPlan, audit}`：只做「缺失 impl 的推荐填充」（`kind=llm → subagent`、`tool → tool`、`http → http`，或 atom 带 `adapterKind`）；不修改入参、不自动接线。`runtime.start` 的 `requireWired` 默认复用 `planWiring`。

### 12.7 P2 测试

`test/p2.runtime.test.js`（9）、`test/p2.loop.test.js`（6）、`test/p2.human-gate-e2e.test.js`（2）、`test/p2.autowire.test.js`（5），共 22 项，全部确定性、无模型、无网络。详见 `P2-completion-report.md`。

---

## 13. P3a：join 输出映射对齐 + 完整 tool / http 适配器（v0.5.0）

解决 P2 报告 §4.7 / §6 的两项遗留：模板里部分 join 的输出语义不完整；`tool` / `http` 适配器只有占位。详细设计见 `docs/P3-align-adapters.md`，验收见 `P3a-completion-report.md`。

### 13.1 `node.outputMapping`（join 输出映射）

IR Schema 早已允许节点上的 `outputMapping` 对象；P3a 给它确定语义并纳入 `contractCore`（改映射 → `contractHash` 改变）。键 = 输出端口名（必须恰好覆盖 `schema.output.properties` 的端口），值 = 表达式：

| 表达式 | 语义 |
|---|---|
| 字面量（字符串 / 数字 / 布尔 / null / 数组） | 常量 |
| `{ "from": "<输入端口>" }` | 取输入值（端口不存在 → `undefined`）；返回克隆 |
| `{ "const": <任意 JSON 值> }` | 常量 |
| `{ "coalesce": [<引用或表达式>…], "default"?: <值> }` | 第一个非 `undefined` / `null` 的值；`false`/`0`/`""`/`[]` 都算有值；全空取 `default` |
| `{ "concat": [<引用或表达式>…], "unique"?: true }` | 扁平拼接数组/标量（跳过 undefined/null）；`unique:true` 按稳定键去重、保留首次出现 |
| `{ "length": <引用或表达式> }` | 数组长度 / 字符串长度 / 对象键数；`undefined`/`null` → `0` |

在 `concat` / `coalesce` 数组里，字符串元素视为输入端口引用；字面量字符串请写 `{ "const": "..." }`。表达式可嵌套（如 `{ "length": { "concat": ["docs","web"], "unique": true } }`）。**不互相引用输出端口**，因此与键序无关。无 `eval` / 无函数。运行时校验：缺少输出端口 / 含未声明端口 / 未知表达式 → 节点失败 `JOIN_MAPPING_INVALID`（`MappingError`，`path` 指向端口），整体 `failed`，不静默产出 `undefined`。没有 `outputMapping` 的旧 IR / fixtures 继续走 P2 兜底语义。

三个模板的 join 已全部显式映射（机器可读定义在各自 JSON）：

| 模板 | join | outputMapping 摘要 |
|---|---|---|
| feature-slice | `final_join` | `final_text = coalesce(merged, default:"未交付：契约缺失或验收未通过")` |
| repair-review-merge | `info_join` | `report_ready = coalesce(clarification, default:"复现信息充分，无需补充")` |
| repair-review-merge | `merge_join` | `final_report = coalesce(merged, default:"修复未合并：验证未通过或无法复现")` |
| research-brief | `merge_sources` | `merged = concat(docs, web) unique`；`source_count = length(concat(...) unique)` |
| research-brief | `clean_gate` | `combined = from(merged)`；`rounds = 1` |
| research-brief | `followup_merge` | `combined = concat(first_pass, extra_sources) unique`；`rounds = 2` |
| research-brief | `evidence_join` | `combined = coalesce(clean_combined, followup_combined)`；`rounds = coalesce(clean_rounds, followup_rounds)`（新增 `clean_gate.rounds → clean_rounds`、`followup_merge.rounds → followup_rounds` 两条数据边与对应输入端口） |
| research-brief | `review_join` | `review_note = coalesce(review_done, default:"无冲突：无需人工裁决")` |

**新模板契约哈希**（旧值见 P1 报告；P3a 因 `outputMapping` 进入契约边界而更新）：feature-slice `sha256:edbf853d…4d73`；repair-review-merge `sha256:5a965f27…52b3`；research-brief `sha256:4a99f1ef…2ca4`；valid-minimal `sha256:3ed5c0fa…400a`（其 `outputMapping` 此前不计入，现计入）；valid-loop 不变 `sha256:8b860fa7…d4af5`。

### 13.2 `createToolAdapter`

```js
import { createToolAdapter } from "dsh-spinner/runtime";
const adapter = createToolAdapter({
  invoke: async (toolName, args, ctx) => ({ ... }), // ctx = 运行时的 ctx + {node, input, signal, token}
  cancel: (token, ctx) => {},                      // 可选；stop / 预算耗尽时转发
  canHandle: (node) => node.impl === "tool",        // 可选；默认接 impl=tool 或 kind=tool
  name: "tool"
});
```

- **工具名**：`node.tool` → `node.toolName` → `node.params.tool` → `node.params.name`（去首尾空白）；都没有 → `TOOL_NAME_MISSING`。
- **参数**：`node.toolArgs`（或 `node.arguments`），否则整个 `input` 对象。
- **取消**：`ctx.signal`（运行时 abort）、`token` 透传；本适配器的 `cancel(token, ctx)` 转发给注入的 `cancel`。真实的 DSH 工具执行器应在 `invoke` 内响应 `ctx.signal`（或把 signal 传给可取消的调用）。
- **兼容**：只给 `{ run(node, input, ctx) }` 时走旧式最小行为（返回 undefined 归一为 `{}`）。

### 13.3 `createHttpAdapter`

```js
import { createHttpAdapter } from "dsh-spinner/runtime";
const http = createHttpAdapter({ fetchImpl: fetch, defaultHeaders: { ... }, throwOnError: true });
```

默认用 `globalThis.fetch`；也可注入 `fetchImpl`（测试用假 fetch，零网络）。每节点配置在 `node.http`（或 `node.request`）：

| 字段 | 说明 |
|---|---|
| `method` | 默认 `GET`（大写） |
| `url` | 必填；支持 `{{输入端口}}` 模板（按 URL 编码替换）；缺省时回退 `input.url` |
| `query` / `queryFrom` | `query` 对象（数组值重复 key；对象值 JSON）；或 `queryFrom: "<输入端口>"` 取输入对象追加 query |
| `headers` | 对象；与 `defaultHeaders` 合并（小写归一） |
| `bodyFrom` / `body` | `bodyFrom: "<输入端口>"` 取该输入作 body；`body` 固定值；非字符串 body 自动 `JSON.stringify` 并补 `content-type: application/json`；都没有时可用 `input.body` |
| `responseType` | `auto`（默认）/ `json` / `text`；`auto` 试解析 JSON，失败则文本；`json` 解析失败抛 `HTTP_INVALID_JSON` |
| `throwOnError` | 默认 `true`：非 2xx 抛 `HTTP_ERROR`（带 `status`、`response`、`responseBody`）；`false` 时返回 `ok:false` |

返回输出对象：`{ status, ok, headers, body, json?, text? }`（JSON 响应 `body` 与 `json` 同为解析结果；文本响应 `body` 与 `text` 同为文本）。取消：`ctx.signal` 透传给 `fetch`，运行时 `stop` / 超时 / 预算耗尽会 abort。错误码：`HTTP_FETCH_UNAVAILABLE` / `HTTP_URL_MISSING` / `HTTP_URL_INVALID` / `HTTP_QUERY_INVALID` / `HTTP_NETWORK` / `HTTP_ABORTED` / `HTTP_ERROR` / `HTTP_INVALID_JSON` / `HTTP_BODY_READ_FAILED`。网络 / 凭据由调用方注入的 fetch 负责；库本身不主动联网。

**超时语义修正**：`bounds.timeoutMs` 到期时运行时发出 `TIMEOUT` 并按 `onError` 处理（`onError:"default"` + `defaultOutput` 可取降级值），不再把超时误记为 `cancelled`；外部 `stop` / 预算耗尽仍是取消。

### 13.4 测试

`test/p3.mapping.test.js`（6）、`test/p3.adapters.test.js`（14），共 20 项（P3a 当时全套 254；P3b 后全套 263）。

---

## 14. P3b：八个内置方言 + 自定义方言加载器（v0.6.0）

补齐主规范 §5.2 的另外五个内置方言并实现自定义方言加载。设计见 `docs/P3b-dialects.md`，验收见 `P3b-completion-report.md`。

### 14.1 五个新内置方言

| 方言 | 主要特质 | 外壳要点 |
|---|---|---|
| `gemini` | 思考层级可调；正面要求 + 简短示例 | 规则先声明思考层级（浅 / 中 / 深）；Markdown 分节；`<!-- GEMINI:CONTRACT:BEGIN/END -->` |
| `kimi` | 长文友好 | 四要素（任务 / 材料 / 约束 / 输出）+ 章节锚点；`==== CONTRACT BEGIN/END ====`；`---- [节点] 标题 ----` |
| `qwen` | 分节偏好 | 五段式（背景 / 任务 / 步骤 / 输出 / 校验）+ ASCII 分隔线；`【节点：标题】`；层级不超过两级 |
| `grok` | 敏感于模式声明 | 开头先声明且只使用一种模式（分析 / 创作 / 裁决），再执行任务；`----- CONTRACT BEGIN/END -----` |
| `generic` | OpenAI 兼容兜底 | 最小结构 + 显式输出要求；英文骨架 `## Contract / ## Task / ## Output Requirements`；`[CONTRACT BEGIN/END]` |

`BUILTIN_DIALECT_IDS = ["deepseek","claude","gpt","gemini","kimi","qwen","grok","generic"]`；`compileAll(ir)` 默认按此顺序产出 8 份产物；三模板在 strict 下 8 方言全部通过且 `contractHash` / `contractSnapshot` / `canonicalContract` 逐字节一致。`dsh-spinner/runtime` 无改动（方言与 runtime 独立）；DSH 工具 `spinner_compile` 的 `dialect` 枚举自动扩展到 8 个。

### 14.2 自定义方言加载（`packages/forge-authoring/dialect-loader.js`）

```js
import { loadCustomDialects, loadAllDialects, verifyDialectContract, explainDialectErrors, defaultCustomDialectDir } from "dsh-spinner/authoring/dialect-loader";
// 或从 dsh-spinner/authoring 导入

const custom = loadCustomDialects();                 // 默认目录：<DSH_HOME 或 ~/.dsh>/forge/dialects
const custom2 = loadCustomDialects({ dir: "D:/my-dialects", probeIr }); // 可指定目录 / 探针 IR
const all = loadAllDialects({ dir: "D:/my-dialects" });   // 8 内置 + 合格自定义，合并成 dialects 表
compileAll(ir, { dialects: all.dialects });           // 内置按固定顺序在前，自定义按 id 排序在后
```

- **目录**：`defaultCustomDialectDir()` = `path.join(DSH_HOME || ~/.dsh, "forge", "dialects")`。目录不存在 → `{ok:true, dialects:{}, errors:[], fileCount:0}`（不是错误）；只读 `*.json`，不加载任何代码、不执行脚本。
- **文件名/id**：`<id>.json`，id 必须匹配 `[a-z][a-z0-9_-]*` 且与文件内 `id` 一致；**不得与 8 个内置方言重名**（冲突 → 拒绝，内置不被覆盖）。
- **检查 ① 字段完整**：与内置相同的 `validateDialectDescriptor`（id / label / targetModelFamily / style / blocks 的 contractOpen-ContractClose 与 nodeOpen、标题、intentTitles、rules、outputContract 等）。错误码 `FORGE_E_DIALECT_INVALID`，消息点名缺的字段。
- **检查 ② 契约一致性**：`verifyDialectContract(dialect)` 用包内 `probe-ir.json`（带一个 intent 节点的最小合法 IR）编译该方言，要求 `artifact.contractHash` 与 `contractSnapshot` 和内置基准完全相等；无法渲染（占位符残留 / 契约块抽取失败）或哈希/快照不一致 → 拒绝，错误消息 `契约一致性检查失败：…`。因此自定义方言只能改「外壳」（标题、分隔标记、语言风格、规则文本），不能改契约。
- **失败即拒绝**：不合格的方言不进 `dialects`；`ok=false`，`errors[]` 全部为 `FORGE_E_DIALECT_INVALID`（带 path）；`explainDialectErrors(errors)` 输出中文清单说明每个文件缺什么/为什么被拒。合格的同目录其它方言仍可加载。
- **`loadAllDialects({ dir?, builtinDir?, probeIr? })`** → `{ok, dialects, builtin, custom, builtinIds, customIds, errors, customDir}`；`ok=false` 时 `errors` 非空，调用方应停止编译（CLI 即如此）。

### 14.3 CLI：`forge-compile` 自定义方言

```powershell
# 内置 8 方言（默认）
node packages/forge-cli/bin/forge-compile.js --ir templates/feature-slice.json --json
# 额外加载自定义方言目录：默认全量 = 8 内置 + 自定义
node packages/forge-cli/bin/forge-compile.js --ir templates/feature-slice.json --custom-dialects --json
# 指定目录（隐含 --custom-dialects）+ 单方言
node packages/forge-cli/bin/forge-compile.js --ir templates/feature-slice.json --dialects-dir D:\my-dialects --dialect team-x
```

- 不加 `--custom-dialects` / `--dialects-dir` 时完全不扫描自定义目录。
- 任一自定义方言不合格：退出码 1，stderr/`--json` 的 `errors` 给出 `FORGE_E_DIALECT_INVALID` 与原因（`方言加载失败`），不产出任何 artifact。
- `--out` 现在写出 8 + 自定义数量的 prompt 文件 + `manifest.json`（默认 9 个文件）。

### 14.4 测试

`test/p3b.dialects.test.js`（9）：八方言各自外壳与一致契约、`defaultCustomDialectDir` 遵循 `DSH_HOME`、缺目录/空目录、合法自定义方言单编/全编、字段缺失+坏 JSON+坏文件名解释、内置 id 冲突拒绝、契约一致性（残留占位）拒绝、探针 IR 合法性、CLI `--dialects-dir/--custom-dialects` 成功与失败路径。全套 263 项（262 通过 + 1 沙箱跳过；P3c 后 274）。同时把 P1/DSH 测试中「3 个方言」的旧断言更新为 8 个内置。

---

## 15. P3c：org 层（flat / phased / pair，v0.7.0）

在主规范 §6 的组织层上交付首个可用切片：org 数据结构与静态门禁、三种组织模式构造器、运行时角色上下文、裁判独立约束、返工上限自动升级 human_gate、运行时干预（改派 / 强制切阶段 / 接管 / 切换 org）的审计与可重放。设计见 `docs/P3c-org.md`，验收见 `P3c-completion-report.md`。

### 15.1 IR 里的 org（主规范 §6.1 / §2.2）

`ir.org`（可选，IR Schema 早已允许对象）：

```jsonc
{
  "pattern": "flat | phased | pair",        // 可选；模式的语义标签
  "version": "1",                           // org 版本（versioned object）
  "roles": [{ "id": "main", "name": "主执行者", "duty": "…", "tools": [], "contextScope": {}, "reportsTo": null }],
  "phases": [{ "name": "build", "entry": "探索完成", "exit": "候选产出就绪", "ownerRoles": ["builder"] }],
  "judge": { "roleId": "reviewer", "onlyRead": true },
  "approvalPoints": [{ "phase": "work", "approver": "main" }],
  "rework": { "maxTimes": 2, "backTo": "main" }
}
```

- 每个节点用 **`node.role`** 声明归属角色（Schema 新增可选字段 `role` / `isJudge`）；裁判节点写 `isJudge: true`。
- `validateOrg(ir)` 由 `validateIR(ir)` 在 `ir.org` 存在时自动调用（无 org 的 IR 行为完全不变）；`dsh-spinner/validate` 也导出 `validateOrg`。**无角色归属的节点、或引用未声明角色的节点被拒绝导入**（`FORGE_E_ORG_ROLE_MISSING`）。
- 结构非法（roles 空/重复/缺 name、reportsTo 引用不存在或成环、phases/ownerRoles/approvalPoints/rework 非法、phased 缺 phases 或 rework、pair/phased 角色不足 2 个或缺 judge）→ `FORGE_E_ORG_INVALID`。新增的三个错误码 `FORGE_E_ORG_INVALID / ROLE_MISSING / JUDGE_CONFLICT` 登记在 `errors.js`（`producedBy: "validateOrg"`）。
- **裁判独立（`FORGE_E_ORG_JUDGE_CONFLICT`）**：`judge.onlyRead` 必须为 `true`；裁判角色不得拥有任何非裁判节点（不得同时生产）；`isJudge:true` 节点必须归属裁判角色；任何非裁判角色都不得直接或间接向裁判角色汇报（裁判不是生产方的上级）。
- **org 不进入契约哈希**：`contractCore` 不包含 `org` / `node.role` / `isJudge`，所以给同一 flow 套不同 org 或运行时切换 org，`contractHash` 与 `manifest.version` 都不变（"org 可换、图不变"）。

### 15.2 三种组织模式（`applyOrgPattern(ir, pattern, options)`）

```js
import { applyOrgPattern, buildOrgPattern, ORG_PATTERNS } from "dsh-spinner/org";
const r = applyOrgPattern(ir, "pair", { judgeNodeIds: ["review_draft"] });
// r.ok, r.ir（新 IR，设置 ir.org 与全部 node.role）, r.org, r.assignments
```

| 模式 | 角色 | 节点归属 / 结构 | 说明 |
|---|---|---|---|
| `flat` | `main`（执行者，可用 `options.roleId / roleName / duty` 改名） | 所有节点 → `main`；无汇报线、无 judge / phases | 简单并行的最低成本：扇出后直接汇总 |
| `pair` | `main`（主执行者）、`reviewer`（审阅者，只读裁判） | 裁判节点（`options.judgeNodeIds` 或 `isJudge:true`）→ `reviewer`，其余 → `main`；phase `work`；`judge {roleId:"reviewer",onlyRead:true}`；`approvalPoints:[{phase:"work",approver:"main"}]`；`rework {maxTimes:2, backTo:"main"}` | 高风险小任务：主执行 + 独立审阅互检 |
| `phased` | `lead`（统筹）、`explorer`（探索）、`builder`（构建）、`judge`（独立裁判）；explorer/builder `reportsTo:"lead"`，judge 无上级 | 裁判节点 → `judge`；`options.exploreNodeIds` → `explorer`；其余 → `builder`；phases `explore → build → judge`（entry/exit/ownerRoles）；`approvalPoints:[{phase:"judge",approver:"lead"}]`；`rework {maxTimes:2, backTo:"build"}` | 研究/证明/复杂修复：探索 → 构建 → 独立裁判 → 超限返工升级 |
| `editor-review` | `producer`（生产者）、`editor`（编辑，只读裁判）、`signer`（签发人） | 裁判节点 → `editor`；`options.signOffNodeIds`（默认：`human_gate` 节点）→ `signer`；其余 → `producer`；phases `draft → edit → signoff`；judge `{roleId:"editor",onlyRead:true}`；`approvalPoints:[{phase:"signoff",approver:"signer"}]`；`rework {maxTimes:2, backTo:"draft"}` | 内容 / 文档 / 代码评审：生产者 + 独立编辑审阅 + 最终签署 |
| `council` | `chair`（主持人，只读裁判）+ `member_1..N`（默认 N=3，或 `options.members` 自定义成员） | 裁判节点 → `chair`；`options.nodeRoles` 可显式把节点分配给各成员；其余 → 第一个成员；phase `vote`；judge `{roleId:"chair",onlyRead:true}`；`approvalPoints:[{phase:"vote",approver:"chair"}]`；`rework {maxTimes:2, backTo:"vote"}` | 选项选择 / 事实核查 / 评审：N 个独立角色投票，计票与权重由 `council.js` 提供（见 §16） |

- `applyOrgPattern` 是纯函数：不修改入参，返回新 IR；`options.judgeNodeIds` 会同时把对应节点标 `isJudge:true`；`options.exploreNodeIds` 仅 phased 使用；`maxTimes / backTo / version` 可配。
- 前置条件不满足时返回 `{ok:false, errors}`：`ORG_PATTERN_UNKNOWN`、`ORG_PATTERN_NEEDS_JUDGE`、`ORG_NODE_UNKNOWN`、`ORG_INVALID_OPTIONS`，或 `validateOrg` 的 `FORGE_E_*`。
- `ORG_PATTERNS = ["flat","phased","pair","editor-review","council"]`（后两种由 P3d 补齐，见 §16）。org 层不改变 flow 的调度（角色只作为上下文/审计，真正执行仍由适配器负责）。

### 15.3 运行时：状态、角色与返工升级

- 启动带 org 的 IR 时 `state.org` 初始化：`{pattern, version, definition, currentPhase, roleOverrides:{}, takeovers:{}, interventions:[], rework:{count:0, maxTimes, backTo, history:[]}, escalation:null}`。没有 org 的 run 不含 `state.org`。
- **角色上下文**：适配器 `ctx.role` = `state.org.roleOverrides[node.id] ?? node.role`（运行时改派优先于 IR 静态角色）。
- **`requestRework(runId, {reason, basis?, nodeId?})`**（runtime 方法 / 默认单例导出）：
  - 必须给 `reason`（否则 `REWORK_REASON_REQUIRED`）；无 org → `ORG_NOT_PRESENT`；已结束 → `RUN_TERMINAL`；未知 nodeId → `ORG_NODE_UNKNOWN`。
  - `count <= maxTimes`（默认 2）：记录到 `state.org.rework.history`，发 `org/rework` 事件，返回 `{ok:true, action:"rework", count, remaining, maxTimes, backTo}`。
  - `count > maxTimes`：**自动升级为人工裁决**（合成 human_gate）：`state.org.escalation = {status:"waiting", eventId:"org-escalation:<runId>:<n>", question, count, maxTimes, reason, basis?, requestedAt, resolution:null}`，发 `org/escalation` 事件，返回 `{ok:true, action:"escalated", escalation, ...}`。等待期间图可以继续跑完节点，但 run 保持 `running` 不判完成；`pause`/`stop` 仍有效（stop 会把 escalation 置 `cancelled`）。
  - 解除必须用 **`resumeGate(runId, {eventId: escalation.eventId, data})`**（与 human_gate 同一 API；普通 `resume` 不会解除）：`escalation.status → "resolved"`、`resolution = data`，发 `org/escalation-resolved` 与 `gate/resumed`；若 `autoRun` 则继续推进，解除后才 `completed`。等待期间再次请求返工返回 `alreadyWaiting:true`（沿用同一 eventId，不重复建 gate）。
  - 说明：本切片只做"计数 + 升级"，**不自动回滚图或重放被返工的节点**；真正的回滚到检查点重做留给后续。
- **干预 `intervene(runId, {type, ...})`**（运行时方法 / 默认单例导出；返回 `{ok:true, intervention}` 或 `{ok:false, error:{code,message}}`）：
  - `reassign-role {nodeId, roleId}`：角色必须存在于 `org.roles`，节点存在 → 写 `state.org.roleOverrides[nodeId]=roleId`（记录 `previousRole`）；`ctx.role` 随改派变化。
  - `force-phase {phase}`：阶段必须存在于 `org.phases` → 更新 `state.org.currentPhase`（记录 `previousPhase`）。
  - `takeover {nodeId}`：标记 `state.org.takeovers[nodeId]=true`（人工接管；运行时只记录标记并审计）。
  - `switch-org {org}` / `switchOrg(runId, newOrg)`：用 `validateOrg({nodes: run.ir.nodes, org:newOrg})` 校验新组织，通过后替换 `state.org.definition` 并同步 pattern/version/currentPhase/rework 上限（保留干预审计与计数），失败的旧 roleOverrides 被清理；**不改 `run.ir`、不改 manifest/contract、不改任何节点静态 role**；新 org 非法 → `{ok:false, error:{code:"ORG_INVALID", details}}`。
  - 每次成功干预追加审计记录 `state.org.interventions[{seq, at, by, ...}]`（`by` 默认 `"user"`）并发出 `run/intervene` 事件；失败干预不写审计；终态 run 的干预返回 `RUN_TERMINAL`；未知类型 `INTERVENTION_UNKNOWN`。
  - **可重放**：干预只改调度参数（`state.org`），随 `checkpoint()` 快照保存，`replay()` 的 state 副本里包含完整审计；不触达适配器。

### 15.4 测试

`test/p3c.org.test.js`（11）：无 org 全放行 + 模式结构；org 结构非法（14 种，含 reportsTo 成环 / phased 缺 phases）；角色缺失/未声明拒绝；裁判冲突（同时生产 / isJudge 未标 / isJudge 归属错 / 汇报上级 / onlyRead=false）；applyOrgPattern 纯函数 + 契约哈希/manifest 不变 + 选项错误；运行时 state.org 初始化与 ctx.role；干预审计/改派/切阶段/接管/未知类型/终态拒绝/replay 保留；switchOrg 不改 flow IR + 非法新 org 拒绝；返工 1→2→3 超限升级 + resumeGate 解除 + 缺 reason 拒绝；autoRun 下升级等待阻断完成直到 resumeGate；无 org 的请求错误。（P3c 当时全套 274：273 通过 + 1 沙箱跳过；P3d 后 282。）

---

## 16. P3d：org 剩余模式 editor-review / council（v0.8.0）

补齐主规范 §6.4 的五个 org 模式中剩余的两个，实现 `council-v1` 权重公式与计票。设计见 `docs/P3d-org-modes.md`，验收见 `P3d-completion-report.md`。

### 16.1 `editor-review`

`applyOrgPattern(ir, "editor-review", { judgeNodeIds?, signOffNodeIds?, maxTimes?, backTo?, version? })` → 新 IR：

- 角色：`producer`（生产者，承担初稿与修订）、`editor`（编辑 / 独立审阅者，只读裁判）、`signer`（签发人，最终签署）。三角色 `reportsTo: null`（互不为上级；editor 不可能是生产方的上级）。
- 节点归属：裁判节点（`judgeNodeIds` 或 `isJudge:true`，必填至少一个）→ `editor`；`signOffNodeIds`（可选；**默认**：`kind === "human_gate"` 或 `impl === "human_gate"` 且未被指定为裁判的节点）→ `signer`；其余 → `producer`。`signOffNodeIds` 与裁判节点重叠 → `ORG_INVALID_OPTIONS`。
- phases：`draft`（任务开始 → 初稿完成，ownerRoles [producer]）→ `edit`（初稿提交 → 审阅完成，[editor]）→ `signoff`（审阅通过 → 签署完成，[signer]）。
- judge `{roleId:"editor", onlyRead:true}`；approvalPoints `[{phase:"signoff", approver:"signer"}]`；rework `{maxTimes:2, backTo:"draft"}`（可配）。
- 校验：validateOrg 对 `pattern === "editor-review"` 要求 ≥2 角色、合法 judge、非空 phases、rework；否则 `FORGE_E_ORG_INVALID`。
- 静态校验不改 flow：contractHash / manifest.version / 原 IR 不变；在 `repair-review-merge` 模板上套用示例：`verify` → editor，`human_confirm` → signer，其余 producer，`validateIR` 仍通过。

### 16.2 `council`

`applyOrgPattern(ir, "council", { memberCount?, members?, nodeRoles?, judgeNodeIds?, chairName?, maxTimes?, backTo?, version? })` → 新 IR：

- 角色：`chair`（主持人，只读裁判，负责计票/裁决；平票交 human_gate）+ 成员：
  - 默认 `memberCount = 3` → `member_1..member_3`，名称 `成员 1..3`；
  - `options.members`：字符串数组（显示名，id 自动 `member_1..N`）或 `{id?, name}` 对象数组；至少 2 个成员，id 唯一且不能为 `chair`。
- 节点归属：裁判节点（`judgeNodeIds` 或已有 `isJudge:true`，**可为空**）→ `chair`；`options.nodeRoles`（`{nodeId: roleId}`）显式分配；其余 → 第一个成员（默认即 `member_1`）。`nodeRoles` 引用不存在角色 → `ORG_ROLE_UNKNOWN`；不存在节点 → `ORG_NODE_UNKNOWN`；把非裁判节点派给 `chair` → `ORG_INVALID_OPTIONS`。
- phase：`vote`（问题分发 → 计票完成，ownerRoles = 全体成员 + chair）；judge `{roleId:"chair", onlyRead:true}`；approvalPoints `[{phase:"vote", approver:"chair"}]`；rework `{maxTimes:2, backTo:"vote"}`。
- 校验：`pattern === "council"` 要求 ≥2 角色、合法 judge、非空 phases、rework。chair 可以没有节点（只是主持角色）；成员独立、互不汇报（reportsTo null）。

### 16.3 `council-v1` 权重与计票（`packages/forge-org/council.js`）

```js
import { computeCouncilWeights, tallyCouncilVotes, normalizeCouncilReason, COUNCIL_WEIGHT_FORMULA_VERSION } from "dsh-spinner/org";
// 或 dsh-spinner/org/council
```

**权重** `computeCouncilWeights(participants, options?)` → `{ok, formulaVersion:"council-v1", weights:{roleId: w}, audit:[{roleId,q,n,qhat,weight}], coldStart, qbar, constants:{k,prior,gamma,min,max}, sliceId, taskClass, modality}`：

1. `participants`：`[{roleId, q?, n}]`；每角色一条、roleId 不重；`n ≥ 0` 整数；`n > 0` 时 `q ∈ [0,1]`。
2. 小样本收缩：`qhat = (n*q + k*prior)/(n+k)`，`k=3, prior=0.5`；`n=0` 时 `qhat = prior`。
3. **冷启动**：全部 `n=0` 或所有 `qhat` 相同 → 全员 `w=1`（`coldStart:true`）；`n=0` 的个别成员自身 `w=1`。
4. 否则 `qbar = mean(非零 qhat)`，`r_i = qhat_i / qbar`，`w_i = clamp(r_i^0.7, 0.5, 2.0)`（`γ=0.7`）。
5. `audit` 记录每个角色的 `q, n, qhat, weight`；`sliceId / taskClass / modality` 原样记录（同一 `taskClass × modality` 切片）。

**计票** `tallyCouncilVotes({mode, votes, weights?, options?, weightInfo?})` → `{ok, mode, formulaVersion, weightFormulaVersion, weightsUsed, options:[{option, score, clusters?, votes}], winner, tie, tiedOptions, escalatedToHumanGate, tieBreaker, weightInfo, audit:{formulaVersion, voteCount, clusters, votes}}`：

- 每角色一票（重复 → `COUNCIL_DUPLICATE_VOTE`）；无票 → `COUNCIL_NO_VOTES`；`option` 必须属于 `options`（省略时由选票推导）。
- `weights`：`{roleId: w}`（默认 1；权重应为 `computeCouncilWeights().weights`，传 `weightInfo` 时其 `formulaVersion` 记入 `weightFormulaVersion` 与 audit）。`mode` 仅 `open` / `binary`。
- **`open`（多选项）**：同一选项内按理由聚类——`reasonCluster`（显式给出）优先；否则规范化理由文本 `normalizeCouncilReason`（NFKC、小写、去空白与标点）相同视为同一簇；空理由各自独立成簇。每簇 `weight = max(成员权重)`，`members` 列出成员；每选项 `score = Σ 簇权重`；`clusters` 明细在结果里。`audit.clusters` 并列全部簇。
- **`binary`（盲投）**：恰好两个选项；不聚类、不看理由；每票按角色权重直接计入所属选项。
- **平票**：最高分并列 → `winner:null, tie:true, escalatedToHumanGate:true, tieBreaker:"human_gate", tiedOptions:[...]`；唯一最高 → `winner`、`tie:false`、`escalatedToHumanGate:false`、`tieBreaker:null`。**本模块不自动调用 runtime**；调用方看到 `escalatedToHumanGate` 后自行升级 human_gate（或后续接 `resumeGate`）。
- 错误码：`COUNCIL_NO_PARTICIPANTS / COUNCIL_INVALID_PARTICIPANT / COUNCIL_NO_VOTES / COUNCIL_INVALID_VOTE / COUNCIL_DUPLICATE_VOTE / COUNCIL_INVALID_WEIGHT / COUNCIL_INVALID_MODE / COUNCIL_INVALID_OPTIONS / COUNCIL_BINARY_REQUIRES_TWO_OPTIONS`。
- 权重公式版本常量 `COUNCIL_WEIGHT_FORMULA_VERSION = "council-v1"`；公式只改版本号，不改历史记录（记录里带版本）。基础分公式 v0.1（`f(x)=e^{-0.5945 x^{0.75}}`、尾部截断）**未实现**（主规范说 P∞ 前只保留规范）。

### 16.4 测试

`test/p3d.org-modes.test.js`（8）：五模式清单 + editor-review/council 构造与契约不变 + repair 模板 human_gate 默认归 signer；editor-review 错误与 validateOrg 结构要求；council 成员选项与 nodeRoles 错误；权重公式数值 / audit / 冷启动 / n=0 / 范围 / 非法输入；open 理由聚类与簇最大权重；平票（open/binary）与 binary 票数胜出；tally 错误路径；runtime `ctx.role` 跟随 council nodeRoles 分配。（P3d 当时全套 282：281 通过 + 1 沙箱跳过；P4 后 290。）

---

## 17. P4：设置页 UI（v0.9.0）

参考 `dsh-context`（0.94.0）的设置偏好卡片布局，为 dsh-spinner 做了 DSH Web 设置页分区：**概览 / 工作台 / 偏好设置 / 方言 / 模板 / 组织模式**。设计见 `docs/P4-ui.md`，验收见 `P4-completion-report.md`。

### 17.1 怎么打开

DSH Desktop 中按 `Ctrl+,` 打开 **设置** → 左侧 **dsh-spinner**。分区通过 `settings.section` 槽注册（`ui/client.js`，id `spinner-settings`，order 27）；`package.json` 的 `dsh.client.platform = "web"` 与 `exports["./client"] = "./ui/client.js"` 让 DSH 加载浏览器侧模块。无需另装依赖或构建。

### 17.2 六个标签

| 标签 | 内容 |
|---|---|
| 概览 | 插件状态（版本、4 个统计：8 方言 / 3 模板 / 5 org 模式 / 3 工具、快捷跳转）、能力地图（P0→P4）、DSH 工具说明、自定义方言摘要（目录 / 数量 / 错误） |
| 工作台 | 只读预览：模板 + 方言下拉、投影形式（表单 / 文本 DAG / Mermaid）、strict 开关；调用 `/api/spinner/preview` 显示校验 / 门禁 / 编译三态、诊断列表、表单节点卡片或 DAG/Mermaid 原文、所选方言 prompt + token 估算 + 复制提示词 + 八方言 token 条形图；`showDiagnostics` 打开时显示完整 contractHash / irDigest / promptDigest / manifest 等 |
| 偏好设置 | 默认标签、默认模板、默认方言、默认投影、`strictByDefault`、`showDiagnostics`；改动即时保存并提示；恢复默认；存储文件与状态 |
| 方言 | 8 个内置方言卡（label / id / targetModelFamily / 描述 / 语气 / 规则与输出契约折叠 / 默认标记 / 设为默认）；自定义方言目录、已加载 id 与错误 |
| 模板 | 3 个模板卡（名称 / id / 描述 / 节点·边·join·循环数 / layer / 标签 / 校验与门禁状态 / 完整 contractHash / 设为默认 / 在工作台打开） |
| 组织模式 | 5 个 org 模式卡（适配场景、结构、角色、阶段、裁判、返工上限与 backTo）+ 说明 |

### 17.3 Host 同源 API（`src/dsh/ui.js`）

`plugin.js` 的 `apply` 通过 `ctx.inject(['webServer'], …)` 挂到 DSH 既有 `webServer`；失败仅告警。

| 路由 | 方法 | 说明 |
|---|---|---|
| `/api/spinner/overview` | GET / HEAD | 插件元数据、偏好、8 方言（含规则）、3 模板摘要、5 org 模式、自定义方言状态、能力地图 |
| `/api/spinner/preferences` | POST | `{patch:{…}}` 保存部分偏好；`{reset:true}` 恢复默认；非法 → 400 `SPINNER_E_PREF_INVALID` |
| `/api/spinner/preview` | POST | `{template, dialect?, strict?, now?}` → `{ok, template, contractHash, irDigest, validation, gate, projections:{form,dag,mermaid}, compilation:{prompt, promptDigest, tokenEstimate, dialectStats[8],…}}`；只对包内 3 模板与 8 内置方言，只读算，不写文件、不联网、不调模型 |

错误统一 `{ok:false, errors:[{code, path, message}]}`（`SPINNER_E_METHOD` 405 / `SPINNER_E_BODY_JSON` 400 / `SPINNER_E_BODY_TOO_LARGE` 413 / `SPINNER_E_INPUT` 400 / `SPINNER_E_PREF_INVALID` 400 / `SPINNER_E_PREF_IO` / `SPINNER_E_INTERNAL` 500）；响应 `cache-control: no-store`。

### 17.4 偏好（`src/dsh/preferences.js`）

默认：`{defaultTab:"overview", defaultTemplate:"feature-slice", defaultDialect:"deepseek", defaultProjection:"form", strictByDefault:false, showDiagnostics:false}`。

- `validatePreferencesPatch` 只接受已知键 + 合法值；`normalizePreferences` 宽松归一。`readPreferences` 文件不存在或损坏回退默认；`writePreferences` 先校验再临时文件 + `rename` 原子写。
- 文件：`preferencesFile(env)` = `<DSH_HOME 或 ~/.dsh>/storages/dsh-spinner/preferences.json`（不写 profile 的 `cordis.patch.yml`，不写其它插件数据）。
- **偏好只影响设置页的工作台/展示**（默认标签、初始模板/方言/投影、strict 预览、诊断详情开关）；不改变 DSH 工具的参数默认值、agent 行为、契约哈希或任何 IR。

### 17.5 实测与测试

- DSH Desktop 运行中实测：`Ctrl+,` → 设置侧栏出现 **dsh-spinner**；概览渲染 8/3/5/3 统计与能力地图；工作台选 `feature-slice / deepseek` 显示「校验通过 / 模板门禁通过 / 编译通过」与 `11 节点 · 25 边 · 1 join`；偏好页开关 `showDiagnostics` 保存后出现绿色「诊断显示已保存」且磁盘文件 `"showDiagnostics": true`，存储信息「存在」变为「是」；点「恢复默认偏好」后开关恢复关闭且文件回到全默认。
- `test/p4.ui.test.js`（8）：偏好校验/归一/原子读写/损坏回退；overview 字段；偏好 API 保存/拒绝非法/reset；preview 三模板 × 八方言 + 未知输入；路由方法与错误码（405/400/413/坏 JSON）；`registerSpinnerRoutes` 注册/释放/优雅失败；Client 清单 + vm 沙箱中执行 `ui/client.js` 验证 `settings.section` 注册与降级；Host `apply` 的 webServer 注入与工具注册共存。（P4 当时全套 290 项；P5a 后路由扩为 5 条、Client 注册 2 个槽，测试断言已同步，全套 297。）

---

## 18. P5a 只读可视化画布 v2（v0.11.0）

在会话顶部栏的 **画布** 标签（`conversation.view`，id `spinner-canvas`，order 25，位于「上下文」与「编队」之间）里，提供一个**只读**编排图检查画布。v2 按用户反馈重做：单轴 IDE 式分层（不折行/不蛇形）、四向引脚、六种矢量形状、彩色语义导线、正交避障走线、列参考线、缩略图、图例筛选、悬停淡化与拖节点实时重布线。设计/决策见 `docs/P5-canvas.md`、`D:\86135\Documents\dsh\workspace\dsh-spinner-P5-canvas-v2-design.md`；验收见 `P5-completion-report.md`。

> 本版**不含**「网格 polyomino 形状」与「网格吸附」（用户要求单独 git 提交、下一版再做）；六种形状是矢量轮廓，不吸附网格。列参考线仅为视觉引导。

### 18.1 入口与只读边界

- `ui/client.js` 的 `apply` 同时注册 `settings.section`（设置页）与 `conversation.view`（画布标签，label `画布`）。
- 不调用 runtime、不编辑 IR/参数/连线、不读用户工作区文件；除同源 `/api/spinner/*` 外不联网、不调模型。
- 唯一的写：当前模板的节点坐标存入 `<DSH_HOME 或 ~/.dsh>/storages/dsh-spinner/canvas-layouts.json`（`{version:1, layouts:{templateId:{nodeId:{x,y}}}}`，原子写，坐标 ±1e6、最多 500 节点）。「整理」清除该模板布局并回到单轴自动分层。坐标不影响契约哈希。
- **升级提示**：v2 模型 `schemaVersion=2 / layoutVersion=2`，旧的蛇形布局坐标没有意义；本机旧布局已在实测中清空（`layouts:{}`）。遇到旧的已保存坐标时点「整理」即可重置。

### 18.2 画布模型（`packages/forge-canvas`，导出 `dsh-spinner/canvas`）

纯函数模块：`model.js` + `geometry.js`。`buildCanvasModel(ir, {layout?, templateId?})` 返回 `schemaVersion:2` 的模型：

- **布局（IDE 式单轴）**：Kahn 拓扑分层（忽略 `back-edge`，余环有界松弛兜底），层 = 列 `R0…Rn`；同层节点垂直居中排列，列宽 `COLUMN_WIDTH=224`、列距 `COLUMN_GAP=112`、行距 36；**不折行、不蛇形**。节点宽度随形状变化（列内居中）。`columns[]` 提供列参考线（x、width、label、top/bottom）。`layout.mode = "single-axis-lr"`。
- **六种矢量形状**（按语义，非矩形；路径由 `geometry.shapePath` 生成）：
  - `pill` 胶囊/终端：输入 `user_input` 与输出 `output`（188×58）
  - `chip` 切角芯片：atom / subagent / tool / http（220×92）
  - `hex` 六边形：branch（212×100）
  - `circle` 圆形：join（112×112）
  - `octagon` 八边形：human_gate（216×96）
  - `ring` 环形：loop 控制器（128×128）
  - 模型节点带 `shape / shapeLabel / shapePath / text`（居中标题/id/徽标定位与截断长度）与 `width/height`。
- **四向引脚**：`node.pins[]`（`{name,type,required,dir,side,offset,x,y,nx,ny,colorKey,color}`）；`inputs/outputs` 为带引脚信息的端口列表。分配规则（确定性）：
  - 普通输出：指向目标的平均方向 → 右/左/下/上；普通输入：来源相对目标的平均方向 → 左/右/上/下。
  - 分支节点：首个有出边的出口 → 右，其余备选出口 → 下/上交替。
  - 输入端口若来源从下方出线 → 从上进入（`top`），来源从上 → 从下进入；其余按平均方向。
  - loop 回边：未被前向边占用的端口强制 `bottom`，走图外侧 lane。
  - 同侧多个端口沿边均匀展开（t=0.14…0.86）；锚点按各形状轮廓边计算（圆/胶囊按圆弧、六边形按斜边内收）。
- **边**：`variant`（data / branch / join / loop）；`label/condition` 同前；`colorKey/color/strokeWidth/dash` 由 `edgeWireMeta` 给出：
  - 数据按源端口类型：`string` 绿 `#16a34a`、`boolean` 蓝 `#2563eb`、`number` 琥珀 `#d97706`、`array` 青粗 `#0891b2`（2.4px）、`object` 紫 `#7c3aed`（2.2px）、`any` 灰 `#64748b`；`branch/control` 橙红 `#ea580c` 虚线 `6 4`；`loop` 红 `#dc2626` 虚线 `9 5`。
  - 边带 `from.side / to.side`、`fromPortType`、`fromPortIndex/toPortIndex`、`route`（正交折线点）、`routeLength`、`labelPoint`（branch/loop 标签锚点：优先分支出口后的直线段，否则最长段中点）。
- **正交避障走线**（`geometry.routeAllEdges`）：每个引脚向外 stub 28px；候选坐标 = 引脚 stub 端点、节点外扩通道（±18、±10±14）、列间中点、底部 3 条 / 顶部 2 条循环 lane；稀疏栅格 Dijkstra（4 方向，禁止 180° 掉头，转弯代价 26），阻挡格/阻挡边由节点外扩 10px 包围盒预计算；简化共线点；无路时正交兜底。所有边都是 90°/圆角的水平竖直线段，不横穿节点矩形。
- **附带**：`loops / org / stats / bounds / validation`（错误按 `nodes[idx]` 定位 `nodeId`）与 `wireColors / wireLabels / wireStroke / layout`。`fixtures/valid-loop.json` 仍覆盖 loop（ring 节点、`↺ loop.revise` 回边、红色虚线、route/labelPoint）。
- 实测规模：feature-slice 11 列、bounds≈3696×270；repair-review-merge 14 列、≈4704×394；research-brief 17 列、≈5712×404；模型构建约 80–100ms（含全部正交路由），浏览器端镜像路由在拖动时实时重算。

### 18.3 几何模块导出（`geometry.js`）

`SHAPE_SPECS / SHAPE_BY_CATEGORY / SHAPE_LABELS / SIDES / SIDE_NORMAL / SIDE_LABELS / WIRE_COLORS / WIRE_LABELS / WIRE_STROKE / WIRE_DASH / wireColorKey / edgeWireMeta / shapePath / pinAnchor / routeAllEdges / roundedOrthoPath / ROUTE_STUB / ROUTE_PAD / ROUTE_BEND_COST`。

### 18.4 Host API

| 路由 | 方法 | 说明 |
|---|---|---|
| `/api/spinner/canvas` | POST `{template}` | 返回 `{ok:true, canvas:<v2 模型>, layoutMeta}`；仅三个内置模板 |
| `/api/spinner/canvas-layout` | POST `{template, positions}` 或 `{template, clear:true}` | 保存/清除节点坐标（仅视图元数据） |

与 P4 的 overview/preferences/preview 合计 5 条同源路由，无新增路由。

### 18.5 Client 交互（`SpinnerCanvas`，内联 SVG）

- 画布：React 内联 SVG（无 iframe、无新依赖、无 HTML 注入）；平移/缩放（0.2–2.5×，鼠标为中心）/适应/100%；初始 100% 贴左起点（不缩小成蚂蚁）；拖节点实时重算全部导线路径（客户端内联一份与 `geometry.js` 同算法的路由，避免拖动时请求 Host），松手保存坐标并提示「布局已保存（仅坐标，不改 IR）」；「整理」清布局回单轴自动分层并提示「已整理：恢复单轴自动分层」。
- 节点：矢量轮廓 path（胶囊/切角芯片/六边形/圆形/八边形/环形）+ 类别描边色 + 居中标题/id/徽标（9pt 小字）+ 四向引脚圆点（填色=端口类型色、`<title>` 提示方向/名字/类型/侧）+ 错误红描边 + 红色「!」角标。
- 导线：正交折线圆角 path（r=8）；每色一支箭头 marker；data/control/loop 颜色、宽、虚线与模型一致；透明宽命中带；hover/选中/筛选高亮与变淡。
- 辅助：左上列参考线 `R0…`（淡色列带 + 虚线竖线，非吸附）；右下题注；左下**语义图例**（只显示本图用到的线色，点击只看该类导线，再点取消）；右上缩放条；右上缩略图（节点缩略 + 视口框，点击跳转视口）；右侧 Inspector（概览 / 节点 / 边）：
  - 节点：形状、列/坐标、角色/裁判、intent、验收、四向端口表（带颜色点与所在侧）、分支条件、校验定位、原始 JSON；
  - 边：from/to 与端口侧、variant、wire（colorKey/线宽/虚线）、长度、条件、标签、原始 JSON；
  - 概览：模板信息、统计（节点/边/列/分支·汇合·人工）、校验诊断点击定位、org、循环、契约哈希、布局说明。
- 悬停或选中：只亮相关节点/边/端口，其余淡化（`.dim`），像 IDE 的查找引用/转到定义。
- 本版未做（明确暂缓）：网格 polyomino 形状 / 涂格子编辑、网格吸附（snap 16px）、画布运行态（P5b）、编辑连线（P5c）、undo/redo、键盘快捷键、i18n。

### 18.6 实测与测试（v0.11.0）

- DSH Desktop 实测（Cua 截屏）：顶部「画布」标签打开后 `feature-slice` 以 100% 从 R0 单行左→右展示（无折行）；`start` 为蓝色描边胶囊、clarify 等为切角芯片、`route_contract` 为橙色六边形、join 为圆、report 为胶囊；绿色 string / 青色 array / 橙色虚线 control 导线以圆角正交折线在列间绕行，分支条件标签贴在出口直线段；左侧 R1/R2… 列参考线可见；右上缩放条（− 100% + 适应 100% 整理）与缩略图；左下语义图例；右侧概览。
  - 平移（拖空白）到 R4：`route_contract` 六边形右侧/底部引脚分出 `ready` 橙虚线与 `missing` 橙虚线至下方，`implement` 四边/左右引脚可见；点选「隔离实现功能」→ Inspector 显示意图/验收/形状/列/四向端口（request·左、requirements·上、contract_doc·左、gate·左；change_summary·右、patch_ref·右）等；
  - 拖动 `implement` 下移 70px → 导线实时重路由跟随节点、顶部提示「布局已保存（仅坐标，不改 IR）」、坐标变为 R4·1346,14、磁盘 `canvas-layouts.json` 写入 11 个节点坐标；
  - 点「整理」→ 回到单轴自动分层，磁盘布局清空。
  - Host 路由更新后需用 `plugin_manager set_plugin include:spinner enabled false→true` 重新装载（无需重启 DSH）；客户端经 HMR 自动更新。
- `test/p5.canvas.test.js`（8 项）：几何（六形状 path、四向引脚贴边、圆角折线）；v2 feature-slice 模型（单轴 11 列/不折行、形状映射、四向实际使用、分支出口侧、Top 输入、颜色/线宽/虚线、全部边正交路由与 labelPoint）；human_gate/loop/错误锚点；保存坐标覆盖/非法忽略/org 叠加且哈希不变；布局存储原子读写；buildCanvas 成功/错误；canvas API 保存/清除；Client 注册与清单。
- 全套 **298 项：297 通过、1 既有沙箱跳过、0 失败**（P0 145 / P1 57 / P1.5 10 / P2 22 / P3a 20 / P3b 9 / P3c 11 / P3d 8 / P4 8 / P5 8）。

---

## P5c 追加（2026-12-19，v0.12.0）：编辑连线 + 路由/渲染修复

- **渲染修复 1（根因）**：六边形左右引脚从外接矩形内缩最多 34px，旧的 stub=28px 使法线起点落在障碍盒（节点外扩 10px）内部，Dijkstra 走不通 → 路由退化成穿过节点的兜底折线（看起来乱绕/接错位置）。`ROUTE_STUB` 提到 48px（> 34+10），客户端 `CV_STUB` 同步；`e-route-ready-implement` 现在先走出六边形再进通道。
- **渲染修复 2**：分支标签原来最长 34 字符会压到相邻节点；改为画布上只画 ≤16 字符紧凑标签（完整文字放 `<title>` 悬停），并加回归测试。
- **P5c 编辑连线（草稿）**：
  - 顶部「编辑连线」按钮进入编辑模式：标题 pill 变「连线编辑」+ 草稿时显示「草稿」；按钮组：完成编辑 / 撤销 / 重做 / 恢复模板 / 刷新。
  - 画布上每个引脚（四向）增加透明命中区 r=10.5；编辑模式下可**点击输出引脚 → 点击输入引脚**（或拖拽输出到输入，双向均可）创建连线；候选目标引脚显示蓝色虚线环；已选起点显示蓝环 + 虚线预览；点空白取消。
  - 选中连线 → Inspector 显示「删除此连线」红色按钮；自动按源节点类型生成 `kind`（branch→control，否则 data）与 `data.type`（control 或源端口类型），id 为不重复的 `e-ui-N`。
  - 草稿存 `<DSH_HOME 或 ~/.dsh>/storages/dsh-spinner/canvas-drafts.json`（`{version:1, drafts:{templateId:{ir, updatedAt}}}`，原子写；**绝不改 templates/*.json**）；`/api/spinner/canvas` 优先返回草稿并带 `draftMeta`；新增 `POST /api/spinner/canvas-edit`：`op.type = add-edge | remove-edge | set-edges | reset`（set-edges 用于撤销/重做快照，reset 恢复模板）。非法/重复/自连/坏端口 → 400 `SPINNER_E_EDIT`；IO 失败 `SPINNER_E_DRAFT_IO`。
  - 每次编辑返回完整新画布模型（包含 validateIR 实时 diagnostics）；校验错误的节点红边/「!」角标与 Inspector 诊断同步显示，编辑不因为校验失败而回滚（草稿可继续改）。
  - 撤销/重做用边快照栈（最多 50 步，服务端 set-edges）；恢复模板清空草稿回到原始 25 条边。
  - 缩略图会挡住编辑引脚：缩放条新增「全景」开关可收起/展开 minimap。
  - 路由仍只读 IR 的静态视图；草稿不自动编译/执行，也不改契约哈希；要套用草稿需后续导出（P5c-2）。
- **API/测试**：`SPINNER_API.canvasEdit='/api/spinner/canvas-edit'`，路由共 6 条；`test/p5.canvas.test.js` 新增 P5c 用例（草稿 add/remove/set-edges/reset、重复/自连/坏端口拒绝、模板文件不变、原子写/损坏回退），全套 **299 项：298 通过 + 1 既有沙箱跳过**；版本 `0.12.0`。
- **实测（DSH Desktop）**：编辑模式出现「完成编辑 / 撤销 / 重做 / 恢复模板」；选中已有连线后 Inspector 出现「删除此连线」；点击 start 输出引脚后顶部提示「已选起点 start.request，点击目标引脚完成连线（点空白取消）」、画布出现虚线预览与候选输入引脚的蓝色虚线环；缩略图「全景」可收起。完整连线的 add/remove/undo 由 API 与单测覆盖。
- **未做**：节点增删改、参数/条件编辑、导出草稿 IR/写回模板文件、真实运行；网格 polyomino 与网格吸附仍暂缓。

---

## v0.12.1 修复（2026-12-19）：转角浮点残差导致『高次函数』形曲线

- 根因：引脚 y 可能是 -7.200000000000003 之类，oundedOrthoPath / 客户端 cvRoundedOrthoPath 用  === 0 判水平/竖直；
ext.y - cur.y 的 1e-15 残差被 Math.sign 当成 +1/-1，转角终点 p2 被偏移 ±r，Q 曲线先越过角点再折回，看起来像高次函数在接脚前升高再下降。
- 修复：两端统一用 EPS=1e-6 判『几乎为 0』的方向；转角终点 p2 沿出边方向、起点 p1 沿入边反方向。现在进入 implement 的线以竖直段在引脚前切到目标 y，再水平直入，不再回折。
- 回归测试：roundedOrthoPath 对带 1e-14 残差的 y 断言 Q 100 7.2 108 7.2 且不出现 15.2；版本 0.12.1。

---

## P5c-2 追加（2026-12-19，v0.13.0）：手动转折点（白点）+ 自动转角不显示白点

- 用户确认：**用户手动添加的转折点只显示一个白点、无详细信息；系统自动转角实时寻路、不显示白点**。
- Client：自动边继续由 cvRouteAllEdges 每次渲染实时寻路（不落盘、不显示任何 bend 圆点）。用户手动添加白点的边改走 [源引脚, ...白点, 目标引脚] 的直段，再由 cvCurvedPolyline 在相邻两直段共享的白点处画转角曲线（一个转折点只连前后两段）。
- 交互（编辑连线模式）：双击连线在该处插入白点（已有白点则插入到最近段位置）；拖动白点实时调整走线；双击白点删除；整理/清除布局同时清空手动转折点；白点只在编辑模式显示（圆点 r=4.5 白底灰边，无 tooltip/无详情面板）。
- 持久化：<DSH_HOME|~/.dsh>/storages/dsh-spinner/canvas-bends.json（version1, bends:{templateId:{edgeId:[{x,y}]}}，每条边最多 16 点，原子写）；POST /api/spinner/canvas-bends（set/remove/clear）；GET canvas 响应带 bends/bendsMeta。纯视图元数据，不改 IR/草稿/契约哈希。
- 测试：新增 P5c-2 手动转折点测试（set/remove/clear/其它模板隔离/坏输入/损坏回退）；P4 路由断言改为 7 条；全套 300 项：299 通过 + 1 沙箱跳过。版本 0.13.0。

---

## v0.13.1（2026-12-19）：手动白点保存失败回滚 + 手动白点在只读模式也可见

- 现象「特定情况下又出现怪曲线」的原因：不是自动路由，也不是没重启；那几条是**手动转折点（双击连线加的白点）**的曲线（cvCurvedPolyline 走 [引脚,白点,引脚]）。但在只读模式我们当时隐藏了白点，而且 POST /api/spinner/canvas-bends 如果路由尚未重载失败时，前端乐观保留在内存里的 bends 没有回滚 → 页面残留了没落盘的「幽灵白点」，看起来像自动布线的 bug。磁盘上没有 canvas-bends.json，刷新即恢复自动路由。
- 修复：① persistEdgeBends 保存失败时回滚到改前状态并提示「转折点保存失败（已回滚）」；② 手动白点在任何模式都显示（只读时 pointer-events:none、无详情；编辑时才可拖/双击删除），这样手动改线和自动布线一眼能区分；③ 自动转角仍不画点。
- 遇到残留曲线请点画布顶部「刷新」重新从服务器读取 bends；版本 0.13.1。

---

## P6 runtime 增强（v0.14.0，2026-12-19）

> 前端（画布/设置页）冻结在 v0.13.1；本轮只改 forge-runtime。详文见 docs/P6-runtime-enhancements.md。

- **bounds.retries 自动重试**：适配器节点普通失败或 TIMEOUT 时自动重试 ounds.retries 次（总尝试 = retries+1），ounds.retryDelayMs 可选延迟；发 
ode/retry 事件（attempt/nextAttempt/retry/maxRetries/error/delayMs）；
s.attempts 累计、
s.retryCount 本轮重试次数；不重试外部取消/预算耗尽/onError=default 降级；延迟期间暂停则等待，停止/预算耗尽则放弃重试。
- **activeMs 活跃时长**：新增 pausedMs；pause 冻结 activeMs，resume 扣除暂停时长继续累计；settleRun/budgetExceeded/暂停中 stop 冻结终态；state()/checkpoint 快照带实时准确 activeMs；终态后不再随墙钟变化。wallMs 预算仍按墙钟（含暂停）。
- **Worker 会话复用**：createWorkerSessionPool({create})（get/has/keys/size/delete/clear）+ resolveWorkerSessionKey(node,ctx,sessionKey)；createSubagentAdapter 支持可选 sessions/sessionKey，命中 key 时向 run 注入 ctx.workerKey / ctx.workerSession，同 key 多节点与重试复用同一会话对象；不传 sessions 完全兼容旧行为；并发串行化由会话实现负责。
- 测试：test/p6.runtime-enhancements.test.js 6 项；全套 306：305 通过 + 1 既有沙箱跳过 + 0 失败。导出：index.js 增 createWorkerSessionPool / resolveWorkerSessionKey。
- 仍未做：contractTests 真实模型重跑、token 偏差实测、其余 17 模板、跨轮 Worker 会话持久化/并发排队、human_gate 等待时间从 activeMs 扣除（当前只扣 pause/resume）。

### v0.14.1（2026-12-19）：retry 策略修正——bounds.retries 默认只给程序节点

- 用户指出：AI 一般不会直接抛错，给别的任务也会将就做完；重试主要是给程序节点的传输/瞬时失败用的。
- runtime：新增 isAiBackedNode(node, adapter)（adapter name 为 subagent/llm/ai，或 node.impl 为 subagent/llm，或 kind 为 llm/subagent）；`bounds.retries` 默认只对程序节点（tool / http / 自定义非 AI 适配器）生效；AI 节点默认不自动重试（普通失败与 TIMEOUT 都不重试）。确需对 AI 做传输层重试时显式写 `bounds.retryAi: true` 或 `node.retryPolicy: "always"`。AI 的质量问题走 org 评审 / 返工 / human_gate，不靠重试。
- 测试：新增 retry 策略用例（subagent 抛错只尝试 1 次、无 node/retry 事件；impl=tool 的程序节点 3 次尝试成功）；原重试用例显式加 retryAi:true；全套 307 项：306 通过 + 1 项既有沙箱跳过 + 0 失败。

---

## P7 · A1（v0.15.0）：contractTests 真实重跑

- 新增 `packages/forge-runtime/contractTests.js`（导出 `runContractTests / collectContractTests / normalizeContractTestsOptions / normalizeContractTestOutcome / CONTRACT_TESTS_POLICIES / CONTRACT_TEST_ERROR_CODES / DEFAULT_CONTRACT_TEST_TIMEOUT_MS`），从 `packages/forge-runtime/index.js` 再导出。
- `runContractTests(ir, {runner?, timeoutMs?, policy?, signal?, clock?, templateId?, context?, onResult?, evaluate?})`：默认内置离线断言求值器；可注入函数 / `{name,run}` / `{name,execute}` runner；每项独立计时/超时（`test.timeoutMs` 可覆盖）；返回逐项 `{index,id,assertionType,status,ok,reason,durationMs,error?,evidence?,output?}`、汇总计数与 `gate {ok, policy, applicable, blocking, failedIds, failedCount}`。
- Runtime：`start(ir, {contractTests?})` 默认在首个节点前执行声明的 contractTests（每个 run 一次；`autoRun:false` 时首次 `step()` 先跑测试）。`state.contractTests.status`: `pending → running → passed|failed|cancelled`；无声明 `not-declared`，显式关闭 `disabled`（均不阻断、不偷偷当通过）。事件：`contractTests/started`、逐项 `contractTests/result`、`contractTests/finished`（进入 `getRunSnapshot().events` 审计，位于节点事件之前）。
- 政策（D2）：默认 `policy:"record"`——失败记录 + `state.contractTests.gate`（`ok:false`, `blocking:false`, `failedIds`），run 继续；`policy:"fail"`——有声明且未全通过时不启动任何业务节点，`failRun` 置 `status:"failed"`、`error.code:"CONTRACT_TESTS_FAILED"`、`error.details={failedIds,failedCount,policy}`。skipped 不算通过。`stop()` 会 abort 进行中的测试并记 cancelled，不误触发失败。
- 错误码：`CONTRACT_TEST_TIMEOUT` / `CONTRACT_TEST_ERROR` / `CONTRACT_TEST_BAD_RESULT` / `CONTRACT_TEST_ABORTED`；配置非法（policy/timeoutMs/runner）在 start 处抛 TypeError。
- 测试：新增 `test/p7.contract-tests.test.js` 10 项（内置 runner 三模板、归一化/计数、注入 runner 三形式与 ctx、超时、取消、选项校验、runtime record/fail、无声明/disabled/autoRun:false+step+注入 runner、stop 取消）。全套 **317 项：316 通过 + 1 项既有沙箱用例跳过 + 0 失败**。详细：`docs/P7-contract-tests.md`。
- 未做：真实模型/命令 runner 本体（由调用方注入）；失败自动触发返工/回滚（Sprint B）。

---

## P7 · A2（v0.16.0）：token 估算 vs 实际 usage 偏差实测

- 新增 packages/forge-runtime/tokenDeviation.js（normalizeTokenDeviationOptions / resolveTokenEstimates / buildTokenDeviationReport / aggregateTokenDeviation / TOKEN_DEVIATION_TARGET=0.2），经 forge-runtime/index.js 导出；详见 docs/P7-token-deviation.md。
- 估算：默认用编译器节点级 prompt token 估算（compile(ir, dialect).nodes[].tokenEstimate；默认 deepseek），可 tokenDeviation.estimates/ total 显式覆盖。实际：适配器 ctx.consume({tokens,promptTokens?,completionTokens?,calls?,cost?})，runtime 在 state.usage.nodes[nodeId] 聚合；偏差优先 promptTokens，否则退回 tokens（basis total/mixed）；withinTarget = absDeviation <= 0.2（含边界）；无可比用量 no-usage、未声明可编译 unavailable、禁用 disabled。
- start(ir,{tokenDeviation?}) 初始写入 state.tokenDeviation；每次 consume 重算；随 state(id)/getRunSnapshot 可读；不改调度/预算/事件；aggregateTokenDeviation 可按模板/方言/节点跨 run 聚合，只计 measured。
- 测试 test/p7.token-deviation.test.js 9 项（全部假 usage，无真实模型调用）；全套 326 项：325 通过 + 1 既有沙箱跳过。

---

## P7 · A3（v0.17.0）：Worker 会话跨 run 持久化 + 同 key FIFO 并发排队

- 新增 packages/forge-runtime/workerSessions.js（createWorkerSessionManager / workerSessionsFile / WORKER_SESSION_STORE_VERSION=1），经 forge-runtime/index.js 导出；详见 docs/P7-worker-sessions.md。
- 同 key acquire 严格 FIFO 串行（不同 key 并行不阻塞）；ctx.signal 可在排队中取消（WORKER_QUEUE_ABORTED）；close 拒绝排队（WORKER_POOL_CLOSED）；fn 抛错原样拒绝且已变动的会话仍持久化。
- 持久化：file 指定 JSON（推荐 workerSessionsFile() = <DSH_HOME|~/.dsh>/storages/dsh-spinner/worker-sessions.json）；默认 create {key,turns,meta}、默认 serialize JSON 往返、默认 restore 浅克隆+key；支持自定义 serialize/restore；原子写（tmp+rename）；损坏文件 onError(load) 回退空库；恢复/序列化失败 onError 且不挂节点。
- createSubagentAdapter：若 sessions.acquire 存在则整次 run 在租约内执行并注入 ctx.workerKey/ctx.workerSession（跨 run 延续）；旧的 createWorkerSessionPool（无 acquire）行为不变。
- 测试 test/p7.worker-sessions.test.js 9 项全过（持久化跨 manager、FIFO/不同 key 并行、排队取消、失败仍持久化、自定义序列化/损坏回退、选项/close、适配器跨 run、并发 run 排队）；全套 335 项：334 通过 + 1 既有沙箱跳过。

---

## P7 · Sprint B（v0.18.0）：org ↔ runtime 接线

- 新增 packages/forge-runtime/orgWiring.js（normalizeOrgWiring / initOrgWiringState / hasPendingOrgGate / classifyHumanDecision）；详见 docs/P7-org-wiring.md。
- 开关：start(ir,{ orgWiring?: boolean | {enabled?,autoPhase?,autoApprovals?,autoRollback?,councilTally?} })，默认关闭保持 P3c/P3d 旧语义；全开 state.org 追加 phaseHistory/approvals/approval/approvalSeq/tallies/tally/tallySeq/rollbacks/rollbackSeq。
- B1：syncOrg 自动推进 currentPhase（role-progress / phase-complete，发 org/phase-advanced）；当前阶段完成且 approvalPoints 命中 → 自动合成 human_gate（eventId org-approval:<runId>:<seq>，org/approval-requested）；resumeGate 批准自动继续，拒绝（approved:false / decision reject 等）自动 requestRework。
- B1 council：runtime.tallyCouncil(runId,input)（同例导出）；平票自动合成 org-tally:<runId>:<seq> 闸门（org/tally），resumeGate 裁决记录 winner/发 org/tally-resolved，data.action/decision=rework 触发返工；非平票直接 resolved；错误 ORG_WIRING_DISABLED / ORG_COUNCIL_REQUIRED / ORG_TALLY_INVALID。
- B2：启用 autoRollback 时 requestRework 上限内自动回滚到最新 checkpoint（无 checkpoint 回初始快照），恢复 nodes/loops/iteration、保留 usage/预算/审计、currentPhase 回 rework.backTo、清等待中 approval/tally waiter，发 org/rollback，返回 rollback 信息；有 running 节点时跳过回滚（RUN_BUSY）。
- drive/step：approval/tally 等待期间不再启动后续节点且不判完成；escalation 保持旧行为；所有新事件进 run.events，replay/checkpoint 带 org 审计；不改 IR/契约哈希。
- 测试 test/p7.org-wiring.test.js 4 项全过（editor-review 签署→批准→完成；拒绝→自动返工→回滚→重跑→再签→完成；council 平票→闸门→人工裁决→完成 + 非平票 + 错误路径；normalize/classify + phased 阶段自动推进 + 默认关闭）；全套 339 项：338 通过 + 1 既有沙箱跳过。

---

## Sprint C · 批次 1（v0.19.0）：新增 5 个启动模板（累计 8 个）

- 新增 templates/bug-fix.json（缺陷修复：复现→定位→worktree 修复→回归测试→验证）、code-review.json（代码评审：收集→逐项评审→汇总）、docs-refresh.json（文档刷新：缺口→提纲→撰写→事实核查）、api-design.json（接口设计：需求→草案→评审→定稿）、release-notes.json（发布说明：收集→分类→撰写→复核）。均为 coarse 层、非 reserved，含 intent / contract.contractTests(≥3) / acceptance / weaknesses / forbid / failure，纯线性 dataflow（user_input → subagent 步骤 → output）。
- 已过 validateIR 0 错 0 警、validateTemplate 门禁、方言污染扫描、八方言 compileAll(strict) 与 token 预算；黄金契约哈希（见 test/p1.templates.test.js GOLDEN）。
- STARTER_TEMPLATES（src/dsh/plugin.js）与 STARTER_TEMPLATE_IDS（src/dsh/preferences.js）扩为 8 个：feature-slice / repair-review-merge / research-brief / bug-fix / code-review / docs-refresh / api-design / release-notes；DSH 工具、P4 设置页工作台/模板页、画布模板下拉、/api/spinner/* 均可选到新模板。
- 测试更新：p1.templates / p4.ui / dsh-plugin 模板清单断言；全套 349 项：348 通过 + 1 既有沙箱跳过 + 0 失败。
- 未做：其余 12 个模板（下一批）；新模板暂未纳入 P1 三模板的契约哈希白名单（p1.contract 仅保留旧黄金值）。

---

## P7 · 三层抽象可执行（v0.20.0）

- 新增 packages/forge-authoring/flatten.js：flattenIR / hasBlockNodes；block/coarse 节点按 definitions[ref] 递归展开为原子子图；inject/export 同名端口映射（多个同名端口自动扇出）；扁平 id outer__inner__leaf；错误 FORGE_E_FLATTEN_FAILED；不改入参。
- 编译器 compile()：含块 IR 先扁平化再净化/渲染，契约哈希仍基于原始根 IR，八方言 contractHash 不变；runtime start()：含块 IR 展开为 execIr（createInitialState/buildLoopInfo/nodeMap/planWiring 都用扁平图），原 IR 不修改。
- 新增内置组合块 packages/forge-authoring/builtin-blocks.js：block.review（2 原子：逐项检查→汇总评审结论；inject subject，export report/verdict）、block.test-fix（3 原子：分析失败→worktree 修复补回归测试→验证；inject failure，export patch/test_report）；withBuiltinBlocks(ir) 合并 definitions 的深拷贝、builtinBlockIds()；authoring 入口导出。用法：先 const ir = withBuiltinBlocks(userIr) 再 validate/compile/start。
- 测试 test/p7.blocks.test.js 5 项全过（内置块、flatten、错误路径、八方言编译哈希不变、runtime 展开执行完成）；全套 354 项：353 通过 + 1 既有沙箱跳过；README/ docs/P7-blocks.md。

---

## v0.20.1：画布视图隐藏会话框 + 右侧详情栏可折叠
- 画布挂载时给最近祖先 [data-conversation-scroll] 加 data-sp-surface；CSS 隐藏其下 [data-composer-seat]（保留含 [data-approval-key]/[data-plan-review-key] 的审批输入）与宽度手柄，卸载时恢复——画布铺满到底部（同 dsh-context 的做法）。
- 顶栏新增「折叠侧栏」按钮；折叠后不渲染 aside.sp-cv-inspector、画布变为全宽，右缘出现竖排「‹ 详情」小标签点击恢复；仅 UI 状态，不持久化。
- 实测：画布底部输入框/进度条消失；点折叠侧栏后右侧栏收起、画布扩展到 R4，右缘出现「‹ 详情」；P4/P5 18 项 UI 测试全过。

### v0.20.2
- 侧栏折叠后，点击任何节点/边（含 Inspector 诊断列表跳转）会自动展开详情侧栏（inspectSelection：有选中时 setInspectorCollapsed(false)）；折叠只是让画布专注，深入查看时自动回到详情。实测：折叠→点「需求澄清」→右侧自动展开并显示该节点详情。

### v0.20.3
- 去掉顶栏「折叠侧栏」按钮；改为右缘竖排小标签统一控制：展开态显示「收起 ›」（点一下折叠），折叠态显示「‹ 详情」（点一下展开）。展开时为 Inspector 预留右侧 34px 内边距避免被标签遮挡；选中节点/边仍自动展开。
