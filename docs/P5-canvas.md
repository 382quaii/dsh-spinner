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

---

## v2 更新（2026-12-19，v0.11.0）——按用户反馈重做（不含网格 polyomino 与吸附）

> 本节覆盖上文 v0.10.0 的布局/形状/导线描述。设计与取舍详见工作区 `dsh-spinner-P5-canvas-v2-design.md` 与 `README.md §18`。本次按用户要求**先不做**「网格 polyomino 形状 + 网格吸附」，其余 v2 内容已交付。

- **不再折行/蛇形**：删除 5 列换行带；改为单轴左→右 rank 列（`COLUMN_WIDTH=224 / COLUMN_GAP=112 / ROW_GAP=36 / LAYOUT_PADDING=56`）。feature-slice = 11 列单行（≈3696×270），repair = 14 列，research = 17 列；长图横向平移/缩略图。
- **新增 `packages/forge-canvas/geometry.js`**（导出见 README §18.3）：六种矢量形状 path（pill / chip / hex / circle / octagon / ring）、轮廓边四向引脚锚点 `pinAnchor`、语义导线颜色表、正交避障路由 `routeAllEdges`（稀疏栅格 Dijkstra，stub 28px，障碍外扩 10px，转弯代价 26，底部/顶部 loop lane）、`roundedOrthoPath`。
- **四向引脚**：`node.pins[]` 带 side/offset/x/y/nx/ny/colorKey/color；分支首个有出边出口→右，其余→下/上交替；来源 bottom→目标 top、来源 top→目标 bottom；普通按平均方向；loop 未被占用的端口→bottom。feature-slice 实际用到 top/bottom/left/right 四侧（route_contract.missing bottom → final_join.contract_missing top 等）。
- **模型 v2**：`schemaVersion=2 / layoutVersion=2`；节点带 `shape/shapeLabel/shapePath/text`；边带 `colorKey/color/strokeWidth/dash/route/routeLength/labelPoint/from.side/to.side`；新增 `columns[] / wireColors / wireLabels / wireStroke / layout`；`stats.loops` 保留。
- **Client**：内联一份与 geometry 同算法的路由（拖动时本地实时重算全部边，不请求 Host）；节点按 `shapePath` 渲染轮廓 + 四向引脚 + 居中文字 + 错误「!」角标；导线按 `colorKey` 着色/线宽/虚线 + 箭头 marker；列参考线（视觉引导、**不吸附**）；左下语义图例（只列本图用到的线色，可点击筛选）；右上缩略图（点击跳转视口）；悬停/选中淡化无关项；按钮「整理」；初始 100% 贴左起点；Inspector 端口带颜色点与所在侧、边带 wire 详情与长度。
- **本版未做**：网格积木（polyomino / 填格 mask）形状与「涂格子」编辑、网格吸附（snap 16px）；其它如 P5b 运行态、P5c 编辑连线、undo/redo、键盘快捷键、i18n 同前。
- **测试**：`test/p5.canvas.test.js` 扩为 8 项（新增几何纯函数测试；v2 模型断言单轴 11 列、六形状映射、四向使用、颜色/线宽/虚线、全边正交路由、loop 回边）。全套 298 项：297 通过 + 1 既有沙箱跳过。真实 DSH Desktop 实测见 `P5-completion-report.md` v2 追加。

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
