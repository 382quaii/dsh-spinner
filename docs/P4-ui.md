# P4 · 设置页 UI（参考 dsh-context 的偏好卡片布局）

- 日期：2026-12-18
- 版本：`0.9.0`
- 参考：`dsh-context`（bowenliang123，已安装 `0.94.0`）的设置 UI 思路——偏好卡片分组、分段控件、开关、即时保存、只写插件自己的存储；以及本地插件 `dsh-emotion-complexity` 的 `settings.section` 接入方式（同源 `/api/*` JSON 路由）。
- 范围：DSH Web 设置页新增 **dsh-spinner** 设置分区（`settings.section` 槽）；六个标签：概览 / 工作台 / 偏好设置 / 方言 / 模板 / 组织模式；Host 侧同源 API `/api/spinner/*`；UI 偏好持久化到 `<DSH_HOME|~/.dsh>/storages/dsh-spinner/preferences.json`。
- 不做：把 runtime 控制、危险动作确认、org 图表、画布编辑器、自定义方言编辑/上传放进 UI；不改 DSH 工具参数默认值；不改任何核心/运行时逻辑。

## 1. 清单与加载

`package.json`：

```json
{
  "exports": { "./client": "./ui/client.js" },
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" }, "client": { "platform": "web" } },
  "files": ["ui/client.js", "src/**/*.js", ...]
}
```

- `ui/client.js` 是浏览器侧模块：`window.__ModuleLoader__.load({ id:'dsh-spinner', factory(require){...} })`，`require('react')` 取浏览器模块表里的 React（不用 JSX / 构建工具 / 额外依赖）。`factory` 返回 `{inject:['slots'], apply(ctx)}`；`apply` 通过 `ctx.slots.inject('settings.section', () => ctx.slots.register({name:'settings.section', id:'spinner-settings', order:27, label:'dsh-spinner'}, SpinnerSettings))` 注册设置分区。React 不可用时静默降级为空插件。
- Host 侧 `src/dsh/plugin.js` 的 `apply(ctx, config)` 在原有工具注册之外，通过 `ctx.inject(['webServer'], wireUi)` 把三条路由挂到 DSH 既有 `webServer`（不另起服务器）；`wireUi` 失败只告警，不影响三个工具注册。
- 样式全部在组件内以 `<style>` 渲染、类名 `sp-*` 前缀；颜色只用 DSH 主题变量（`--dsw-alias-*`，带 fallback）；不访问其它插件的 DOM / 样式 / 全局存储。

## 2. Host API（`src/dsh/ui.js`）

| 路由 | 方法 | 请求 | 响应 |
|---|---|---|---|
| `/api/spinner/overview` | GET / HEAD | — | `{ok, plugin:{name,version,description,tools,builtinDialects,templates}, preferences, preferencesMeta:{file,exists,error,writable}, dialects:[{id,label,targetModelFamily,description,tone,reasoningPolicy,outputFormat,rules[],outputContract[]}], customDialects:{ok,dir,count,ids,errors}, templates:[summary...], orgPatterns:[{id,label,fit,structure,roles,phases,judge,rework}], capabilities:[{id,title,detail}]}` |
| `/api/spinner/preferences` | POST | `{patch:{...}}` 或 `{reset:true}` | `{ok:true, preferences}`；非法补丁 `400 {ok:false, errors:[{code:'SPINNER_E_PREF_INVALID', path, message}]}`；IO 失败 `SPINNER_E_PREF_IO` |
| `/api/spinner/preview` | POST | `{template, dialect?, strict?, now?}` | `{ok:true, template:{id,manifestId,name,description,layer,version,tags,formatVersion}, contractHash, irDigest, validation:{ok,errors,warnings}, gate:{ok,errors,warnings}, projections:{form,dag,mermaid}, compilation:{ok,strict,selectedDialect,contractHash,prompt,promptDigest,tokenEstimate,targetModel,generatedAt,dialectStats[8],errors,warnings}, generatedAt}` |

- 所有响应 `application/json; charset=utf-8` + `cache-control: no-store`；未知方法 405（`SPINNER_E_METHOD`）；坏 JSON 400（`SPINNER_E_BODY_JSON`）；请求体 > 256 KiB → 413（`SPINNER_E_BODY_TOO_LARGE`）；内部错误 500 `SPINNER_E_INTERNAL`。
- 全部同源、只读只算或只写偏好文件；不读用户项目文件、不联网、不调模型、不执行 IR（预览只对包内 `templates/*.json` 三个内置模板做 `validateIR` / `validateTemplate` / 三投影 / `compileAll`）。
- `templateSummaries(templatesDir)` 返回每个模板的 `name/description/layer/tags/nodeCount/edgeCount/loopCount/joinCount/contractHash/irDigest/validationOk/gateOk/...`。
- 模块导出：`SPINNER_API`、`SPINNER_TOOL_NAMES`、`SPINNER_CAPABILITIES`、`ORG_PATTERN_INFO`、`DEFAULT_TEMPLATES_DIR`、`loadTemplateIr`、`templateSummaries`、`buildOverview`、`buildPreview`、`createSpinnerApi`、`createSpinnerRoutes`、`registerSpinnerRoutes`。

## 3. 偏好（`src/dsh/preferences.js`）

默认值：

```json
{ "defaultTab": "overview", "defaultTemplate": "feature-slice", "defaultDialect": "deepseek", "defaultProjection": "form", "strictByDefault": false, "showDiagnostics": false }
```

| 键 | 类型 / 取值 | 作用 |
|---|---|---|
| `defaultTab` | `overview | workbench | preferences | dialects | templates | org` | 下次打开设置页时先显示的标签 |
| `defaultTemplate` | `feature-slice | repair-review-merge | research-brief` | 工作台初始选中的模板 |
| `defaultDialect` | 8 个内置方言 id | 工作台提示词预览使用的方言；方言页「设为默认」 |
| `defaultProjection` | `form | dag | mermaid` | 工作台初始显示的投影形式 |
| `strictByDefault` | boolean | 工作台编译预览默认 strict（把否定式指令超限等警告升级为错误） |
| `showDiagnostics` | boolean | 工作台是否额外显示完整哈希 / irDigest / promptDigest / manifest 版本等诊断详情 |

- 校验：`validatePreferencesPatch(patch)` 只接受已知键 + 合法值；未知键 / 非法枚举值 → `{ok:false, errors:[{code:'SPINNER_E_PREF_INVALID', path:'key', message}]}`；非对象同样拒绝。`normalizePreferences(raw)` 宽松归一（读取历史/损坏文件时坏字段回退默认）。
- 存储：`preferencesFile(env)` = `<DSH_HOME 或 ~/.dsh>/storages/dsh-spinner/preferences.json`（与 dsh-context 等插件的 `storages/<plugin>` 习惯一致）。`writePreferences` 先校验再写同目录临时文件后 `rename` 原子替换；`readPreferences` 文件不存在返回默认，文件损坏返回默认 + `error`（不抛异常），后续保存用默认+补丁重写修复。
- 偏好只影响设置页的工作台/展示默认值；不改变 DSH 工具 `spinner_compile` / `spinner_validate` 的参数默认值，也不影响契约哈希或任何 IR。

## 4. 六个标签页

1. **概览**：插件状态卡（版本 pill、描述、4 个统计：8 方言 / 3 模板 / 5 org 模式 / 3 DSH 工具；快捷按钮进入各标签）；能力地图（P0 → P4 的卡片）；DSH 工具说明；自定义方言摘要（数量 / 目录 / 错误）。
2. **工作台**（只读预览，参考 dsh-context 的仪表盘式信息呈现）：
   - 控件：模板下拉、方言下拉、投影形式分段控件（表单 / 文本 DAG / Mermaid）、strict 开关。
   - 请求 `/api/spinner/preview`，显示：模板名 + 描述 + 标签 + 节点/边/join 统计 + contractHash 短哈希；三态 pill（校验通过/失败、模板门禁通过/失败、编译通过/失败）；诊断列表（错误/警告带 code/path）；投影面板（表单：输入输出 pill + 节点卡片 + 「查看表单原始 JSON」折叠；文本 DAG / Mermaid：`<pre>` 等宽只读）；编译提示词面板（目标模型、token 估算、生成时间、promptDigest、复制提示词按钮、可滚动 prompt 原文、八方言 token 估算条形图）；`showDiagnostics` 打开时追加「诊断详情」卡（完整 contractHash / irDigest / promptDigest / manifest / formatVersion / 预览生成时间）。
   - 加载中 / 失败（重试按钮）/ 校验未通过不产出提示词 的状态都有明确提示。
3. **偏好设置**（dsh-context 式偏好卡片）：默认工作台（默认标签分段控件、默认模板、默认方言、默认投影）；编译与诊断（两个开关及说明）；恢复默认（「恢复默认偏好」按钮，二次确认由页面文案说明，不改模板/IR/DSH 配置）；存储信息（文件路径、是否存在、读取错误）。改动即时 `POST /api/spinner/preferences` 保存并显示「…已保存」反馈；失败显示错误且不改内存状态。
4. **方言**：8 个内置方言卡片（label / id / targetModelFamily / 描述 / 语气 / 规则与输出契约折叠 / 默认标记 / 设为默认按钮）；自定义方言卡（默认目录、已加载 id、加载错误）。
5. **模板**：3 个模板卡片（名称、id、描述、节点/边/join/循环数、layer、校验/门禁状态、tags、完整 contractHash、默认标记、置为默认模板 / 在工作台打开）。
6. **组织模式**：5 个 org 模式卡片（fit / structure / roles / phases / judge / rework 上限）+ 说明（node.role/isJudge 桥接、拒绝规则、返工升级、intervene 审计、council-v1 与平局标志）。

## 5. 安全 / 隐私 / 边界

- 不读 DSH 会话内容、不读用户工作区文件、不访问网络；预览数据仅来自包内模板与纯库。
- 只写一个文件（偏好 JSON，位于 DSH home 下）；不写 profile 的 `cordis.patch.yml`、不写其它插件数据。
- 不渲染任意 HTML（无 `dangerouslySetInnerHTML` / `innerHTML`）；不用 `eval` / `new Function`；prompt / DAG / JSON 仅作为文本节点渲染。
- 不修改任何 IR、模板、契约哈希、运行时状态；「只读预览」贯穿页面文案。
- React 不可用 / slots 不可用时静默降级，不影响 Host 工具。

## 6. 在 DSH 中查看

1. 本包以目录 junction 安装在 `~/.dsh/profiles/desktop/node_modules/dsh-spinner`，并已在 `dsh.profile.bundles` 中。
2. 在 DSH Desktop 中按 `Ctrl+,` 打开 **设置** → 左侧 **dsh-spinner**（与「海马体记忆」等分区并列）。
3. 首次打开「设置」页需重新打开一次设置弹窗，以读取刚保存的默认标签（如果在偏好设置里改了默认标签）。
4. 无需重启；文件变更经 DSH 的 profile recomposition / Client HMR 在已打开页面生效（本次实测：修改 `ui/client.js` 后页面自动刷新，新逻辑生效）。

## 7. 已知限制 / 后续

- 工作台只预览三个内置模板 + 8 个内置方言；自定义方言的预览、org 模式的套用预览（applyOrgPattern 到模板）尚未进入 UI。
- 偏好是页面级（标签/模板/方言/投影/strict/诊断）设置，不写入 DSH 的 row config；不改变工具参数默认值，也不改变 agent 行为。
- 没有 i18n（中文界面）；未用 `@deepseek-ai/dsh-client-ui-primitives` 组件（保持零依赖与零构建，纯 React + 主题变量 CSS）。
- 没有把 runtime（run / pause / resume / requestRework / intervene）控制暴露到 UI（危险动作需 governor 确认）。
- 没有截图/PDF 等静态交付物随仓库提交；验证通过真实 DSH Desktop 窗口（Cua 截图）与单元测试完成。
