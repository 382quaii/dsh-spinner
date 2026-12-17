# dsh-spinner · P0 Completion Report

> "I have read `dsh-forge-architecture.md` §0/§2/§3/§11.1/§12/§13.1 and am starting P0: core-contracts + validate CLI + single-rule governor. **Not doing** runtime / dialects / templates / UI / evaluation / org layer. Output goes to `dsh-spinner/`."
> （受上下文折叠影响，主规范中段由摘要视图读取；上文为开工声明。）

- **日期**：2026-12-17
- **仓库**：`D:\86135\Documents\dsh\workspace\dsh-spinner\`（独立 git 仓库，只碰这个目录；未改动 `dsh-forge-architecture.md` 与任何其它项目）
- **名称**：项目现名 `dsh-spinner`（2026-12-17 由 `dsh-forge` 改名；GitHub 仓库 `382quaii/dsh-spinner`）。主规范文件名、`forge-*` 包目录、`FORGE_E_*` 错误码与 CLI 命令 `forge-validate` 沿用架构原名
- **版本**：`0.1.0`（P0）
- **运行环境**：Node.js v26.13.0（代码按 `engines.node >= 20` 编写）；零运行时依赖；无网络、无模型调用、产品代码无子进程执行

---

## 1. 做完的事（对照 handoff §2 的 ✅ 列）

| handoff 要求 | 状态 | 交付物 |
|---|---|---|
| JSON Schema for the IR（Draft 2020-12，结构 + 必填字段） | ✅ | `packages/core-contracts/ir.schema.json`；`schema-lite.js` 是零依赖的 JSON Schema 子集校验器（不引入 ajv） |
| `validateIR(ir) -> { ok, errors[], warnings[] }`：十条不变式可静态判定的部分 | ✅ | `packages/core-contracts/validate.js`，纯函数、不改入参、无 IO |
| CLI `forge validate <file> [--json]` | ✅ | `packages/forge-cli/bin/forge-validate.js`（新增 `--strict`；退出码 0 / 1 / 2） |
| `arbitrate()` 单规则版 + `explain()` | ✅ | `packages/forge-governor/arbitrate.js`、`explain.js` |
| 错误码表 `FORGE_E_*` / `FORGE_W_*`（中文文案） | ✅ | `packages/core-contracts/errors.js`：22 个码（17 error + 5 warning），其中 1 个 error 为预留 |
| fixtures：一个合法 + 每个非法 case 一个 | ✅ | `fixtures/` 共 17 个：4 个合法（`valid-minimal`、`valid-loop`、`valid-with-bindings` 与带警告的 `join-default`）+ 13 个非法；每个阻断级错误码至少一个（另：`valid-loop`、`valid-with-bindings` 是额外合法样例） |
| 单元测试（`node --test`，覆盖 §5 每个错误码 + 3 个治理器案例） | ✅ | `test/validate.test.js`、`test/governor.test.js`、`test/cli.test.js` |
| README：如何运行（免安装）、如何校验、如何调用 arbitrate/explain、错误码表 | ✅ | `README.md` |
| `git init` + 至少一个 commit | ✅ | 本仓库首次提交（见 `git log`） |
| `P0-completion-report.md` | ✅ | 本文件 |

### 1.1 core-contracts

- **结构层**：`schema-lite.js` 支持 `type / properties / required / additionalProperties / items / enum / const / minimum / maximum / minLength / maxLength / pattern / minItems / maxItems / uniqueItems / anyOf / oneOf / allOf / if-then-else / $ref(#/$defs/...)`。结构错误统一归 `FORGE_E_STRUCTURE`，并用"路径祖先/后代去重"避免与具体错误码重复报告（例：缺 `schema.input` 只报 `FORGE_E_SCHEMA_MISSING`，不再附赠一条结构错误）。
- **语义层**（按代码顺序）：
  1. 命名：机器名 ASCII + 唯一（节点 / 边 / 循环 / join / 状态变量 / 契约输入输出变量）；`label` 不得等于机器名或呈机器名形态（术语白名单除外）；缺 label 仅警告；
  2. `schema` 声明：根节点、契约变量条目、定义内节点；
  3. 预算：`contract.budget`（tokens / wallMs / cost）与每个 `loops[i].budget`（tokens / wallMs）；
  4. 边类型：缺 `kind` 或 `data.type` → `FORGE_E_BARE_EDGE`（根边与定义内边都查）；
  5. 边端点：悬空引用 → `FORGE_E_DANGLING_EDGE`；端口必须存在于节点 schema；块节点的入边必须在 `inject`、出边必须在 `export` → 否则 `FORGE_E_VAR_UNDECLARED`；
  6. 循环守卫：Tarjan/Kosaraju SCC 找环；每环恰好 1 个 `kind=loop` 控制器、恰好 1 条落在环内且指向控制器的 `back-edge`；`loops[]` 必须有对应声明且 `termination` 非空；`meta.source=ai` 时必须有正整数 `maxIterations` → 否则 `FORGE_E_UNGUARDED_CYCLE`；
  7. 孤儿：从入度 0 节点出发 BFS 的可达性 + 非输出终端节点 → `FORGE_E_ORPHAN`；
  8. UserInput 单例 → `FORGE_E_USERINPUT_MULTIPLE`；
  9. 绑定：非内置执行器的 `bindings[]` 条目与必填端口覆盖 → `FORGE_E_BINDING_MISSING`；
  10. join 策略解析 / 校验 / 默认 `all` 警告；**静态死锁**：门控集合传播 + 互斥分支组合枚举求"最多同时到达路数"，与策略所需路数比较 → `FORGE_E_DEADLOCK`；
  11. 嵌套深度：`definitions` 递归展开，层数 > 3 → `FORGE_E_DEPTH_EXCEEDED`；递归引用 → `FORGE_E_RECURSIVE_REF`；层不符 → `FORGE_E_LAYER_MISMATCH`；缺定义 → `FORGE_E_DANGLING_EDGE`；
  12. `--strict` 三个模板门禁警告。
- 每条诊断 `{ code, level, path, message, nodeId?, edgeId?, loopId?, hint? }`。

### 1.2 forge-governor（单规则版）

- `rules/danger.json`：9 条数据驱动规则（6 条 deny + 3 条 confirm），覆盖 §3.5：破坏性文件删除、危险 git（force push / reset --hard / 删除分支）、凭据访问、越界网络（内网/回环/云元数据）、发布与部署（npm publish、推 tags、生产部署）。每条带 `title / category / verdict / why / match{tool?, pattern, flags} / unlockBy[] / alternatives[]`。
- `arbitrate(request, rules?)`：固定顺序 ① 契约检查 ② 硬边界（规则表求值）③ 软策略（P0 为空）④ 裁决；deny 优先于 confirm，同级取先声明者；返回 `{ verdict, ruleId, ruleTitle, why, unlockBy, alternatives, matchedRules }`。规则非法（缺字段、非法 verdict、坏正则、`g`/`y` flags）抛 `TypeError`。
- `explain(verdict)`：纯函数生成中文解释（裁决 → 规则 → 依据 → 解锁方式 → 替代方案），allow 也有解释。
- 规则可替换：`arbitrate(request, rules)` 传入数组或 `{rules}` 时只用传入的规则表 → 证明规则不是硬编码；默认规则每次给副本。
- 已知边界：正则文本匹配无法解析别名、变量展开、引号内字面量；`rm -rf` 经审批解锁的流程不在 P0 范围，`unlockBy` 仅文案。

### 1.3 forge-cli

- 人类可读 / `--json` / `--strict` / 多文件 / `--help`；BOM 容错；JSON 解析失败按校验失败（退出码 1，`FORGE_E_STRUCTURE`）处理；文件读不到与用法错误退出码 2。
- 逻辑导出为 `runCli(argv, io)` → 退出码，便于测试；仅直接作为脚本执行时才写 `process.exitCode`。

---

## 2. 测试结果

**命令**（在本机受限沙箱内，`node --test` 需要为每个测试文件 spawn 子进程并从管道读回结果，沙箱报 `spawn EPERM`，故用等价的单进程模式；正常终端直接 `node --test` 或 `npm test` 即可）：

```powershell
# 在 dsh-spinner/ 下
node --test --test-isolation=none
```

**结果**：

| 测试文件 | 用例数 | 通过 | 跳过 |
|---|---|---|---|
| `test/validate.test.js` | 65 | 65 | 0 |
| `test/governor.test.js` | 50 | 50 | 0 |
| `test/cli.test.js` | 30 | 29 | 1 |
| **合计** | **145** | **144** | **1** |

- 唯一的 skip 是 `cli.test.js` 的"真实子进程冒烟测试"：它在检测到沙箱 `EPERM` 后 `t.skip`（不是失败）。**真实 CLI 子进程行为已另行用 PowerShell 实测**：

| 命令 | 退出码 | 观察 |
|---|---|---|
| `node packages/forge-cli/bin/forge-validate.js fixtures/valid-minimal.json` | 0 | stdout：`✔ ... 校验通过（0 个错误，0 个警告）` |
| `node ... fixtures/bare-edge.json` | 1 | stdout 空；stderr：`✘ ...` + 两条 `[FORGE_E_BARE_EDGE] edges[i].data (edgeId=...)` |
| `node ... fixtures/depth-4.json --json` | 1 | stdout JSON：`ok:false`，`errors[0].code = FORGE_E_DEPTH_EXCEEDED`，带 `hint` |
| `node ... fixtures/nope.json` | 2 | stderr：`无法读取文件 fixtures/nope.json: ENOENT` |
| `node ... --help` | 0 | stdout 打印用法 |
| `node ... fixtures/valid-loop.json` | 0 | 通过 |

- 合法样例 `valid-minimal` / `valid-loop` / `valid-with-bindings`：0 错误 0 警告；`join-default`：0 错误 1 警告（`FORGE_W_JOIN_DEFAULTED`）。
- 非法 fixtures 的精确错误码（测试逐文件断言"恰为这些码、不多报"）：

| fixture | 错误码（按排序后） |
|---|---|
| `bare-edge` | `FORGE_E_BARE_EDGE` ×2 |
| `schema-missing` | `FORGE_E_SCHEMA_MISSING` |
| `var-undeclared` | `FORGE_E_VAR_UNDECLARED` |
| `depth-4` | `FORGE_E_DEPTH_EXCEEDED` |
| `loop-no-controller` | `FORGE_E_UNGUARDED_CYCLE` ×2 |
| `loop-no-termination` | `FORGE_E_UNGUARDED_CYCLE` |
| `ai-loop-no-max` | `FORGE_E_UNGUARDED_CYCLE` |
| `two-userinput` | `FORGE_E_USERINPUT_MULTIPLE` |
| `missing-bindings` | `FORGE_E_BINDING_MISSING` |
| `deadlock` | `FORGE_E_DEADLOCK` |
| `orphan-node` | `FORGE_E_ORPHAN` |
| `name-collision` | `FORGE_E_NAME_COLLISION` |
| `budget-missing` | `FORGE_E_BUDGET_MISSING` |

- **错误码覆盖**：除预留的 `FORGE_E_SELF_CERT_FAILED` 外，错误码表中的每个码（含所有 `[补充]` 结构码与 4 个警告码）都至少被一个用例实际产出过。`validate.test.js` 最后一个测试会强制检查这一点，缺一个就失败。
- 3 个治理器核心案例：`rm -rf /tmp/build` → `deny / DANGER_RM_RF`；`npm publish --access public` → `confirm / DANGER_NPM_PUBLISH`；`ls -la src` 等普通操作 → `allow`。另有全部 9 条规则逐条可达用例、防误杀用例、优先级/确定性/自定义规则/非法规则/explain 用例。
- 纯函数性：对深度冻结的 IR 调用 `validateIR` 不报错且结果可重复；`arbitrate` 不修改 request，返回的数组是副本。

> 说明：本次我在受沙箱限制的会话中运行测试，未能直接执行 `npm test`（另外本机 PowerShell 执行策略禁止运行 `npm.ps1`，若要用 npm 请用 `npm.cmd test`）。在普通终端里 `node --test` 应 145/145 全绿；如你的环境里也遇到 `spawn EPERM`，使用 `node --test --test-isolation=none`。

---

## 3. 没有做的事（明确范围外）

- **P0 不做且未做**：`forge-runtime`（调度器 / runState / auto-wire）、方言编译器与 3 方言产物、模板库（含 3 个 starter）、表单/文本 DAG/画布 UI、org 层、运行时守卫（审批/租约/执行门禁）、评测 / 漂移 / treasury / 市场 / 外部 API、DSH 宿主集成（**P0 是纯库 + CLI**，不是可加载的 DSH 插件包）。
- **handoff 允许留到 P1、本阶段未实现**：模板契约测试执行器与 `FORGE_E_SELF_CERT_FAILED` 自证；`weaknesses` / `forbid` / `contractTests ≥ 3` 的阻断门禁（现仅为 `--strict` 警告）；label 自动生成（现仅警告 `FORGE_W_LABEL_DEFAULTED`，编译期生成在 P1）。
- **未实现的细节**（不是遗漏而是 P0 不要求，已在 README §7 列为约定）：`definitions` 内部只做结构 / schema / 裸边 / 引用 / 深度检查，不在 P0 递归跑根图级端口·环·孤儿·绑定检查；端口数据形状兼容性推导未做（只要求 `data.type` 非空）；§3.5 中需要上下文/白名单的条目（无备份覆盖、清空 dataDir、上传本地文件）未单独成规则。

---

## 4. 规范问题 / 歧义清单（未擅自改架构，请裁决）

主规范是单源真相；下面是在编码时发现的"规范没有逐字给出 JSON 形状或语义有歧义"的地方，处理方式见 README §7：

1. **IR 字段的具体形状缺失**（最关键）。handoff §4 "Minimal IR shape" 只到顶层键；以下都需要实现自行定型，我做了选择：
   - 节点端口契约 → `node.schema.{input,output}`（JSON Schema 对象，端口 = `properties` 键）；
   - 块的对外可见变量 → 块节点 `inject[]` / `export[]`；
   - 嵌套子图 → 顶层 `definitions{ id: { layer, nodes, edges } }` + 节点 `ref`；
   - UserInput 识别 → `kind: "atom"` 且 `impl` 为 `user_input`；
   - join 策略位置 → `node.join.strategy` / `node.strategy` / `joins[]` 条目（按序解析）；
   - 输出节点豁免孤儿规则 → `isOutput: true` 或 `impl: "output"`。
   若架构想要别的字段名，需要同步改 `ir.schema.json`、`validate.js`、fixtures、README（不影响"该报什么码"的语义）。
2. **`loops[]` 与 `graph.loopControllers[]` 重复**：两处都能表达"有哪些控制器"。我定 `loops[]` 为唯一事实来源（含 termination / budget），`graph.loopControllers` 仅索引展示。主规范应明确二者关系（或删一个）。
3. **"One back edge + one loop controller"**：我按字面执行——每个环必须**恰好一条** `back-edge`，0 条或多条都拒绝；回边必须落在环内并指向控制器。若允许一个强连通分量内有多个逻辑循环，这条会偏严，需要 P1/P2 重新定义。
4. **循环预算（§3.6）与 AI 循环 `maxIterations`（§2.3 规则 4b）是否属于 P0 的静态校验**：handoff 列举的 P0 规则没有明说循环预算，但主规范说"无预算的循环在导入时拒绝""AI 生成循环缺 maxIterations 拒绝"。P0 已把它们做成 `validateIR` 阻断错误：前者复用 `FORGE_E_BUDGET_MISSING`（位置 `loops[i].budget`），后者用 `FORGE_E_UNGUARDED_CYCLE`（新增 `hint`）。**这给合法循环 fixture 增加了强制字段**，如需推迟到 P1 请告知。
5. **"默认 10、可向上配置"与"缺失即拒绝"**：§2.3 规则 4b 同时说"默认 10"和"缺少 maxIterations 拒绝"。按 handoff §5 的 fixture 说明，实现为：`meta.source === "ai"` 时循环**必须显式写** `maxIterations`；缺省不套默认值直接拒绝。`meta.source` 缺省视为 `human`（否则所有内置样例都成 AI 模板）。应确认是否另有"创建者自动补 10"的编译器行为（P1）。
6. **`FORGE_E_DEADLOCK` 的静态边界**：规范定义"没有可激活节点而仍有未完成节点"是运行期语义；纯静态只能判定部分情形。P0 只判：① 节点（含普通 AND 节点）依赖同一分支节点的两个不同端口（直接或经单入边链传递）；② `quorum(n)/nth(n)` 的 n 超过入边数或超过互斥约束下的最大可达路数。复杂关联、带状态的循环死锁不在 P0。
7. **join 策略语法**：规范写 `all | any | quorum(n) | nth`。`nth` 无参数语义未说明，我取 `nth ≡ nth(1)`（等第一个到达）；`quorum(0)`、`nth(0)` 判非法。
8. **§3.5 危险动作规则的匹配字段**：规则表写 `match.tool = git, match.pattern = push --force` 等，但未定义 `pattern` 匹配请求的哪个字段、也未定义 `target` 类规则（`DANGER_ENV`）怎么写。我约定 `match.tool` 精确（忽略大小写）比较 `request.tool`，`match.pattern` 对 `command / target / url / args / paths ...` 拼接文本正则匹配；`DANGER_ENV` 的 `target` 只是模式字符串的一部分。`"token"` 这种裸词会匹配 `*TOKEN*`/`*SECRET*`/`*PASSWORD*` 变量名或字面量——如过宽可收紧。
9. **危险规则的解锁语义**：§3.5 写 `rm -rf` "deny（除非 human_gate 明确审批 + 备份）"。`arbitrate(request, rules)` 的签名没有审批上下文，P0 只返回 `verdict: deny` + `unlockBy` 文案，不实现审批后改判/租约；需要 P1 的审批流程接管。
10. **`FORGE_E_NAME_COLLISION` 里"label/name 不得混用"缺少可操作定义**：我实现为 `label === id/name` 拒绝 + `label` 呈 ASCII 机器名形态且不在术语白名单则拒绝 + 缺省 label 警告。术语白名单按 §2.3 规则 8 的默认集合内置（`token prompt api url http json yaml sql id agent llm`），规范说"统一配置一处"，P1 可抽成配置文件。
11. **`state[]`、`retrieval`、`sql`、`extract`、`human_gate` 等节点特有字段的全部约束**：主规范散落在 §2.2/§3，P0 schema 仅做宽松类型允许（如 `human_gate.maxAsks ≤ 3`），未实现它们的专属语义校验（不在 P0 十条内）。
12. **`nth` / `quorum` 与失败端口、`errorPort`**：`onError: branch` 的 `errorPort` 条件入边未纳入死锁与端口检查之外的特殊处理；按普通数据边处理。P0 未校验 `onError: branch` 必须声明 `errorPort`、`default` 必须有 `defaultOutput` 等 §15.2 约定（若要可加入）。
13. **调用名称差异**：handoff 写 `CLI forge validate <file>`；目录建议是 `packages/forge-cli/bin/forge-validate.js`。本 P0 以 `forge-validate <file>` 提供（package.json `bin` 名 `forge-validate`），未做 `forge` 子命令壳 —— 如需要 `forge validate` 入口，P1 再加一层薄壳即可。

---

## 5. git 记录

- 在 `dsh-spinner/` 内 `git init`（未 `git init` 到 workspace 根，不触碰其它项目）。
- 首次提交包含全部源码、schema、规则、fixtures、测试、README 与本报告。
- 查看：`git -C dsh-spinner log --stat -1`。
