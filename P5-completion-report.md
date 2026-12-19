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

---

## v2 追加（2026-12-19，v0.11.0）——按用户四条反馈重做，网格积木与吸附暂缓

用户反馈：①上下左右都能连接；②像 Turing Complete / CAD：线有颜色、工程化图谱；③不要蛇形，像 IDE 一样；④形状不限于长方形。随后补充：形状可用「网格积木（polyomino）」+ 网格吸附，但**先不做 ** `网格 polyomino` 与 `吸附`（对体验改变大，单独 git 提交）。本轮按确认的默认先交付其余全部内容。

### 交付

| 交付物 | 位置 | 说明 |
|---|---|---|
| 几何模块（新） | `packages/forge-canvas/geometry.js` | `SHAPE_SPECS / SHAPE_BY_CATEGORY / SHAPE_LABELS / SIDES / SIDE_NORMAL / SIDE_LABELS / WIRE_COLORS / WIRE_LABELS / WIRE_STROKE / WIRE_DASH / wireColorKey / edgeWireMeta / shapePath / pinAnchor / routeAllEdges / roundedOrthoPath / ROUTE_*` |
| 模型 v2 | `packages/forge-canvas/model.js`、`index.js` | 单轴左→右分层（不用 MAX_COLUMNS 折行）；六形状；四向引脚分配与锚点；边语义色/线宽/虚线；`columns` 列参考线；正交路由结果 `route/routeLength/labelPoint`；`schemaVersion/layoutVersion=2`；导出 `COLUMN_WIDTH/COLUMN_GAP/ROW_GAP/LAYOUT_PADDING` 等 |
| Client v2 | `ui/client.js` 的 `SpinnerCanvas` 段 | 内联路由副本（拖动实时重算）；矢量形状 + 四向引脚；彩色语义导线 + 圆角正交路径 + 颜色 marker；列参考线与列带；左下可筛选语义图例；右上缩略图（点击跳视口）；悬停/选中淡化无关；拖节点保存；「整理」清布局回单轴自动分层并回 100% 左起点；Inspector 端口侧/颜色、边 wire 详情。新增绘制无新依赖、无 iframe、无 HTML 注入 |
| 版本 / 文档 | `package.json` → `0.11.0`；`README.md §18`、`docs/P5-canvas.md` v2 追加、本报告 | 说明本次范围与暂缓项 |

**未改**：IR、三模板、方言、契约哈希、governor、runtime、org、P4 设置页；Host API 仍为 5 条，无需新增接口；canvas-layouts.json 格式不变（布局坐标仍是视图元数据）。

### 实测（DSH Desktop，Cua 截屏）

1. 运行中的 DSH 重新装载：先在旧 Host 进程上看到新 Client 请求到旧模型（缺 shape/pins → 无导线）；按既有做法 `plugin_manager set_plugin include:spinner enabled:false→true` 重新装载 Host 后，点刷新即得到 v2 模型（无需重启 DSH）。**提醒：本轮改了 Host 模型代码，使用中若仍见旧折行图，请关→开一次 spinner 插件刷新。**
2. 打开「画布」→ feature-slice：`11 节点 · 25 边 · 11 列`；100% 从 R0 起单行左→右，无折行；`start` 蓝色描边胶囊、`clarify/write_contract/...` 切角芯片、`route_contract/route_accept` 橙色六边形、`final_join` 圆形、`report` 胶囊；列参考线 R0…；右上缩放条 `− 100% + 适应 100% 整理` 与缩略图（节点缩略 + 视口框）；左下语义图例显示 `string / boolean / number / array / control / 分支条件`。
3. 导线：绿色（string）、青色粗线（array）、橙色虚线（control）等按语义着色；正交圆角折线绕节点、经过列间通道；分支出口标签贴在直线段（`ready: contract_doc !== ""` 等）；分支备选从六边形下边出线（橙色虚线向下）、进入汇合的 `top` 侧（final_join 顶部端口）。
4. 平移/点选：拖空白平移到 R4；点「隔离实现功能」→ 节点选中、无关节点/导线淡化；Inspector 显示：形状「切角芯片」、列/坐标 `R4·1346,14`、意图/验收、四向端口（`request`左、`requirements`上、`contract_doc`左、`gate`左；`change_summary`右、`patch_ref`右）等。
5. 拖动 `implement` 下移约 70px → 导线跟随重路由，顶部出现「布局已保存（仅坐标，不改 IR）」，坐标更新为 `R4·1346,14`，磁盘 canvas-layouts.json 保存 11 个节点坐标；点「整理」→ 顶部「已整理：恢复单轴自动分层」、画布回到 R0 起 100% 单行，布局文件 `layouts:{}`。
6. 未做/未测：网格吸附、polyomino 涂格、P5b 运行态；未做 Playwright 像素回归。

### 测试

- `test/p5.canvas.test.js`：8 项全部通过（新增几何纯函数测试；v2 模型断言见 README §18.6）。`test/p4.ui.test.js` 版本断言改 0.11.0；`test/dsh-plugin.test.js` 版本断言改 0.11.0。
- 全套 **298 项：297 通过、1 既有沙箱跳过、0 失败**。

### 与 v2 设计的差异 / 后续

- 设计稿 §4 的「矢量形状」已做（胶囊/切角芯片/六边形/圆/八边形/环形）；用户后来提的「网格积木 polyomino（mask 填格 + 轮廓并集）+ 网格吸附」**未做**，留待下一版单独提交；当前列参考线只作视觉引导不吸附，拖拽是自由坐标。
- 设计稿中提到的「网格点阵 snap-to-grid、Alt 自由拖」未做；网格背景点阵仅装饰。
- 设计稿 §5 的性能项部分实现（每节点单条轮廓 path、内联路由复用；未做显式视口裁剪/空间桶；当前三模板 11–19 节点、25–39 边实测流畅）。更大图表的视口裁剪与 LOD 留待后续。
- P5b 运行态（真实 run 状态、日志、human_gate 横幅）与 P5c 编辑仍属后续；Worker 复用/执行层是 runtime 的另一条线（P6 设计），与本轮画布无关。
- 本次 commits：见 git log（feat P5a v2）。推送后远端 main 同步。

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
