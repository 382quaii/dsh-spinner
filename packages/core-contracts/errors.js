// 错误码 / 警告码表（中文文案）。
// 主规范 §2.3 / §11.1 已登记的码 = 契约；标注 [补充] 的是 P0 实现为了让每条错误都有明确归属
// 而新增的结构类代码，不改变架构语义；标注 [预留] 的码本阶段不产生。

export const ERROR_CODES = Object.freeze({
  // ---- 主规范已登记的错误码 ----
  FORGE_E_SCHEMA_MISSING: { level: "error", summary: "节点/块没有声明输入或输出 schema" },
  FORGE_E_VAR_UNDECLARED: { level: "error", summary: "变量未声明，或跨越块边界时没有显式 inject / export" },
  FORGE_E_DEPTH_EXCEEDED: { level: "error", summary: "嵌套超过三层（atom → block → coarse）" },
  FORGE_E_UNGUARDED_CYCLE: { level: "error", summary: "环没有受控：缺少循环控制器、终止条件或 AI 循环的 maxIterations" },
  FORGE_W_JOIN_DEFAULTED: { level: "warning", summary: "join 节点未声明策略，默认按 all 处理" },
  FORGE_E_BARE_EDGE: { level: "error", summary: "边没有类型（kind）或没有数据形状（data.type）" },
  FORGE_E_ORPHAN: { level: "error", summary: "节点不可达，或非输出节点没有出边" },
  FORGE_E_NAME_COLLISION: { level: "error", summary: "机器名冲突 / 非法，或 label 与 name 混用" },
  FORGE_E_USERINPUT_MULTIPLE: { level: "error", summary: "一个模板里出现多个 UserInput 节点" },
  FORGE_E_BINDING_MISSING: { level: "error", summary: "非内置执行器没有声明输入端口绑定" },
  FORGE_E_DEADLOCK: { level: "error", summary: "静态死锁：节点永远无法被激活" },
  FORGE_E_BUDGET_MISSING: { level: "error", summary: "契约缺少预算（tokens / wallMs / cost），或循环缺少独立预算" },
  FORGE_E_SELF_CERT_FAILED: { level: "error", summary: "模板契约自证未通过（P1 模板治理启用）", reserved: true },

  // ---- [补充] P0 结构类错误码 ----
  FORGE_E_STRUCTURE: { level: "error", summary: "IR 结构不合法：缺少必填字段、类型不符、取值不在枚举内" },
  FORGE_E_DANGLING_EDGE: { level: "error", summary: "边或循环声明引用了不存在的节点" },
  FORGE_E_JOIN_STRATEGY_INVALID: { level: "error", summary: "join 策略语法无效（只接受 all / any / quorum(n) / nth / nth(n)）" },
  FORGE_E_RECURSIVE_REF: { level: "error", summary: "definitions 之间循环引用（块不能直接或间接包含自己）" },
  FORGE_E_LAYER_MISMATCH: { level: "error", summary: "block / coarse 节点引用的定义层不相符" },

  // ---- [补充] P0 警告码 ----
  FORGE_W_LABEL_DEFAULTED: { level: "warning", summary: "节点缺少 label，编译期将默认生成" },
  FORGE_W_TEMPLATE_WEAKNESSES_MISSING: { level: "warning", summary: "--strict：模板契约没有声明 weaknesses" },
  FORGE_W_TEMPLATE_CONTRACT_TESTS_MISSING: { level: "warning", summary: "--strict：模板契约的 contractTests 少于 3 条" },
  FORGE_W_TEMPLATE_FORBID_MISSING: { level: "warning", summary: "--strict：模板契约没有声明 forbid" }
});

export const ERROR_CODE_LIST = Object.freeze(Object.keys(ERROR_CODES));

/** 取一个码的级别；未知码直接抛错，避免静默产生表外代码。 */
export function levelOf(code) {
  const entry = ERROR_CODES[code];
  if (!entry) throw new Error(`未登记的错误码: ${code}`);
  return entry.level;
}

/**
 * 生成一条结构化诊断：每条都必须带 code + message + path（位置）。
 * 可选带上 nodeId / edgeId / hint，便于调用方定位与展示。
 */
export function makeDiagnostic(code, path, message, extra = {}) {
  const level = levelOf(code);
  const diag = { code, level, path: typeof path === "string" ? path : "", message: message ?? ERROR_CODES[code].summary };
  if (extra.nodeId !== undefined) diag.nodeId = extra.nodeId;
  if (extra.edgeId !== undefined) diag.edgeId = extra.edgeId;
  if (extra.loopId !== undefined) diag.loopId = extra.loopId;
  if (extra.hint !== undefined) diag.hint = extra.hint;
  return diag;
}

export const makeError = (code, path, message, extra) => makeDiagnostic(code, path, message, extra);
export const makeWarning = (code, path, message, extra) => makeDiagnostic(code, path, message, extra);
