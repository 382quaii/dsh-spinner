# dsh-spinner · P1 决策记录（开工前拍板）

- 日期：2026-12-18
- 状态：用户已确认 Q1–Q7 全部“按默认”（2026-12-17 确认，2026-12-18 开工）。
- 本文只追加 P1 实现约定，不改动主规范已定的 43 条决策；主规范 = `../dsh-forge-architecture.md`。

## 1. Q1–Q7 结论

| # | 结论 |
|---|---|
| Q1 | P1 只做 3 种方言（deepseek / claude / gpt）+ 3 个启动模板 + 表单投影；其余 5 方言、17 个模板、自定义方言加载器推迟到 P2 |
| Q2 | 冻结 P0 的 IR 约定（README §7）。P1 新增可选字段 `node.intent`、`contract.failure`、`contract.contractTests`、`contract.minTests` |
| Q3 | `contractHash = "sha256:" + sha256(canonicalJson(contractCore))`；`contractCore = { contract, boundaries }` |
| Q4 | 新增 `validateTemplate(ir)` 阻断，错误码 `FORGE_E_TEMPLATE_GATE`（`FORGE_E_SELF_CERT_FAILED` 仍留 P2）；`contractTests` 在 P1 为声明 + 本地确定性断言（不调模型） |
| Q5 | 表单投影只做纯数据 + 文本 / JSON CLI，不碰 UI |
| Q6 | token 估算为离线启发式；偏差 ≤20% 的实测推迟到 P2 |
| Q7 | P1 保持纯库 + CLI；DSH 薄封装放 P1 完成之后 |

## 2. P1 新增字段形状

### `node.intent`（§5.1 intent 层）

```jsonc
"intent": {
  "goal": "要达成什么（必填，非空）",
  "context": "可选背景",
  "constraints": ["约束（正面表述优先）"],
  "acceptance": ["本节点的验收标准"],
  "prohibitions": ["禁止事项（计入否定式指令上限）"]
}
```

- 只有带 `intent` 的节点会被编译为 prompt；纯结构节点（join / branch / human_gate / loop / outline / output / user_input 等）不写 intent。
- 作者只写纯意图：禁止角色扮演、模型名、方言标记；`validateTemplate` 会扫描。

### `contract.failure`

```jsonc
"failure": { "on": ["失败条件"], "fallback": "显式回退路径" }
```

- 两者均为非空字符串；`on` 至少 1 项。

### `contract.contractTests`

条目为**可执行的本地确定性断言**（不联网、不调模型、不执行 IR）：

```jsonc
{ "id": "fs-acceptance-fail-no-merge", "description": "验收不通过分支不通向合并", "assert": { "type": "port-no-path", "from": { "node": "route_accept", "port": "fail" }, "to": "merge" } }
```

支持的 `assert.type`：

| 断言 | 参数 | 含义 |
|---|---|---|
| `node-exists` | `match: { id?, kind?, impl? }, min?` | 节点计数 ≥ min（默认 1） |
| `node-field` | `node, path, equals` | 节点字段（点分路径）深等于 `equals` |
| `node-schema-required` | `node, direction: input\|output, fields[]` | 节点 schema 的必填字段包含 `fields` |
| `edge-exists` | `from: {node,port}, to: {node,port}` | 存在对应边 |
| `path-exists` | `from, to`（节点 id） | 从 from 可达 to |
| `no-path` | `from, to` | 从 from 不可达 to |
| `port-no-path` | `from: {node,port}, to` | 从该端口出发沿边不可达 to（检查条件分支的失败路径） |
| `loop-guarded` | `controller` | 控制器有 `loops[]` 声明，termination 非空，预算合法，maxIterations ≥1 |
| `ir-field` | `path, equals` | IR 任意字段（点分路径）深等于 `equals` |

### `contract.minTests`

可选正整数：模板声明的“最少测试条数”（feature-slice 使用；进入 `contractCore`）。

## 3. 契约核心与哈希（Q3 落地）

```
contractCore(ir) = {
  contract: { ...ir.contract } 去掉 contractTests（其余全部，包括 failure / minTests 等），
  boundaries: 每个节点（按 id 升序）的边界字段：
    id, kind, schema, bounds, isolation, onError, errorPort, defaultOutput, isOutput,
    // human_gate 参数
    question, requiredParams, resumeSchema, maxAsks,
    // 控制路由与循环相关（属于“能否验收”的结构边界）
    join.strategy / strategy, cases, elsePort
}
```

- 不含：`label`、`node.intent`、方言 / `targetModel`、渲染外壳、`meta`、tokenEstimator、`contractTests`。
- **P3a 修订（2026-12-18）**：边界字段最终清单以 `packages/forge-authoring/contract.js` 的 `BOUNDARY_FIELDS` 为准——已包含 `impl`、`schema`、`join`、`strategy`、`outputMapping`、`fanout`、`concurrency` 等；`outputMapping` 进入契约边界后 valid-minimal 与三个模板的黄金哈希更新（见 README §13 / `P3a-completion-report.md`）。
- `canonicalJson`：对象键按 Unicode 码点升序；无空白；字符串 NFC；数字有限且 -0 → 0；拒绝 NaN / Infinity / undefined / 函数 / BigInt。
- `contractHash = "sha256:" + hex(sha256(canonicalJson(contractCore)))`。
- 产物 seal 携带 `contractHash` 与 `contractSnapshot`（= contractCore），三方言必须一致。

## 4. 方言层落地约定

- 注册表 = `packages/forge-authoring/dialects/{deepseek,claude,gpt}.json`，渲染器只读描述数据（blocks / open / close / style），无 `if dialect===…` 分支。
- 每种方言都有一个 `contractBlock` 起止标记；标记内部是 `canonicalJson(contractCore)` 原文（三方言逐字节一致）。编译后从 prompt 中抽取该块并核对哈希，失败 → `FORGE_E_COMPILE_CONTRACT_MISMATCH`。
- 净化（Sanitize）：去掉角色扮演、模型名所在句子、CoT/格式类供应商技巧、方言包装标记；记录 removed。
- 校验：
  - 未解析占位符 `{{...}}` → `FORGE_E_COMPILE_UNRESOLVED_PLACEHOLDER`；
  - 否定式指令计数 = `intent.prohibitions.length` + `goal/context/constraints/acceptance` 中以否定词开头的句子数；上限 2；超限默认 `FORGE_W_COMPILE_NEGATIVE_LIMIT` 警告，`--strict` 升级为 `FORGE_E_COMPILE_NEGATIVE_LIMIT`（契约硬边界 `contract.forbid` 与方言外壳不计入否定式指令）；
  - 每个产物 `tokenEstimate` 不得超过 `contract.budget.tokens`，同一方言的全部产物之和也不得超过；超限 → `FORGE_E_COMPILE_BUDGET_EXCEEDED`；
  - 净化后 goal 为空 → `FORGE_E_COMPILE_EMPTY_INTENT`；净化发生移除时给出 `FORGE_W_COMPILE_SANITIZED` 警告。
- 默认只加载 3 个内置方言；未知方言 → `FORGE_E_COMPILE_DIALECT_UNKNOWN`；方言描述不合法 → `FORGE_E_DIALECT_INVALID`（`validateDialectDescriptor`）；描述文件损坏属于内部错误抛 `TypeError`。

## 5. 模板门禁（Q4 落地）与位置调整

- `validateTemplate` 放在 `packages/forge-authoring/validate-template.js`（而不是计划草案里备选的 `core-contracts`），避免 core-contracts ↔ authoring 循环依赖；CLI 新增 `--template`。
- `validateTemplate(ir)` = `validateIR(ir, { strict: true })` + 模板门禁阻断项（`FORGE_E_TEMPLATE_GATE`）：
  - `manifest.layer === "coarse"`，`manifest.reserved !== true`；
  - `contract.contractTests` ≥ 3，且每条为 `{ id 唯一非空, description 非空, assert 可执行且求值为真 }`；
  - `contract.weaknesses` ≥ 1 条非空；`contract.forbid` ≥ 1 条非空；
  - `contract.failure` 合法；`contract.acceptance` 至少 1 条非空；
  - 方言污染扫描（`scanDialectPollution`）0 命中；
  - 至少一个带 `intent` 的可编译节点。
- 通用 `validateIR(ir)`（不带 strict）行为保持 P0 不变。

## 6. 投影（Q5 落地）

- `projectForm(ir)`：纯 JSON 数据（`irDigest`、标题、输入输出、节点、边、契约、标记）；用户可见文本只用 `label`；内部名只放 `internalName`；只读、不写回 IR。
- `projectTextDag(ir)`：按并行层展开的可读文本；循环/回边/join 策略/边类型都显式标出；`toMermaid(ir)` 输出 Mermaid flowchart 文本（只展示，不读回）。
- CLI：`forge-project <file> --format form|dag|mermaid [--json]`。

## 7. 明确不在 P1

runtime、适配器、UI 面板、其余 5 方言、其他 17 模板、自定义方言加载器、真实 contractTests 执行（需模型/适配器）、token 偏差实测、DSH 宿主封装。
