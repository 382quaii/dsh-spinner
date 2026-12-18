# dsh-spinner · P1 Completion Report

- **日期**：2026-12-18
- **版本**：`0.2.0`（P0 + P1）
- **后续**：同日已加 P1.5 DSH Host 薄封装（`0.3.0`，见 `docs/P1.5-DSH-wrapper.md` 与 README §11）。
- **再后续**：P3a（`0.5.0`）把 join 的 `outputMapping` 纳入契约边界并更新模板/黄金哈希；本文中的模板哈希与 token 估算为 P1 快照，当前值见 README §10.6 / §13 与 `P3a-completion-report.md`。
- **方言扩展**：P3b（`0.6.0`）已把方言扩到 8 个内置（+ gemini / kimi / qwen / grok / generic）并加自定义方言加载器；本文「三方言」的描述是 P1 当时范围。
- **仓库**：`382quaii/dsh-spinner`（本地 `D:\86135\Documents\dsh\workspace\dsh-spinner`）
- **依据**：`../dsh-forge-architecture.md` §5（方言）/ §7（模板）/ §11.1、§11.3 / §12 / §13.1 决定 43；`../dsh-spinner-P1-plan.md`；`docs/P1-decisions.md`（Q1–Q7 全部按默认，用户 2026-12-17 确认、2026-12-18 指示开工）。
- **范围**：P1 = 契约哈希 + 三方言编译器 + 表单投影 / 只读文本 DAG + 三个启动模板 + 模板门禁（另含 Q7 之前不做的 DSH 薄封装；见 §5）。

---

## 1. 交付物

| 交付物 | 位置 | 说明 |
|---|---|---|
| 决策记录 | `docs/P1-decisions.md` | Q1–Q7 结论；`node.intent` / `contract.failure` / `contract.contractTests` / `contract.minTests` 形状；断言清单；契约核心范围；净化与上线规则 |
| 契约核心与哈希 | `packages/forge-authoring/contract.js` | `canonicalJson`、`contractCore`、`contractHash`（`sha256:` 前缀）、`verifyContractHash` |
| 方言注册表 | `packages/forge-authoring/dialects/{deepseek,claude,gpt}.json` + `index.js` | 纯数据描述；`loadDialects / loadDialect / validateDialectDescriptor / BUILTIN_DIALECT_IDS`；仅 3 个内置方言，无自定义方言加载 |
| 净化器与污染扫描 | `packages/forge-authoring/sanitize.js`、`lint.js` | `sanitizeIntentText`（角色扮演 / 模型名 / 供应商技巧 / 方言标记）、`scanText`、`scanDialectPollution`、`collectIntentTexts`、`validateIntentShape` |
| 编译器 | `packages/forge-authoring/compiler.js` | `compile(ir, dialectId, {strict, dialects, now})`、`compileAll(ir, {strict, dialects, now})`、`estimateTokens`、`countNegativeInstructions` |
| 投影 | `packages/forge-authoring/projection.js` | `projectForm`（纯 JSON）、`projectTextDag`（只读文本）、`toMermaid`、`irDigest` |
| 模板门禁 | `packages/forge-authoring/validate-template.js` | `validateTemplate(ir)`、`evaluateAssertion`；9 种本地确定性断言 |
| 统一入口 / exports | `packages/forge-authoring/index.js`、`package.json` | `"./authoring"` 及各子路径导出，`forge-compile` / `forge-project` bins 与 scripts |
| 新 CLI | `packages/forge-cli/bin/forge-compile.js`、`forge-project.js` | 退出码 0 / 1 / 2；`--json / --strict / --out / --template / --format` |
| IR 扩展 | `packages/core-contracts/ir.schema.json` | 可选 `node.intent`、`contract.failure`、`contract.contractTests`、`contract.minTests` |
| 错误码 | `packages/core-contracts/errors.js` | 新增 11 个 P1 码，`producedBy` 标明产出入口；P0 的 22 个码不变 |
| 启动模板 | `templates/feature-slice.json`、`repair-review-merge.json`、`research-brief.json` | coarse 层；均为 0 错 0 警、门禁通过、三方言 strict 编译通过 |
| 测试 | `test/p1.contract.test.js`、`p1.dialects.test.js`、`p1.compiler.test.js`、`p1.templates.test.js`、`p1.projection.test.js`、`p1.cli.test.js` | 57 个新用例；P0 测试继续通过（仅把覆盖用例按 `producedBy` 过滤） |
| 文档 | `README.md`（§10 P1 新增）；本报告 | 新 CLI 用法、库调用、IR 字段、方言、哈希、模板、新错误码表 |

---

## 2. 验收对照（Q1–Q7 默认）

| 默认结论 | 落地情况 |
|---|---|
| Q1 只做 3 方言 / 3 模板 / 表单投影 | ✅ 方言表只有 deepseek / claude / gpt；模板只有 3 个文件；其余 5 方言、17 模板、自定义方言加载器均未做 |
| Q2 冻结 P0 约定，新增可选字段 | ✅ 未改任何 P0 约定；`node.intent`、`contract.failure`、`contract.contractTests`、`contract.minTests` 均为可选；既有 17 fixtures 全部照旧通过 `validateIR` |
| Q3 contractHash = sha256(canonicalJson(contractCore)) | ✅ `contractCore = { contract(去 contractTests), boundaries(按 id 升序) }`；5 个黄金哈希（valid-minimal / valid-loop / 3 模板）在测试中固定；三方言产物 `contractHash` / `contractSnapshot` / `canonicalContract` 一致；篡改哈希或快照必被 `verifyContractHash` 抓住 |
| Q4 validateTemplate 阻断 + contractTests 本地确定性 | ✅ `validateTemplate` 通过才可 `--template` 编译；`FORGE_E_TEMPLATE_GATE`；9 种断言；`FORGE_E_SELF_CERT_FAILED` 仍为预留；P1 不调模型、不执行 IR |
| Q5 投影只做纯数据 + 文本 / JSON CLI | ✅ `projectForm`（纯 JSON、`readonly: true`、`irDigest`、label + internalName）、`projectTextDag`、`toMermaid`；`forge-project --format form|dag|mermaid [--json]`；无 UI |
| Q6 token 偏差实测推迟 P2 | ✅ 只做离线确定性估算 `ceil(cjk*0.8 + others/4)` 与预算拦截；未声称实测偏差 |
| Q7 P1 保持纯库 + CLI；DSH 薄封装放 P1 之后 | ✅ 本仓库仍是纯 ESM 包 + 三个 CLI；未加 DSH 宿主 manifest/工具/面板 |

**P1 验收（计划 §6）逐条**：

1. ✅ 同一 IR 三种方言的 `contractHash` 与 `contractSnapshot` 完全一致（`compileAll` 对三方言逐一比对并在不一致时报 `FORGE_E_COMPILE_CONTRACT_MISMATCH`）；从每个产物中抽取的契约块与 `canonicalContract` 逐字节相等并复核哈希。
2. ✅ 三个模板通过 `validateTemplate` 与 `compileAll(..., {strict:true})`：`validateIR` 0 错 0 警、模板门禁 0 错 0 警、污染扫描 0 命中、否定式指令超限 0 次。
3. ✅ 管线校验全部有测试：占位符、契约块一致性、否定式指令上限（默认警告 / strict 错误）、预算（单节点 / 整份 / 三方言合计）、空 intent 净化。
4. ✅ `projectForm` / `projectTextDag` / `toMermaid` 确定性、只读（不改 IR、不改 IR 文件）、测试断言两次调用深相等；黄金输出目前通过结构断言覆盖（未单独落 `.snap` 文件，见 §5 说明）。
5. ✅ 所有 P0 测试（validate 65 / governor 50 / cli 30）保持通过；只改了 `test/validate.test.js` 的覆盖用例：按 `producedBy` 把新码划归 P1 测试负责。
6. ✅ `README.md` 增补 P1 章节；`docs/P1-decisions.md` 已落盘；本报告。

---

## 3. 测试与实测

**测试命令**（受限沙箱内 `node --test` 的每文件子进程 spawn 会 `EPERM`，故用等价的单进程模式；正常终端直接 `node --test`）：

```powershell
node --test --test-isolation=none
```

**结果**：`tests 202 / pass 201 / fail 0 / skipped 1`。

| 组 | 用例数 | 通过 | 跳过 |
|---|---|---|---|
| P0：validate 65 + governor 50 + cli 30 | 145 | 144 | 1（真实子进程冒烟用例在受限沙箱自动 skip） |
| P1：contract / dialects / compiler / templates / projection / cli | 57 | 57 | 0 |
| **合计** | **202** | **201** | **1** |

- P1 新增的 11 个码全部被至少一个通过用例实际产出并断言（`FORGE_E_CONTRACT_HASH_MISMATCH`、`DIALECT_INVALID`、`TEMPLATE_GATE`、`COMPILE_DIALECT_UNKNOWN`、`UNRESOLVED_PLACEHOLDER`、`BUDGET_EXCEEDED`、`CONTRACT_MISMATCH`、`NEGATIVE_LIMIT`、`EMPTY_INTENT`、`FORGE_W_NEGATIVE_LIMIT`、`FORGE_W_SANITIZED`）；`validate.test.js` 的覆盖用例现在只对 `producedBy === "validateIR"` 的码负责，并校验所有 `producedBy` 都是已登记入口。
- **真实子进程**（PowerShell 直接调用，非测试内 spawn）：
  - `node packages/forge-cli/bin/forge-compile.js --ir templates/feature-slice.json --template --out <tmp>` → 退出码 0，写出 `manifest.json` + 3 个 `tpl.feature-slice.<dialect>.prompt.md`；
  - `... --ir fixtures/bare-edge.json` → 退出码 1；`... --ir fixtures/valid-minimal.json --dialect gemini` → 退出码 1；
  - `node packages/forge-cli/bin/forge-project.js templates/research-brief.json --format dag` → 退出码 0，首行 `# 文本 DAG · 证据研究简报（tpl.research-brief）`；
  - `... --format mermaid --json` → 退出码 0；`... --format form --json` → 退出码 0，`title=证据研究简报`、`nodes=19`、`readonly=true`；
  - `node packages/forge-cli/bin/forge-project.js`（无参数）→ 退出码 2。

**三个模板的编译结果（strict，`now=2026-12-18T00:00:00.000Z`）**：

| 模板 | intent 节点 | deepseek / claude / gpt token 估算 | contractHash |
|---|---|---|---|
| feature-slice | 6 | 2475 / 2566 / 2506 | `sha256:ef2f77e891bad4e2fd4d63c7ec4883923f839a40ee63571b8a3625621b36cf7d` |
| repair-review-merge | 6 | 2850 / 2934 / 2875 | `sha256:2ebb9d2e78c41a302168fe20c214bd8d953456e0755ce810ada88e29175f7e0a` |
| research-brief | 9 | 3529 / 3673 / 3579 | `sha256:59a1f864f7d902beab1e2798d0bab6feaf70d2286a7134e5d24a90fe8ba27c19` |

（预算分别为 100000 / 80000 / 120000 tokens，均远低于上限；三个模板的 6/6/9 个 intent 节点全部编译为节点 prompt，无净化移除、无否定超限警告。）

**P0 黄金哈希（未变）**：valid-minimal `sha256:6594f33a…94884`；valid-loop `sha256:8b860fa7…d4af5`（完整值见 `test/p1.contract.test.js`）。

---

## 4. 模板设计要点

- **feature-slice（功能切片交付，11 节点）**：start → clarify → write_contract → route_contract{ready,missing} → implement(worktree, gate) → write_tests(worktree) → acceptance_check → route_accept{pass,fail} → merge(worktree, go) → final_join(quorum(1)) → report。`minTests: 3`。缺失契约走 missing → final_join 只输出；验收失败走 fail → final_join 只输出；只有 pass → merge。8 条 contractTests（含 `port-no-path` 两条、`path-exists`、`edge-exists`、`ir-field contract.minTests=3`、`node-field isolation=worktree` ×2、`node-exists branch min 2`）。
- **repair-review-merge（故障修复·评审后合并，15 节点）**：start → triage → route_need_info{need_info,enough} →（ask_user human_gate, maxAsks 2 → info_join any）→ reproduce → route_reproducible{reproduced,unclear} → fix(worktree) → write_test → verify → route_verified{verified,unverified} → human_confirm(human_gate, maxAsks 2) → merge → merge_join(quorum(1)) → report；unclear / unverified 直接去 merge_join 转人工裁决，不通向 merge。6 条 contractTests（含「unverified 端口不可达 merge」「人工批准边存在」）。
- **research-brief（证据研究简报，19 节点）**：plan_queries → search_docs ∥ search_web（`onError: default`，`defaultOutput: {sources: []}` 降级）→ merge_sources(all) → assess_gaps → route_coverage{gap,covered}；covered → clean_gate(all) → evidence_join(any)；gap → followup_queries → followup_search → followup_merge(all) → evidence_join(any)；→ extract_claims → cross_check → route_conflict{has_conflict,clean}；has_conflict → human_review(human_gate, maxAsks 2) → review_join(any)；clean → review_join；→ compose_brief → report。7 条 contractTests（并行汇合、all 策略、冲突→人工、交叉核对输出字段、网络降级、两个以上分支、输出名 research_brief）。

> 模板采用「join 节点作为门 / 汇合点」的方式表达可选分支：`clean_gate(all)` 只在「首轮证据 + covered 信号」都到达时完成；`followup_merge(all)` 只在 gap 路径完成；`evidence_join(any)` 汇合两路之一。它们的输出 schema 是声明（join 的计算语义属于运行时，P2）。静态校验与门禁只验证结构/契约/断言，不执行 IR。

---

## 5. 实现选择、偏差与已知边界（需知道的事实）

1. **`validateTemplate` 放在 `forge-authoring/validate-template.js`** 而不是 `core-contracts`：避免 core-contracts ↔ authoring 循环依赖。Q4 的语义不变。
2. **`contractCore` 的 contract 部分包含除 `contractTests` 外的全部字段**（含 `failure`、`minTests` 等将来新增字段）；节点边界字段固定清单见 `docs/P1-decisions.md` §3（含 `kind / impl / contextScope / memoryScope / fanout…` 等）。`contract` 内若含 `targetModel / dialect / dialects / provider / dialectHints / tokenEstimator` 会被剔除。**如认为应调整字段集合，改 `contract.js` 的 `BOUNDARY_FIELDS` 并同步黄金哈希。**
3. **否定式指令超限**：规范在「硬规则 / 警告」之间不一致；P1 取「默认警告 `FORGE_W_COMPILE_NEGATIVE_LIMIT`，`--strict` 升级 `FORGE_E_COMPILE_NEGATIVE_LIMIT`」（计划 §8 已提示）。上限 2（`MAX_NEGATIVE_INSTRUCTIONS`）。`contract.forbid` 与方言外壳不计入。模板门禁通过 `compileAll(strict)` 验证三个模板都没有超限。
4. **`contract.minTests` 是 P1 为 feature-slice 新增的可选契约字段**（`integer ≥ 1`，进入 contractCore 与哈希）。规范没有这个字段；如不想扩展契约，可改为纯 `ir-field`/文档约定（届时模板哈希会变）。
5. **`compileAll` 的预算口径**：单节点 prompt 与整份 prompt 都不得超过预算，**并且**同一 IR 的三方言产物 `tokenEstimate` 之和不得超过预算（plan 的 Q6 口径）。因此 valid-minimal 在预算 1000 时单方言可编译、三方言合计超限会报 `FORGE_E_COMPILE_BUDGET_EXCEEDED(path=artifacts)`。三个模板预算充裕不受影响。
6. **净化器 / 污染扫描是正则启发式**：会移除整句包含模型名 / 角色扮演 / 思维链 / JSON 模式等的句子，可能误删含这些字样的正当句子（宁可让作者改写）；它不是安全过滤，不替代人工审阅。P1 不扫描非 intent 字段（`contract`、`description` 可自由描述），门禁扫描的是所有节点的 intent 文本。
7. **方言渲染的外壳文本**（`rules` / `outputContract` / 标题）是方言描述数据自带的公共指令；作者意图只来自 `intent`。三种方言共享的只有 contract 原文（逐字节），外壳文本按语言风格不同——不要求三方言 prompt 相同，只要求契约一致。
8. **模板 `contractTests` 在 P1 只执行本地确定性断言**：不做真实模型评测（P2 的 `contractEvals`）；不重跑子代理。`evaluateAssertion` 对未知断言类型返回 `{ok:false}`（门禁报 `FORGE_E_TEMPLATE_GATE`）。
9. **`definitions` 的实例化展开仍未实现**：P1 的 compiler / projection / template gate 只处理根图（三个模板均为 coarse 根图、无 definitions）；P0 的 definitions 结构/深度校验照旧。如果后续要用 block 级模板，需先实现展开（未在 P1 范围内）。
10. **投影黄金输出没有单独 `.snap` 文件**：测试用精确结构/子串断言与确定性复算（两次调用相等、irDigest 可复算、`promptDigest` 可复算）代替快照文件；如需纯快照夹具可在后续追加，不影响功能。
11. **CLI 名称**：架构文档写 `forge compile`，实现沿用 P0 的 `forge-compile` / `forge-project` 独立 bin（与 `forge-validate` 一致）；`package.json` 已加三个 bins/scripts。`--json` 的单方言 / 多方言输出形状见 README §10.1（单方言且无 `--out` 直接输出 artifact；其余包装）。
12. **`projectForm` 的端口只暴露机器名 `name` 与类型**（JSON Schema 的 properties 没有 label 字段）；`inputs/outputs` 用契约条目的 `label ?? name`。节点 / 边使用节点 `label`（回退到 id）。`internalName` 单独附带，供调试/自动化使用。
13. **`projectTextDag` 的分层是忽略 `back-edge` 的最长路径分层**；同一层按 IR 节点顺序；未做布局优化或跨层对齐（纯文本展示即可读）。
14. **P1 交付时不做 DSH 薄封装**（按 Q7 放 P1 之后）。P1 提交时仓库仍是纯库 + CLI；随后 P1.5（`0.3.0`）已补上 Host 薄封装，见 `docs/P1.5-DSH-wrapper.md` 与 README §11。`package.json` `private: true` 未变，未发布 npm。

---

## 6. 遗留 / 下一步建议

- **P1 之后（Q7）**：已交付 — P1.5 `0.3.0` 的 DSH 薄封装注册三个工具 `spinner_validate / spinner_compile / spinner_project`（bundle manifest + Host 入口，不引入 runtime，不含 UI）；见 `docs/P1.5-DSH-wrapper.md`。
- **P2 运行时**：真正执行三个模板（join 输出计算、human_gate 暂停恢复、subagent 适配器）；届时再评估模板中 `join` 节点输出现象（如 `clean_gate` 的 `rounds` / `review_join` 的 `review_note`）需要 runtime 规则支撑。
- **P2 模板治理**：`contractTests` 真实重跑 + `FORGE_E_SELF_CERT_FAILED`；`definitions` 实例化展开；token 偏差实测；方言注册表扩展（gemini / kimi / qwen / grok / generic，**已由 P3b 交付**）与自定义方言加载。
- **待架构确认**：`contract.minTests` 是否保留；`contractCore` 字段清单是否增减；否定式指令上限默认警告是否符合预期。

---

## 7. git 记录

- 本报告与 P1 全部交付物在同一提交（`feat: P1 — …`，见 `git log`）；提交后工作区应保持干净。
- 验证：`git status`（clean）；`node --test --test-isolation=none`（202 / 201 pass / 1 skip / 0 fail）。
