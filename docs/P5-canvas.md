# P5a · 只读可视化画布（会话顶部「画布」标签）

- 日期：2026-12-18
- 版本：`0.10.0`
- 依据：用户「先做只读，方便检查其他工作」；调研见 `D:\86135\Documents\dsh\workspace\dsh-spinner-P5-canvas-research.md`；参考 `dsh-synapse`（画布交互/布局持久化）、`dsh-workflow-canvas`（角色/连线语义）、`dsh-workflow-lite`（只读展示模式）、`Blueprint 2.0`（驾驶舱式检查）。
- 范围：新增顶部 `conversation.view` 标签「画布」（id `spinner-canvas`，order 25，位于「上下文」与「编队」之间）；纯函数画布模型 `packages/forge-canvas`；Host API `/api/spinner/canvas`、`/api/spinner/canvas-layout`；Client SVG 只读交互画布（拖节点/平移/缩放/适应/100%/重排/选择检查）。
- 不做：编辑 IR、连线改写、runtime 控制或运行态叠加、自定义方言预览、org 自动套用预览（仅显示 IR 里已有的 org）、undo/redo、小地图、多选、键盘快捷键、i18n。

## 1. 入口与定位

- 顶部标签由 `ui/client.js` 的 `apply(ctx)` 注册：`ctx.slots.inject('conversation.view', () => ctx.slots.register({ name:'conversation.view', id:'spinner-canvas', order:25, label:()=> '画布' }, SpinnerCanvas))`。与已安装的第三方插件 dsh-context 的「上下文」「编队」并列；不改 dsh-context、不写它的数据。
- **只读**：不调用 runtime 的 start/pause/resume/intervene，不调用任何会改 IR/文件的工具；不调用模型、不联网（除同源 `/api/spinner/*`）。
- 唯一的写：把当前模板的**节点坐标**存到插件自己的 `<DSH_HOME|~/.dsh>/storages/dsh-spinner/canvas-layouts.json`（仅视图状态，不参与契约哈希，不改 IR / 模板 / manifest）。「重排」清除该模板的保存坐标并回到自动分层。

## 2. 画布模型（`packages/forge-canvas/model.js`）

`buildCanvasModel(ir, {layout?, templateId?})` 纯函数、确定性、不修改输入；导出 `buildCanvasModel / computeLayers / nodeCategory / nodeBadges / portListFromSchema / 常量`（包导出 `dsh-spinner/canvas`）。

- **校验与哈希**：内部 `validateIR(ir)`，`contractHash(ir)`、`irDigest(ir)`；错误/警告保留 `code/path/message` 并映射 `nodeId`（解析 `nodes[<idx>]` 或 `nodes.<id>` 路径），每个节点带 `errorCount / warningCount`。
- **分层**：忽略 `back-edge` 做 Kahn 最长路径分层（有界松弛兜底残余环），层内按前驱重心排序（3 轮），保证确定性。
- **换行布局**：`MAX_COLUMNS=5` 层一带、带内左→右、带与带自上而下；`NODE_WIDTH=200, NODE_HEIGHT=84, COLUMN_GAP=72, ROW_GAP=30, BAND_GAP=72, LAYOUT_PADDING=40`。feature-slice（11 层）成 3 带（5/5/1），1368×476 世界坐标，适应后约 67% 缩放。保存的坐标覆盖自动坐标。
- **节点**：`{id,label,subtitle,kind,impl,category,x,y,width,height,layer,inputs,outputs,inputPorts,outputPorts,badges,role,roleName,isJudge,isOutput,intent,bounds,isolation,join,cases,elsePort,onError,hasOutputMapping,errorCount,warningCount,raw}`；`category`：`input / output / branch / join / human / loop / atom`。端口从 `schema.input/output.properties` 推导 `{name,type,required}`（required 来自 schema.required）。
- **边**：`{id,from,to,kind,variant,label,condition,fromPortIndex,toPortIndex,fromPortCount,toPortCount,raw}`；`variant`：`loop`（kind back-edge）→ 标签 `↺ <loop.id>`；`branch`（kind control 或源节点为 branch）→ 标签 `<port>: <condition>`（condition 来自源节点 cases 对应 port；无 case 时 else 用 `else`）；`join`（指向 join 节点）→ 标签为 `join.strategy`；其余 `data`。
- **loops / org / stats / bounds / template**：返回循环（controller、termination、maxIterations、budget、checkpoint）、org 摘要（pattern、roles、phases、judge、approvalPoints、rework；没有则 `null`）、统计、含 padding 的包围盒、模板 manifest 信息、`savedLayoutUsed`、`nodeOrder`。
- 错误举例：`fixtures/schema-missing.json` 的 `FORGE_E_SCHEMA_MISSING` 路径 `nodes[1].schema.input` 映射到对应节点并计入 `errorCount`，总锚点数 = 带 `nodeId` 的错误数。

## 3. Host API（`src/dsh/ui.js` 扩展）

| 路由 | 方法 | 请求 | 响应 |
|---|---|---|---|
| `/api/spinner/canvas` | POST | `{template}`（三个内置模板之一） | `{ok:true, canvas:<buildCanvasModel 结果>, layoutMeta:{template,file,exists,error,hasSavedLayout}}`；未知模板 400 `SPINNER_E_INPUT` |
| `/api/spinner/canvas-layout` | POST | `{template, positions:{nodeId:{x,y}}}` 或 `{template, clear:true}` | `{ok:true, template, cleared, layouts, positions}`；非法 positions → 400 `SPINNER_E_INPUT`；IO 失败 `SPINNER_E_LAYOUT_IO` |

- `buildCanvas({template, templatesDir?, layouts?})` 也作为导出函数（供测试/其他调用方）。
- `createSpinnerApi({preferencesFile?, layoutsFile?, env?})` 新增 `canvas(params)`、`updateCanvasLayout(body)`、`layoutsFile`。默认 `layoutsFile = <DSH_HOME|~/.dsh>/storages/dsh-spinner/canvas-layouts.json`。
- `SPINNER_API` 新增 `canvas` / `canvasLayout`；`createSpinnerRoutes` 现在 5 条 exact 路由；`SPINNER_CAPABILITIES` 新增 p5 条目。
- 坐标清洗 `sanitizeLayoutPositions`：只留有限数字，限制 ±1e6，保留 2 位小数，最多 500 个节点；模板 id 只允许 `[A-Za-z0-9._-]{1,100}`；文件 `{version:1, layouts:{templateId:{nodeId:{x,y}}}}` 原子写（tmp+rename），损坏回退空布局并返回 error。

## 4. Client 交互（`ui/client.js` · `SpinnerCanvas`）

- 顶部条：标题「dsh-spinner 编排画布」+「只读」pill、模板下拉（feature-slice / repair-review-merge / research-brief）、校验通过/失败 pill、节点·边统计、contractHash 短哈希、保存提示、刷新按钮。
- SVG 无限画布（React 渲染，无 iframe、无额外依赖、无 HTML 注入）：
  - 滚轮以鼠标位置缩放（0.25×–2.5×，`addEventListener('wheel', passive:false)`）；拖动空白平移；点空白清空选择。
  - 节点拖动：Pointer 捕获；>3px 才判定为拖动；松手保存全部当前坐标到 `/api/spinner/canvas-layout`；单击/点按选节点。
  - 节点卡：类别色带（步骤/输入/输出/分支/汇合/人工/循环）、标题、id、徽标（intent / role / ★ judge / join 策略 / human_gate / onError / loop id / output）、校验错误红边 + 「⚠ N 个校验问题」。端口小圆点在左右边框按 port 序号排布，边锚点与圆点一致。
  - 边：数据边灰实线；分支橙色虚线带条件标签（标签在节点上层绘制）；join 紫色；loop 橙色虚线带 `↺ loop.id`；箭头 marker；选中边蓝色加粗；透明宽命中区便于点击。
  - 缩放工具条（画布右上）：`−`、当前百分比、`+`、`适应`（适合所有节点）、`100%`、`重排`（清除布局回到自动分层）。
  - 左下角图例。
- 右侧 Inspector（可滚动）：
  - 未选中：模板名/描述/标签、4 个统计格（节点数、边数、层数、分支/汇合/人工）、操作提示、校验诊断（错误/警告列表，带 nodeId 的可点击定位节点）、org 摘要或提示、循环列表、contractHash / irDigest / manifest 信息。
  - 选中节点：标签+类别、id / 角色 / judge / output / outputMapping pill、意图（intent.goal）、验收（intent.acceptance）、kind·impl / 层·坐标 / 角色·裁判 / join / onError / bounds / isolation、输入输出端口表、分支 cases（`port ← condition`，else 标注）、本节点校验问题、`原始 JSON（只读）` 折叠。
  - 选中边：id、variant、from→to、kind、condition、label、variant 说明、原始 JSON。
- 错误/空态：加载中提示；失败显示 `加载画布失败：…` + 重试；未知模板由 API 返回 400。
- 样式使用 `--dsw-alias-*` 变量（fallback 值）；数据可视化类别/边颜色为固定调色板；`ui/client.js` 仍不包含 `document.` / `innerHTML` / `dangerouslySetInnerHTML` / `localStorage` / `sessionStorage` / `eval(` / `new Function`。

## 5. 真实 DSH 实测（Cua 截屏）

在运行中的 DSH Desktop（会话顶部栏）打开：

1. HMR 后顶部出现 **画布** 标签（位于 上下文 / 编队 之间）。客户端先更新而 Host 仍是旧代码时，点画布请求 `/api/spinner/canvas` 得到 404「加载画布失败：响应不是合法 JSON（HTTP 404）」；用 `plugin_manager set_plugin include:spinner enabled:false → true` 重新装载 Host 插件后，画布正常加载。（下次 DSH 正常启动会自然加载新 Host 代码。）
2. 画布显示：`dsh-spinner 编排画布 只读`、模板下拉「功能切片交付 (feature-slice)」、绿色「校验通过」、`11 节点 · 25 边`、`sha256:edbf853d46…544d73`；3 带自动布局（5/5/1）共 11 个节点；右上缩放工具条显示 67%；右侧 Inspector 显示模板描述、统计（11 / 25 / 11 / 2·1·0）、校验无错、org 未声明提示、contractHash / irDigest；左下类别图例。
3. 点击节点「需求澄清」：节点高亮；Inspector 切换为该节点的意图（把功能请求澄清为可验收的需求陈述…）、验收两条、kind atom·subagent、L1·272,0、输入 `request:string`、输出 `requirements:string / open_questions:array`、原始 JSON 折叠。
4. 拖动「需求澄清」到新位置：节点移动、边跟随重绘；顶部提示「布局已保存（仅坐标，不改 IR）」；Inspector 坐标更新为 L1·323,90；磁盘 `~/.dsh/storages/dsh-spinner/canvas-layouts.json` 写入 11 个节点坐标（clarify 323.34, 89.55）。
5. 点击「重排」：提示「已重排：恢复自动分层」，节点回到自动坐标；磁盘 layouts 变为 `{}`。

限制：Cua 截图中左侧有一个其它窗口的小缩略图遮挡，属于用户桌面上的其它窗口，不是画布自身内容。

## 6. 已知限制 / 后续

- 只预览包内三个内置模板，不读取/编辑用户 IR 文件、不支持自定义模板或自定义方言。
- 只读：不提供增删节点/改连线/改参数；不显示 runtime 运行态（运行中/失败/等待 human_gate/干预审计）；不套用 org 模式，仅显示 IR 自带的 `org`。
- 布局按模板 id 全局保存（所有工作区/会话共享同一套坐标）；无撤销重做、无小地图、无多选、无键盘快捷键、无适配移动端；保存的坐标只在松手时写一次。
- `INITIAL fit` 依赖容器尺寸；窗口尺寸变化后需手动点「适应」。
- `docs/P4-ui.md` 所述「三条路由」已由 P5a 扩为五条；设置页本身行为不变。
- 后续：P5b 运行态驾驶舱（真实 run 状态/日志/human_gate 横幅，有副作用的控制需确认）、P5c 编辑画布（拖出新节点/连线实时校验/撤销/导出 IR）、org 叠加预览、自定义方言/自定义 IR。
