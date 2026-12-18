// dsh-spinner 包根入口：库 API（P0 校验 + P1 authoring）+ DSH Host 插件（P1.5 薄封装）。
//
// - DSH 按包名解析插件时加载本文件；插件需要 named export：name / inject / apply。
// - 库使用者仍可从 "dsh-spinner" 取到 validateIR / contractHash / compile / …；
//   原先的默认导出（validateIR）不再从根出口提供，请改从 "dsh-spinner/validate" 默认导入。
export * from "./packages/core-contracts/validate.js";
export * from "./packages/forge-authoring/index.js";
export {
  name,
  inject,
  apply,
  createToolDefinitions,
  loadSource,
  PLUGIN_VERSION,
  TOOL_NAMES,
  STARTER_TEMPLATES,
  PROJECT_FORMATS
} from "./src/dsh/plugin.js";
