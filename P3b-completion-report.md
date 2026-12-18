# dsh-spinner · P3b Completion Report（八个内置方言 + 自定义方言加载器）

- **日期**：2026-12-18
- **版本**：`0.6.0`（P0 + P1 + P1.5 + P2 + P3a + P3b）
- **仓库**：`382quaii/dsh-spinner`；本地 `D:\86135\Documents\dsh\workspace\dsh-spinner`
- **依据**：主规范 §5.2（8 个内置方言；用户自定义方言两项检查 + explain）/ §5.4 / §12 P2 行「其余 5 个方言」；P1 决定 Q1；P3a 报告 §6。
- **本轮范围**：补齐 `gemini / kimi / qwen / grok / generic` 五个内置方言（共 8 个）；实现自定义方言加载与校验（字段完整 + 契约一致性）；CLI `forge-compile --custom-dialects / --dialects-dir`；更新相关测试/文档。**不做**：org 层、其余 17 模板、`bounds.retries` / `activeMs`、真实 contractTests、token 偏差实测、UI。

## 1. 交付物

| 交付物 | 位置 | 说明 |
|---|---|---|
| 五个新内置方言 | `packages/forge-authoring/dialects/{gemini,kimi,qwen,grok,generic}.json` | 按 §5.2 特质设计外壳；纯数据；全部通过 `validateDialectDescriptor` |
| 注册表更新 | `packages/forge-authoring/dialects/index.js` | `BUILTIN_DIALECT_IDS` 8 个（顺序 deepseek, claude, gpt, gemini, kimi, qwen, grok, generic）；`loadDialects()` 加载 8 个 |
| 编译器更新 | `packages/forge-authoring/compiler.js` | `compileAll` 默认编译 8 方言；传入 `options.dialects` 时按「内置固定顺序 + 其余按 id 排序」全量编译（支持自定义方言）；错误消息更新 |
| 自定义方言加载器 | `packages/forge-authoring/dialect-loader.js`（新） | `defaultCustomDialectDir / loadCustomDialects / loadAllDialects / verifyDialectContract / explainDialectErrors`；两项检查；错误 `FORGE_E_DIALECT_INVALID` |
| 探针 IR | `packages/forge-authoring/probe-ir.json`（新） | 基于 valid-minimal，为 draft 加 `intent`（goal + acceptance），供契约一致性检查真实渲染 intent 节点 |
| 包导出 / 版本 | `packages/forge-authoring/index.js`、`package.json` | 导出加载器 API；`./authoring/dialect-loader` 子路径；版本 `0.6.0`；files 加 `P3b-completion-report.md` |
| CLI | `packages/forge-cli/bin/forge-compile.js` | `--custom-dialects`、`--dialects-dir <dir>`；加载失败退出 1 + 解释；`--json` 错误载荷；`--out` 写 8 + 自定义数量 + manifest |
| 测试更新 | `test/p1.dialects.test.js`、`p1.compiler.test.js`、`p1.cli.test.js`、`p1.templates.test.js`、`dsh-plugin.test.js` | 旧「3 方言 / 3 产物 / 3 文件」断言更新为 8；未知方言样例 gemini → llama；CLI 文件内容断言改为通用契约内容；DSH 工具 dialect 枚举 8 个 |
| 新测试 | `test/p3b.dialects.test.js`（9） | 八方言、自定义目录/格式/两项检查/冲突/失败解释、CLI 自定义方言 |
| 文档 | `README.md` §10.4 更新 + §14 新增、`docs/P3b-dialects.md`、本报告；涉及方言数量的旧报告加注记 | 八方言表、自定义格式、API、CLI、限制 |

**未改**：P0/P1/P1.5/P2/P3a 的核心实现与测试逻辑（仅更新方言数量相关断言）、runtime、模板内容/哈希、契约核心。

## 2. 验收对照

| 项 | 状态 | 证据 |
|---|---|---|
| 8 个内置方言全部能编译且契约一致（主规范 §5.5） | ✅ | `p1.compiler` 八方言 compileAll；`p1.templates` 三模板 × 8 方言 strict 通过、hash/snapshot/canonical 一致；`p3b.dialects` 用例 1（8 promptDigest 互异、8 标记各不同、各内嵌同一 canonical） |
| 五个新方言体现各自特质（gemini 思考层级 / kimi 四要素 / qwen 五段式 / grok 模式声明 / generic 最小结构） | ✅ | 五个 JSON 描述；`p3b.dialects` 用例 1 断言各自独有外壳文本 |
| 全局/预算/模板门禁行为不变 | ✅ | p1 全量测试通过（仅更新数量断言）；三模板哈希仍为 P3a 值（edbf853d… / 5a965f27… / 4a99f1ef…）；valid-minimal/valid-loop 哈希不变 |
| 自定义方言目录默认 `<DSH_HOME 或 ~/.dsh>/forge/dialects` | ✅ | `p3b.dialects` 用例 2（DSH_HOME 覆盖与默认路径） |
| 自定义方言字段完整检查（缺字段 → 拒绝并说明缺什么） | ✅ | 用例 5（缺 contractClose/rules → 错误含字段名；explainDialectErrors 列出）；坏 JSON / 坏文件名同样拒绝 |
| 自定义方言契约一致性检查（同 IR 编出相同 contractHash / snapshot） | ✅ | 用例 4（合法自定义方言 hash/snapshot 与内置一致、verifyContractHash 通过）；用例 7（字段合法但残留未知占位的方言被拒，理由为契约一致性检查失败）；用例 8（探针 IR 合法 + deepseek 基准一致） |
| 内置方言不被自定义方言覆盖 | ✅ | 用例 6（id 冲突被拒；内置 deepseek 原样） |
| 加载失败拒绝加载并 `explain()` 缺什么 | ✅ | `explainDialectErrors` 输出中文清单（错误码/路径/消息/hint）；用例 5、7 |
| 合格自定义方言可与内置一起批量编译，顺序确定 | ✅ | 用例 4：`loadAllDialects` 9 个；`compileAll` 顺序 8 内置 + team-x，contractHash 全一致 |
| CLI 支持自定义方言；不合格退出 1 不产出 | ✅ | 用例 9（全量 9 份、单方言 team-x、无标志时未知、失败 stderr/JSON 载荷） |
| 不加载时行为不变（默认仅内置 8） | ✅ | 用例 3（不存在/空目录 ok）、用例 4 末（默认 compile team-x → DIALECT_UNKNOWN） |
| 旧 P1/P2/P3a 测试与 DSH 薄封装不回归 | ✅ | 全套 263：262 通过 + 1 既有沙箱跳过；dsh-plugin 测试枚举更新并通过 |

## 3. 测试结果

- `node --test --test-isolation=none`：**263 项 / 262 通过 / 1 跳过（既有 P0 沙箱真实子进程用例）/ 0 失败**。
  - P0 145（144 过 + 1 skip）、P1 57、P1.5 10、P2 22、P3a 20、P3b 9。
- 三模板 strict 八方言编译（`now=2026-12-18T00:00:00.000Z`）token 估算合计（约）：
  - feature-slice：2503+2593+2534+2527+2601+2494+2496+2467 = 20215 / 预算 100000
  - repair-review-merge：2907+2991+2932+2931+3005+2898+2900+2871 = 23435 / 预算 80000
  - research-brief：3683+3828+3733+3708+3831+3673+3670+3647 = 29773 / 预算 120000
- 新方言没有改变模板与 fixtures 的 `contractHash`（黄金值未动）；P3a 之后无契约核心改动。

## 4. 实现选择与已知限制

1. **五个新方言严格按主规范 §5.2 选取**：`gemini / kimi / qwen / grok / generic`（不是 plan/旧文档里一度误写的 qwen/kimi/glm/doubao/minimax；本报告与 README 已更正，旧 P1/P3a 报告的该处笔误也在文首/相应处加注更正）。
2. **方言描述 schema 与 P1 相同**：没有引入新字段；各内建方言的思考层级 / 四要素 / 五段式 / 模式声明 / 最小结构通过 `rules` / `outputContract` / 标题文本表达，模板仍不含任何方言标记（模板门禁扫描结果不变）。
3. **`compileAll` 的方言集合**：默认 8 内置；注入 `dialects` 时编译其中全部条目（`BUILTIN_DIALECT_IDS` 中存在的按固定顺序，其余按 id 排序追加）。自定义方言只在显式传入时参与，绝不隐式扫描用户目录。
4. **自定义方言校验用单一探针 IR**：带一个 intent 节点的 valid-minimal 衍生版。能真实走 node 渲染，因此可捕获残留占位符 / 契约块破坏；不能形式化证明对任意 IR 均正确（不限制其外壳文本内容）。
5. **错误码复用 `FORGE_E_DIALECT_INVALID`**：字段错误与契约一致性失败都用它，消息区分（「契约一致性检查失败」）。未新增错误码（`errors.js` 的 `producedBy` 不改）；P3b 测试直接断言该码。
6. **合格与不合格混合目录**：合格方言仍进入 `dialects`，但 `ok=false`；`loadAllDialects.ok` 因此为 false，CLI 以失败退出且不编译（保守：宁可让用户先修坏文件）。库调用者可自行选择是否使用部分结果。
7. **未做**：自定义方言热加载/文件监听、子目录、继承/组合方言、CLI 列出方言目录的选项；这些不在本轮范围。
8. **DSH 薄封装**：`spinner_compile` 的方言枚举随 `BUILTIN_DIALECT_IDS` 自动变 8 个；工具不加载自定义方言（如需，可在 Host 层加 `templatesDir` 类似的配置，属后续）。当前 desktop profile 为 `link:` 安装，已加载的进程仍用旧模块缓存，新会话/重载后生效。
9. 其余未做项同 P3a：org 层、其余 17 模板、`bounds.retries`、`activeMs`、真实 contractTests、token 偏差实测、UI。

## 5. 下一步

- org 层（flat / phased / pair）——主规范 §6 有较完整设计，将是下一个大块。
- 其余 17 模板与 reserved 模板入库、`contractTests` 真实重跑 + `FORGE_E_SELF_CERT_FAILED`、token 偏差实测、`bounds.retries` / `activeMs`、DSH 工具/UI 扩展。
