# P7 · 三层抽象可执行（v0.20.0）

把 atom → block → coarse 从「只有静态门禁」推进到「可展开、可编译、可执行」：

- **展开器** `packages/forge-authoring/flatten.js`：`flattenIR(ir)` / `hasBlockNodes(ir)`。
  - 递归把 root 的 `block` / `coarse` 节点替换为其 `definitions[ref]` 的原子子图。
  - 端口按**同名匹配**：`block.inject[]` 的名字映射到定义内未被内部边消费的原子输入端口；`block.export[]` 同名映射到原子输出端口；同侧多个同名端口自动扇出（边 id 加 `__k` 后缀）。
  - 扁平节点 id：`outer__inner__leaf`；内部边 id 加同样前缀；不修改入参，扁平结果移除 `definitions`；定义内原子不再参与顶层完成判定（移除 `isOutput`）；子节点未声明 role/isJudge 时继承父块；错误统一 `FORGE_E_FLATTEN_FAILED`（inject/export 端口无同名内部端口、定义缺失/层级不符、循环引用）。
- **编译器接线**：`compile()` 校验通过后若含块节点先 `flattenIR`，对扁平原子节点做 intent 净化/渲染/否定式指令检查；**契约哈希仍基于原始根 IR 的 `contractCore`**（含块边界），8 个方言产物 contractHash 不变、prompt 包含块内所有原子的 intent。
- **runtime 接线**：`start()` 在 `validateIR` 后把含块 IR 展开为 `execIr`；`createInitialState / buildLoopInfo / nodeMap / planWiring` 全部使用扁平原子图；`run.ir` 是扁平图、`run.sourceIr` 保留原始 IR；原 IR 不被修改；org 继承父块角色。
- **内置组合块** `packages/forge-authoring/builtin-blocks.js`：`BUILTIN_BLOCK_DEFINITIONS`、`builtinBlockIds()`、`withBuiltinBlocks(ir)`（返回合并 definitions 的深拷贝；用户同名定义优先）。
  - `block.review`（通用评审块）：2 个原子（逐项检查 → 汇总评审结论）；inject `subject`，export `report` / `verdict`。
  - `block.test-fix`（测试修复块）：3 个原子（分析失败 → worktree 修复并补回归测试 → 验证）；inject `failure`，export `patch` / `test_report`。
- **导出**：`forge-authoring/index.js` 新增 `flattenIR / hasBlockNodes / BUILTIN_BLOCK_DEFINITIONS / builtinBlockIds / withBuiltinBlocks`。

测试 `test/p7.blocks.test.js`（5 项）：内置块定义完整、不污染入参；flatten 边界映射/内部边/不修改原 IR；错误路径；含块粗模板八方言编译成功且契约哈希=原始根 IR；runtime 展开执行 `block.test-fix` 完成并调用 3 个原子适配器。全套 354 项：353 通过 + 1 既有沙箱跳过。

边界：展开按同名端口（无显式映射表）；`definitions` 不携带 loops/joins/org；嵌套深度上限仍由 validateIR 把守（≤3）；`withBuiltinBlocks` 需在 validate/compile/start 前调用（内置块不会自动注入到任意 IR）。
