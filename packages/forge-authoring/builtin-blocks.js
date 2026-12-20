// 内置组合块（block 层，三层抽象的中层）：可被 coarse 模板的 block 节点通过 ref 引用。
// 用法：const ir = withBuiltinBlocks(userIr)（合并 definitions；用户同名定义优先），再 validateIR/compile/runtime.start。
// 边界约定：块节点 inject/export 的名字与定义内未连接原子的输入/输出端口同名（flatten 按同名映射）。

const s = (desc, extra = {}) => ({ type: "string", ...(desc ? { description: desc } : {}), ...extra });

export const BUILTIN_BLOCK_DEFINITIONS = Object.freeze({
  "block.review": {
    layer: "block",
    description: "通用评审块：逐项检查交付物，再汇总为结论；输入 subject，输出 report / verdict。",
    nodes: [
      {
        id: "inspect",
        label: "逐项检查",
        kind: "atom",
        impl: "subagent",
        intent: {
          goal: "对照评审标准检查给定交付物，列出具体发现与严重程度。",
          context: "发现会交给汇总步骤形成评审报告；只陈述能从交付物中核实的问题。",
          constraints: ["每条发现写清位置、原因与影响", "严重程度用 high / medium / low 标注"],
          acceptance: ["发现按严重程度排序", "每条发现都能对应到交付物中的具体位置"]
        },
        schema: {
          input: { type: "object", properties: { subject: s("待评审的交付物/描述") }, required: ["subject"] },
          output: { type: "object", properties: { findings: s("发现列表文本"), severity: s("最高严重程度") }, required: ["findings", "severity"] }
        }
      },
      {
        id: "summarize",
        label: "汇总评审结论",
        kind: "atom",
        impl: "subagent",
        intent: {
          goal: "把逐项检查发现汇总成可执行的评审报告，并给出通过或需修改的结论。",
          context: "报告会交给下游决定是否进入下一阶段。",
          constraints: ["报告先给结论再列关键问题", "每条建议都说明修改后的预期效果"],
          acceptance: ["report 能让未参与评审的人看懂问题与建议", "verdict 明确为 pass 或 changes_requested"]
        },
        schema: {
          input: { type: "object", properties: { findings: s(), severity: s() }, required: ["findings", "severity"] },
          output: { type: "object", properties: { report: s("评审报告"), verdict: s("pass 或 changes_requested") }, required: ["report", "verdict"] }
        }
      }
    ],
    edges: [
      { id: "e-inspect-summarize-findings", from: { node: "inspect", port: "findings" }, to: { node: "summarize", port: "findings" }, kind: "data", data: { type: "string" } },
      { id: "e-inspect-summarize-severity", from: { node: "inspect", port: "severity" }, to: { node: "summarize", port: "severity" }, kind: "data", data: { type: "string" } }
    ]
  },
  "block.test-fix": {
    layer: "block",
    description: "测试修复块：分析失败→worktree 修复并补回归测试→验证；输入 failure，输出 patch / test_report。",
    nodes: [
      {
        id: "analyze",
        label: "分析失败原因",
        kind: "atom",
        impl: "subagent",
        intent: {
          goal: "根据失败现象定位根因，并设计一个可复现该缺陷的回归测试方案。",
          context: "根因与测试方案会交给修复步骤；结论必须基于给定失败信息。",
          constraints: ["根因写到具体模块或函数级别", "回归测试方案写清输入、操作与预期结果"],
          acceptance: ["根因与失败现象一致", "测试方案能够先复现失败再验证修复"]
        },
        schema: {
          input: { type: "object", properties: { failure: s("失败现象/日志") }, required: ["failure"] },
          output: { type: "object", properties: { root_cause: s(), test_plan: s() }, required: ["root_cause", "test_plan"] }
        }
      },
      {
        id: "fix",
        label: "修复并补回归测试",
        kind: "atom",
        impl: "subagent",
        isolation: "worktree",
        intent: {
          goal: "在隔离工作区按根因实施最小修复，并新增回归测试覆盖该缺陷。",
          context: "修复结果会交给验证步骤；保持改动范围集中。",
          constraints: ["修改限定在根因涉及的代码路径", "回归测试命名体现缺陷行为"],
          acceptance: ["patch 包含代码修改与回归测试", "改动范围与根因直接相关"]
        },
        schema: {
          input: { type: "object", properties: { root_cause: s(), test_plan: s() }, required: ["root_cause", "test_plan"] },
          output: { type: "object", properties: { patch: s(), regression_test: s() }, required: ["patch", "regression_test"] }
        }
      },
      {
        id: "verify",
        label: "验证修复",
        kind: "atom",
        impl: "subagent",
        intent: {
          goal: "运行回归测试与相关测试，核对修复是否消除失败且未引入回归。",
          context: "验证结论会交给下游决定是否采纳修复。",
          constraints: ["报告列出运行的测试与结果", "写明通过或未通过的依据"],
          acceptance: ["test_report 包含命令与结果摘要", "通过结论有实际运行结果支撑"]
        },
        schema: {
          input: { type: "object", properties: { patch: s(), regression_test: s() }, required: ["patch", "regression_test"] },
          output: { type: "object", properties: { test_report: s(), verified: s() }, required: ["test_report", "verified"] }
        }
      }
    ],
    edges: [
      { id: "e-analyze-fix-root", from: { node: "analyze", port: "root_cause" }, to: { node: "fix", port: "root_cause" }, kind: "data", data: { type: "string" } },
      { id: "e-analyze-fix-plan", from: { node: "analyze", port: "test_plan" }, to: { node: "fix", port: "test_plan" }, kind: "data", data: { type: "string" } },
      { id: "e-fix-verify-patch", from: { node: "fix", port: "patch" }, to: { node: "verify", port: "patch" }, kind: "data", data: { type: "string" } },
      { id: "e-fix-verify-test", from: { node: "fix", port: "regression_test" }, to: { node: "verify", port: "regression_test" }, kind: "data", data: { type: "string" } }
    ]
  }
});

export function builtinBlockIds() {
  return Object.keys(BUILTIN_BLOCK_DEFINITIONS);
}

/** 返回合并了内置块 definitions 的新 IR（深拷贝）；用户自定义同名定义优先。 */
export function withBuiltinBlocks(ir) {
  if (ir === null || typeof ir !== "object" || Array.isArray(ir)) throw new TypeError("withBuiltinBlocks: ir 必须是对象");
  const copy = structuredClone(ir);
  const merged = structuredClone(BUILTIN_BLOCK_DEFINITIONS);
  if (copy.definitions && typeof copy.definitions === "object" && !Array.isArray(copy.definitions)) Object.assign(merged, copy.definitions);
  copy.definitions = merged;
  return copy;
}
