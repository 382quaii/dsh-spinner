# dsh-spinner · P5a Completion Report（只读可视化画布）

- **日期**：2026-12-18
- **版本**：`0.10.0`（P0 + P1 + P1.5 + P2 + P3a/b/c/d + P4 + P5a）
- **仓库**：`382quaii/dsh-spinner`；本地 `D:\86135\Documents\dsh\workspace\dsh-spinner`
- **依据**：用户「先做只读，方便检查其他工作」；前期调研 `D:\86135\Documents\dsh\workspace\dsh-spinner-P5-canvas-research.md`；实现设计 `docs/P5-canvas.md`。
- **范围**：会话顶部 `conversation.view` 新标签「画布」（只读）；`packages/forge-canvas` 画布模型；`/api/spinner/canvas` 与 `/api/spinner/canvas-layout`；布局坐标持久化；SVG 画布交互（平移/缩放/适应/拖节点/重排/节点与边检查面板）；校验锚点。**不做**：编辑 IR、运行态、org 套用、自定义方言、undo/redo、小地图、i18n。

## 1. 交付物

| 交付物 | 位置 | 说明 |
|---|---|---|
| 画布模型 | `packages/forge-canvas/model.js`、`index.js`（新） | `buildCanvasModel(ir,{layout,templateId})`：Kahn 分层（忽略回边、余环兜底）、层内重心排序、5 列换行带布局、节点/边/端口/条件/徽标/循环/org/校验锚点/stats/bounds；纯函数不改 IR |
| 布局存储 | `src/dsh/preferences.js` 扩展 | `canvasLayoutsFile(env)`、`sanitizeLayoutPositions`、`readCanvasLayouts`、`writeCanvasLayouts`（原子写、损坏回退、模板 id 白名单、±1e6 限制、最多 500 节点） |
| Host API | `src/dsh/ui.js` | `SPINNER_API.canvas` / `.canvasLayout`；`buildCanvas()`；`createSpinnerApi` 新增 `canvas` / `updateCanvasLayout` / `layoutsFile`；`createSpinnerRoutes` 扩为 5 条；`SPINNER_CAPABILITIES` 加 p5 |
| Client | `ui/client.js` | 新增 `SpinnerCanvas` 组件与 `CANVAS_CSS`；`apply` 新增 `conversation.view` / `spinner-canvas`（order 25，label 画布）；保留 settings.section |
| 清单 / 版本 | `package.json` | `version 0.10.0`；exports `./canvas`；files 加 `P5-completion-report.md`；`test/dsh-plugin.test.js` 版本断言 0.9.0→0.10.0 |
| 测试 | `test/p5.canvas.test.js`（7）、`test/p4.ui.test.js` 更新 | 见 §3；全套 **297 项：296 通过 + 1 既有沙箱跳过 + 0 失败**（P0 145 / P1 57 / P1.5 10 / P2 22 / P3a 20 / P3b 9 / P3c 11 / P3d 8 / P4 8 / P5 7） |
| 文档 | `docs/P5-canvas.md`、本报告、`README.md` §18 + 标题/目录/状态 | 设计、API、交互、实测、限制 |

**未改**：核心校验/编译器/runtime/org/模板/方言/哈希、P4 设置页逻辑（设置页测试只更新路由/标签数量断言）、其它插件数据、profile `cordis.patch.yml`；仅用 plugin_manager 重新启用 `include:spinner` 让 Host 新代码生效（之后保持 enabled）。

## 2. 功能清单（真实 DSH Desktop 实测）

| 项 | 结果 | 证据 |
|---|---|---|
| 顶部标签出现 | ✅ | 截图会话顶部栏：对话 / 轨迹 / 上下文 / **画布** / 编队 / 统计 / …；位于 上下文 与 编队 之间（order 25） |
| Host 重载 | ✅ | 客户端 HMR 先出现标签，但旧 Host 进程对 `/api/spinner/canvas` 返回 404；`plugin_manager set_plugin include:spinner enabled:false → true` 后接口 200、画布加载成功（非重启 DSH） |
| 画布渲染 feature-slice | ✅ | 标题 `dsh-spinner 编排画布 只读`；模板下拉「功能切片交付（feature-slice）」；绿色「校验通过」；`11 节点 · 25 边`；`sha256:edbf853d46…544d73`；3 带 5/5/1 布局；节点类别色带（灰步骤/蓝输入/绿输出/橙分支/紫汇合）；分支橙色虚线带条件标签（ready/pass/missing/fail）；join 紫色；箭头、端口圆点、左下类别图例、右上缩放工具条（67% / − + 适应 100% 重排） |
| Inspector（未选中） | ✅ | 模板名 + 校验 pill、描述、#starter/#feature/#worktree 标签、统计 11 节点 / 25 边 / 11 层 / 2·1·0 分支汇合人工、操作提示、校验诊断无错、org 未声明提示、contractHash / irDigest / manifest 信息 |
| 节点检查 | ✅ | 点击「需求澄清」→ 高亮；Inspector 显示 意图（把功能请求澄清为可验收的需求陈述…）、验收两条、kind atom·subagent、L1·272,0、角色 —、输入 `request: string`、输出 `requirements: string` / `open_questions: array`、原始 JSON（只读）折叠 |
| 拖节点 + 布局保存 | ✅ | 拖动「需求澄清」→ 节点与边移动，顶部「布局已保存（仅坐标，不改 IR）」，Inspector 坐标 L1·323,90；磁盘 `~/.dsh/storages/dsh-spinner/canvas-layouts.json` 写入 11 个节点坐标（clarify 323.34 / 89.55） |
| 重排 | ✅ | 点击「重排」→ 提示「已重排：恢复自动分层」，节点回到自动位置，Inspector 回概览，磁盘 layouts 变为 `{}` |
| 只读边界 | ✅ | 未新增编辑/运行/写 IR 代码；契约哈希在画布 header 与模型一致（edbf853d…），拖动/重排后不变 |

## 3. 测试

- `test/p5.canvas.test.js`（**7 / 7 通过**）：
  1. `feature-slice` 画布模型：哈希/模板名/统计（11/25/11/2·1·0）/所有节点有限坐标与尺寸/端口与 request 输出/换行带位置（write_tests L5 col0、acceptance_check L6 x=272 y 更深）/分类（input、branch、join、output、atom）/join 策略 quorum(1) 徽标/分支边条件与标签/join 入边标签/data 边/包围盒/不修改原 IR。
  2. human_gate / join / loop 回边 / 校验锚点：repair 15 节点 36 边 2 human_gate、human 分类与徽标、merge_join 分类、分支边 variant；valid-loop 循环字段（loop.revise、maxIterations 10、termination 表达式）、loop 节点分类、回边 variant/标签 `↺ loop.revise`；schema-missing 校验失败，错误映射 `nodeId` 且节点 `errorCount` 合计等于锚定错误数；`computeLayers`/`nodeCategory`。
  3. 保存坐标覆盖：start 123.5/-45 生效、ghost/非法坐标忽略、bounds 扩边、非法坐标回退自动、哈希不变；org pair 叠加（roles=2、judge reviewer、rework 2、draft=reviewer/审阅者、role 徽标、哈希仍不变）。
  4. 布局存储：`DSH_HOME` 路径、`sanitizeLayoutPositions`（取整/clamp/无效字段删）、缺文件、原子写且无 tmp、模板 id 白名单、读回一致、损坏回退带 error。
  5. `buildCanvas`：research-brief 19 节点 39 边成功、未知模板/非字符串 → `SPINNER_E_INPUT`。
  6. API 路由（模拟 req/res）：POST canvas 200、POST canvas-layout 保存后 canvas 返回保存的坐标与 savedLayoutUsed、clear 后回自动、未知模板 400、非法坐标 400、缺 positions 400、GET → 405 `SPINNER_E_METHOD`。
  7. Client：源码含 `conversation.view` 注册文案/id/order/label、canvas API 字段、无禁用 DOM/eval 写法；VM 沙箱执行 `ui/client.js`，`apply` 注册 settings.section 与 conversation.view 两项；conversation.view 元数据 `{id:'spinner-canvas', order:25, label():'画布'}`，component 为函数。
- 全套：**297 项 / 296 通过 / 1 跳过（既有 P0 真实子进程用例在沙箱内跳过）/ 0 失败**。`node --check` 通过 `ui/client.js`、`src/dsh/ui.js`、`src/dsh/preferences.js`、`packages/forge-canvas/model.js`。
- 运行中 DSH Desktop Cua 实测：见 §2。

## 4. 实现选择与已知限制

1. **只读定位**：画布不提供任何 IR 编辑/参数改写/运行控制。唯一写入是布局坐标（插件存储 `canvas-layouts.json`），并在 UI 文案明确「仅坐标，不改 IR」；契约哈希不变（模型用 `contractHash(ir)` 现算，移动坐标不改模型节点原字段）。
2. **仅内置模板**：`/api/spinner/canvas` 与设置页工作台一样只读取包内三个 starter 模板，不接受任意文件路径/内联 IR（避免读用户工作区文件，保持与 P4 相同安全面）。检查自己的工作 IR 需后续加「粘贴 IR / 选择文件」只读入口。
3. **自动布局换行**：长链每 5 层换一带（5/5/1 for feature-slice；research-brief 4 带），带内左→右、带间自上而下；跨带边用向下弯曲线。不是最优的图布局，但确定性强、可读；用户可手工拖节点并保存。
4. **org 仅显示 IR 已声明**：三模板本身未声明 `org`，所以默认 Inspector 显示「此 IR 未声明 org」；模型支持带 org 的 IR（测试用 pair 叠加验证；org 不参与契约哈希）。P5 不自动 applyOrgPattern；如需从画布预览五种 org 需后续加只读叠加开关。
5. **无运行态**：不接 runtime（不显示 running/waiting human_gate/失败节点、无日志/耗时/token/trace、无 pause/resume/intervene）。这是 P5b 的范围。
6. **交互依赖 Pointer Events**：节点拖动/平移使用 Pointer Events（现代 Chromium 正常）；为兼容点击性另给节点加了 onClick 选择。Cua 的 drag/click 实测有效；未用键盘操作。
7. **布局全局按模板**：不同会话/工作区共享同一模板坐标；不随会话存储，不写入 IR。窗口大小变化后需手点「适应」重新居中。
8. **UI 测试非浏览器自动化**：Client 单测通过 VM 注册验证 + 真实页面 Cua 截图验证；未做 Playwright/像素回归。
9. **其它未做**：自定义方言预览、自定义 IR、编辑画布、undo/redo、多选、小地图、边的手工路由、移动端适配、i18n、其余 17 模板、bounds.retries/activeMs、真实 contractTests、token 实测。

## 5. 下一步

- **P5b 运行态驾驶舱**：新增只读 `/api/spinner/runs`（列出当前 runtime 单例的 run 状态/检查点/事件日志摘要），画布节点叠加状态/耗时/token/失败；human_gate 与 org escalation 等待时顶部横幅；有副作用的控制（pause/resume/step/requestRework/intervene）要确认 + governor。
- **P5c 编辑画布**：选择模板后拖出节点/连线，每次修改实时 validateIR 报错锚点，草稿保存/导出 IR，撤销重做。
- 只读扩展：自定义 IR 粘贴/文件只读打开、org 模式只读叠加、小地图/快捷键、布局导出。
