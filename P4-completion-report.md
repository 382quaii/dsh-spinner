# dsh-spinner · P4 Completion Report（设置页 UI）

- **日期**：2026-12-18
- **版本**：`0.9.0`（P0 + P1 + P1.5 + P2 + P3a + P3b + P3c + P3d + P4 UI）
- **仓库**：`382quaii/dsh-spinner`；本地 `D:\86135\Documents\dsh\workspace\dsh-spinner`
- **依据**：用户「先做 ui 吧，参考 dsh-context 的对应会话的，就有设置 ui」+「是 ui 参考 dsh-context（其他人插件）」。参考 `dsh-context@0.94.0`（bowenliang123）的设置偏好卡片：分组卡片、分段控件、开关、即时保存、只写插件自己的存储；接入方式沿用本地已验证的 `settings.section` 槽 + 同源 `webServer` JSON 路由（`dsh-emotion-complexity` 同款）。
- **本轮范围**：DSH 设置页新增 dsh-spinner 分区（概览 / 工作台 / 偏好设置 / 方言 / 模板 / 组织模式）；Host 同源 API `/api/spinner/*`；UI 偏好持久化；配套测试与文档。**不做**：runtime 控制 UI、org 图表/画布、自定义方言编辑、i18n、自动化浏览器截图测试。

## 1. 交付物

| 交付物 | 位置 | 说明 |
|---|---|---|
| 偏好逻辑 | `src/dsh/preferences.js`（新） | `DEFAULT_PREFERENCES / PREFERENCE_KEYS`；`validatePreferencesPatch`（未知键/非法值拒，`SPINNER_E_PREF_INVALID`）；`normalizePreferences`；`preferencesFile`（`DSH_HOME` 或 `~/.dsh` 下 `storages/dsh-spinner/preferences.json`）；`readPreferences`（缺省/损坏回退）；`writePreferences`（先校验后原子 rename） |
| Host API | `src/dsh/ui.js`（新） | `SPINNER_API`（overview/preferences/preview）；`buildOverview`（插件元数据、8 方言、3 模板摘要、5 org 模式、自定义方言、能力地图）；`buildPreview`（validateIR / validateTemplate / 三投影 / compileAll 8 方言统计 / 选中方言 prompt）；`createSpinnerApi`、`createSpinnerRoutes`、`registerSpinnerRoutes` |
| Host 接线 | `src/dsh/plugin.js` | `apply` 里 `ctx.inject(['webServer'], wireUi)` 注册三条路由并挂 `scope.effect` 释放；失败仅告警；工具注册与释放不变；顺带修正 spinner_compile 描述里过时的「三方言」→ 八方言 |
| Client UI | `ui/client.js`（新） | `window.__ModuleLoader__.load({id:'dsh-spinner'})`；React.createElement（无 JSX/构建）；注册 `settings.section`（id `spinner-settings`，order 27，label `dsh-spinner`）；六个标签 + `sp-*` 主题变量 CSS；fetch `/api/spinner/*` |
| 清单 / 版本 | `package.json` | `version 0.9.0`；`exports["./client"]="./ui/client.js"`；`dsh.client.platform = "web"`；files 加 `ui/client.js`、`P4-completion-report.md`；`scripts.check` 覆盖新文件；`test/dsh-plugin.test.js` 版本断言 0.8.0→0.9.0 |
| 测试 | `test/p4.ui.test.js`（8 个用例） | 见 §3 |
| 文档 | `docs/P4-ui.md`、本报告、`README.md` §17 + 标题/状态/目录 | 设计、API、偏好、界面、实测、限制 |

**未改**：P0/P1/P1.5/P2/P3a/P3b/P3c/P3d 的核心库、runtime、模板、方言、org、契约哈希；DSH 已安装的其它插件；profile 的 `cordis.patch.yml`。

## 2. 功能清单（界面实测）

在运行中的 DSH Desktop（窗口 133582，GUI `http://127.0.0.1:10742`）实际打开验证：

| 项 | 结果 | 证据 |
|---|---|---|
| 设置分区出现 | ✅ | `Ctrl+,` 打开设置 → 左侧列表出现 **dsh-spinner**（与海马体记忆等并列）；点击后页面标题 `dsh-spinner v0.9.0` 与副标题渲染 |
| 概览 | ✅ | 插件状态卡显示 8 内置方言 / 3 启动模板 / 5 org 模式 / 3 DSH 工具；能力地图卡片（p0、p1、p1.5、p2…）；快捷按钮 |
| 工作台 | ✅ | 模板 / 方言下拉 + 投影形式分段控件 + strict 开关；选择 feature-slice / deepseek 后加载：功能切片交付，三枚绿色 pill「校验通过 / 模板门禁通过 / 编译通过」，节点统计 `11 节点 · 25 边 · 1 join`，短哈希，投影只读区渲染输入/输出 pill 与节点卡片 |
| 偏好设置 | ✅ | 分组卡片（默认工作台 / 编译与诊断 / 恢复默认 / 存储信息）；开关 showDiagnostics 点击后顶部绿色反馈「诊断显示已保存」，开关变开；磁盘文件确认为 `"showDiagnostics": true`；「存储信息 · 存在」随保存变为「是」 |
| 偏好重置 | ✅ | 点「恢复默认偏好」后开关恢复关闭；磁盘文件回到全默认值（`showDiagnostics:false` 等） |
| 持久化路径 | ✅ | 读写 `C:\Users\86135\.dsh\storages\dsh-spinner\preferences.json`，原子写入，无残留 tmp |
| Client HMR / 加载 | ✅ | 文件改动后已打开的设置页自动刷新到新版本逻辑（v0.9.0，新 meta 更新补丁生效）；`plugin_manager set_plugin include:spinner enabled:true` 返回 `applied` |
| Host 路由生效 | ✅ | 页面数据能成功加载（overview / preview / preferences 均经真实同源 HTTP 调用返回 200；直接匿名 `curl` 得到 401 是 DSH 正常鉴权，不影响页面） |

> 说明：直接 `fetch('http://127.0.0.1:10742/api/spinner/overview')` 返回 401 unauthorized（DSH 对非页面会话的鉴权），页面内同源 fetch 正常。未把 401 当路由失败；实际页面已经成功显示 overview 数据。

## 3. 测试

- `node --test --test-isolation=none test/p4.ui.test.js`：**8 / 8 通过**。
  1. 偏好：默认值；补丁校验（非法枚举/布尔/未知键/非对象 → `SPINNER_E_PREF_INVALID` + path）；宽松归一；读写、原子无 tmp、损坏回退、非法写入拒绝；`DSH_HOME` 路径与默认路径。
  2. overview：插件元数据；8 内置方言（描述/规则/输出契约）；3 模板摘要（validationOk/gateOk/哈希固定，feature-slice 哈希 `edbf853d…`）；5 org 模式；能力地图含 p4；自定义方言字段；overview 不写文件。
  3. 偏好 API：保存补丁写入磁盘并反映到 overview；部分补丁保留其它偏好；非法补丁不改磁盘；reset 恢复默认并落盘。
  4. preview：feature-slice/deepseek 字段断言（token 2503、8 dialectStats、三投影）；3 模板 × 8 方言 strict 全部成功；未知模板/方言/非字符串 → `SPINNER_E_INPUT`。
  5. 路由：GET overview / HEAD（空 body 但 content-length>0）/ 405 方法错误 / POST preferences（保存、非法补丁 400、缺 patch 400、坏 JSON 400、>256KiB 413→`SPINNER_E_BODY_TOO_LARGE`、reset）/ POST preview 成功与错误。
  6. 路由注册：fake webServer 注册 3 条 exact 路由 + dispose 释放 3；无 webServer 返回 registered:false；register 抛错回滚并报 reason。
  7. Client 清单：package.json `dsh.client.platform === 'web'`、`exports['./client']`、files 包含 `ui/client.js`；源码含 `settings.section` 注册、id/label/order、三个 API 路径；不含 `document.` / `innerHTML` / `dangerouslySetInnerHTML` / `localStorage` / `sessionStorage` / `eval(` / `new Function`；vm 沙箱执行 client.js 捕获 loader 配置与 `factory(require)`，调用 apply 验证注册的 slot 元数据；React 不可用静默降级。
  8. Host apply：`inject(['webServer'])` 注册三条路由；三个工具照常注册；清理函数释放三条路由。
- 全套：**290 项 / 289 通过 / 1 跳过（既有 P0 沙箱真实子进程用例）/ 0 失败**（P0 145 / P1 57 / P1.5 10 / P2 22 / P3a 20 / P3b 9 / P3c 11 / P3d 8 / P4 8）。
- 运行中的 DSH 实测：见 §2（通过 Cua 截屏确认；没有把截图作为二进制提交）。

## 4. 实现选择与已知限制

1. **接入位置**：用 `settings.section` 槽（与本地 dsh-emotion-complexity 相同），因此 DSH 设置侧栏有独立 **dsh-spinner** 分区；视觉与交互采用 dsh-context 式分组偏好卡片。没有使用 dsh-context 的 `plugins.bundle.config` / `configForms`（那需要 host 导出 schemastery `Config` → 外部依赖 + 绑定 row config；本项目坚持零依赖）。如果之后希望它出现在「插件管理 → 插件设置」里，可另加 configForms 适配。
2. **偏好归属**：存插件自己的 JSON（`~/.dsh/storages/dsh-spinner/preferences.json`），不进 profile `cordis.patch.yml`、不做 row config；只影响设置页的工作台与展示。**不改变 DSH 工具默认参数 / agent 行为**（避免工具调用因 UI 偏好而语义变化）。
3. **服务端渲染数据**：工作台预览只对包内三模板与八内置方言，不加载自定义方言进编译预览；不套用 org 模式。预览只读算，请求间无状态、不落盘；`now` 缺省为请求时刻（所以每次预览 `generatedAt` 与 prompt 内时间不同；promptDigest 可能随之变化）。
4. **统一错误结构**：API 失败 `{ok:false, errors:[{code,path,message}]}`；新增错误码仅在 UI 层（`SPINNER_E_*`），未登记进 `core-contracts/errors.js` 的 `FORGE_*` 表（它们是 HTTP/设置页的内部错误，不是 IR 契约诊断）。
5. **无外部依赖 / 无构建**：client.js 为手写 IIFE + `React.createElement`；不使用 JSX/JSX runtime；不引入 `@deepseek-ai/dsh-client-ui-primitives`；样式用 `--dsw-alias-*` 主题变量 + fallback。
6. **无 i18n**：界面中文；未接 DSH Client locale 服务（`dsh-emotion-complexity` 同样直接中文；如需 i18n 后续接 `dsh.client.inject: ['@deepseek-ai/dsh-client-locale']`）。
7. **未暴露 runtime 控制**（run/pause/resume/requestRework/intervene）到 UI；这类有副作用的操作留给宿主/agent 并受危险动作治理。
8. **测试未用真实浏览器自动化**：P4 单测用 vm 沙箱执行 client.js 验证模块注册；真实页面渲染/交互通过 Cua 截屏人工观察（设置页、工作台、偏好保存/重置）。未做 Playwright 视觉回归。
9. **未做**：org 图表、画布编辑器、自定义方言上传/编辑、工作台套用 org 的预览、工具参数/运行时偏好、token 偏差实测、其余 17 模板等（同前）。

## 5. 下一步

- 可在 UI 工作台加「套用 org 模式」预览（调用 applyOrgPattern 到所选模板并展示角色/阶段/裁判/返工配置）。
- 可把 runtime 只读状态（run 列表、状态、org 审计）作为只读仪表盘加入；控制操作需确认。
- 可接 i18n / 插件设置页（configForms）位置；或继续其余 17 模板、`bounds.retries` / `activeMs`、`contractTests` 真实重跑等。
