// validateIR(ir) —— 静态校验编排 IR（纯函数：不修改入参、无 IO、无网络、无子进程）。
// 返回 { ok, errors[], warnings[] }；每条诊断带 code + message + path（可带 nodeId/edgeId/loopId/hint）。
//
// 覆盖主规范 §2.3 十条不变式中可静态判定的部分 + §2.4 静态死锁 + §3.6 循环预算 + §11.1 导入门。

import { readFileSync } from "node:fs";
import { makeError, makeWarning } from "./errors.js";
import { checkSchema, isPlainObject } from "./schema-lite.js";
import { validateOrg } from "./validate-org.js";

export { validateOrg, ORG_PATTERNS } from "./validate-org.js";

export const IR_SCHEMA = JSON.parse(readFileSync(new URL("./ir.schema.json", import.meta.url), "utf8"));

/** P0 只认这 12 种节点 kind；未知 kind 由 schema 拒绝。 */
export const NODE_KINDS = Object.freeze([
  "atom", "block", "coarse", "loop", "join", "branch", "human_gate",
  "outline", "set", "retrieval", "sql", "extract"
]);

/** 内置默认绑定集合：这些执行器/基础节点不需要在 bindings[] 里重复声明（模板总门禁的例外）。 */
export const BUILTIN_EXECUTORS = Object.freeze(new Set([
  "subagent", "tool", "human_gate", "http", // 四个内置适配器
  "user_input", "output",                    // 内置输入/输出原语
  "loop", "join", "branch", "set", "outline", "extract", "retrieval", "sql" // 基础节点 kind
]));

/** UI 统一语言白名单：这些通用术语可以保持英文（不翻译）。 */
export const TERMINOLOGY_WHITELIST = Object.freeze(new Set([
  "token", "prompt", "api", "url", "http", "json", "yaml", "sql", "id", "agent", "llm"
]));

const MACHINE_NAME_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const EDGE_KINDS = Object.freeze(["data", "control", "back-edge"]);
const MAX_DEPTH = 3;

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

function asArray(v) {
  return Array.isArray(v) ? v : [];
}

function entriesOf(arr, basePath) {
  const out = [];
  if (!Array.isArray(arr)) return out;
  arr.forEach((node, index) => {
    if (isPlainObject(node)) out.push({ item: node, index, path: `${basePath}[${index}]` });
  });
  return out;
}

function isBlockLike(node) {
  return node.kind === "block" || node.kind === "coarse";
}

/** 节点的 JSON Schema 端口表；schema 不合法时返回 null（由 SCHEMA_MISSING 负责报错）。 */
function portNames(node, direction) {
  const schema = node.schema;
  if (!isPlainObject(schema) || !isPlainObject(schema[direction])) return null;
  const props = schema[direction].properties;
  return isPlainObject(props) ? Object.keys(props) : [];
}

function isTerminationDeclared(t) {
  if (typeof t === "string") return t.trim().length > 0;
  if (isPlainObject(t)) return Object.keys(t).length > 0;
  return false;
}

function relatedPath(a, b) {
  if (a === b) return true;
  const under = (child, parent) => {
    if (parent === "") return true;
    return child.startsWith(parent + ".") || child.startsWith(parent + "[");
  };
  return under(a, b) || under(b, a);
}

function parseStrategy(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (s === "all") return { type: "all" };
  if (s === "any") return { type: "any" };
  if (s === "nth") return { type: "nth", n: 1 };
  let m = /^nth\((\d+)\)$/.exec(s);
  if (m) {
    const n = Number(m[1]);
    return n >= 1 ? { type: "nth", n } : null;
  }
  m = /^quorum\((\d+)\)$/.exec(s);
  if (m) {
    const n = Number(m[1]);
    return n >= 1 ? { type: "quorum", n } : null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 强连通分量（Kosaraju，迭代实现，避免深图递归爆栈）
// ---------------------------------------------------------------------------

function stronglyConnectedComponents(ids, adj) {
  const visited = new Set();
  const order = [];
  const idsArr = [...ids];
  for (const start of idsArr) {
    if (visited.has(start)) continue;
    const stack = [[start, 0]];
    visited.add(start);
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const [u, i] = frame;
      const nexts = [...(adj.get(u) ?? [])];
      if (i < nexts.length) {
        frame[1] = i + 1;
        const w = nexts[i];
        if (!visited.has(w)) {
          visited.add(w);
          stack.push([w, 0]);
        }
      } else {
        order.push(u);
        stack.pop();
      }
    }
  }
  const radj = new Map(idsArr.map((id) => [id, new Set()]));
  for (const [u, outs] of adj) {
    for (const w of outs) if (radj.has(w)) radj.get(w).add(u);
  }
  const assigned = new Set();
  const comps = [];
  for (let i = order.length - 1; i >= 0; i--) {
    const root = order[i];
    if (assigned.has(root)) continue;
    const comp = [];
    const stack = [root];
    assigned.add(root);
    while (stack.length) {
      const u = stack.pop();
      comp.push(u);
      for (const w of radj.get(u) ?? []) {
        if (!assigned.has(w)) {
          assigned.add(w);
          stack.push(w);
        }
      }
    }
    comps.push(comp);
  }
  return comps;
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------

/**
 * @param {unknown} ir 已解析的 IR 对象
 * @param {{ strict?: boolean }} [options] strict=true 时附带模板契约门禁警告（§11.1 中留给 P1 的三条）
 * @returns {{ ok: boolean, errors: object[], warnings: object[] }}
 */
export function validateIR(ir, options = {}) {
  const errors = [];
  const warnings = [];
  const E = (code, path, message, extra) => errors.push(makeError(code, path, message, extra));
  const W = (code, path, message, extra) => warnings.push(makeWarning(code, path, message, extra));

  // ---- 0. 结构（JSON Schema） ----
  const structural = checkSchema(IR_SCHEMA, ir, { path: "" });
  if (!isPlainObject(ir)) {
    for (const s of structural) {
      errors.push(makeError("FORGE_E_STRUCTURE", s.path, `结构不合法（${s.keyword}）：${s.message}`));
    }
    return { ok: errors.length === 0, errors, warnings };
  }

  const nodes = entriesOf(ir.nodes, "nodes");
  const edges = entriesOf(ir.edges, "edges");
  const loops = entriesOf(ir.loops, "loops");
  const joins = entriesOf(ir.joins, "joins");
  const bindings = asArray(ir.bindings).filter(isPlainObject);
  const definitions = isPlainObject(ir.definitions) ? ir.definitions : {};
  const meta = isPlainObject(ir.meta) ? ir.meta : {};
  const contract = isPlainObject(ir.contract) ? ir.contract : {};
  const graph = isPlainObject(ir.graph) ? ir.graph : {};
  const manifest = isPlainObject(ir.manifest) ? ir.manifest : {};

  const nodeById = new Map();
  for (const entry of nodes) {
    if (typeof entry.item.id === "string" && !nodeById.has(entry.item.id)) nodeById.set(entry.item.id, entry);
  }

  // ---- 1. 命名（机器名 ASCII + 唯一；label 不得当 name 用） ----
  {
    if (typeof manifest.id === "string" && !MACHINE_NAME_RE.test(manifest.id)) {
      E("FORGE_E_NAME_COLLISION", "manifest.id", `manifest.id "${manifest.id}" 必须是 ASCII 机器名（字母/数字/_ . -）`);
    }
    const seenNodeIds = new Set();
    for (const entry of nodes) {
      const n = entry.item;
      const id = n.id;
      if (typeof id === "string") {
        if (!MACHINE_NAME_RE.test(id)) {
          E("FORGE_E_NAME_COLLISION", `${entry.path}.id`, `节点 id "${id}" 必须是 ASCII 机器名（字母开头，仅含字母/数字/_ . -）`, { nodeId: id });
        }
        if (seenNodeIds.has(id)) {
          E("FORGE_E_NAME_COLLISION", `${entry.path}.id`, `节点 id "${id}" 重复：机器名必须在整个 IR 内唯一`, { nodeId: id });
        }
        seenNodeIds.add(id);
      }
      const label = n.label;
      if (typeof label !== "string" || label.trim() === "") {
        W("FORGE_W_LABEL_DEFAULTED", `${entry.path}.label`, `节点 "${id}" 缺少 label，编译期会按 kind 默认生成中文标签`, { nodeId: id });
      } else if (label === id) {
        E("FORGE_E_NAME_COLLISION", `${entry.path}.label`, `节点 "${id}" 的 label 与机器名 id 相同：label 是界面唯一显示文本，不得直接拿 name 充当`, { nodeId: id });
      } else if (MACHINE_NAME_RE.test(label.trim()) && !TERMINOLOGY_WHITELIST.has(label.trim().toLowerCase())) {
        E("FORGE_E_NAME_COLLISION", `${entry.path}.label`, `节点 "${id}" 的 label "${label}" 是机器名形态：界面里不得泄漏机器名（白名单术语除外）`, { nodeId: id });
      }
    }

    // 契约输入/输出变量名
    const seenVars = new Set();
    for (const [dir, base] of [["inputs", "contract.inputs"], ["outputs", "contract.outputs"]]) {
      asArray(contract[dir]).forEach((item, i) => {
        if (!isPlainObject(item) || typeof item.name !== "string") return;
        const key = item.name;
        if (!MACHINE_NAME_RE.test(key)) {
          E("FORGE_E_NAME_COLLISION", `${base}[${i}].name`, `契约变量名 "${key}" 必须是 ASCII 机器名`);
        }
        if (seenVars.has(key)) {
          E("FORGE_E_NAME_COLLISION", `${base}[${i}].name`, `契约变量名 "${key}" 重复：同一模板的输入/输出变量名必须唯一`);
        }
        seenVars.add(key);
        if (typeof item.label === "string") {
          if (item.label === key) {
            E("FORGE_E_NAME_COLLISION", `${base}[${i}].label`, `契约变量 "${key}" 的 label 与机器名相同，不得混用`);
          } else if (MACHINE_NAME_RE.test(item.label.trim()) && !TERMINOLOGY_WHITELIST.has(item.label.trim().toLowerCase())) {
            E("FORGE_E_NAME_COLLISION", `${base}[${i}].label`, `契约变量 "${key}" 的 label "${item.label}" 是机器名形态，界面里不得泄漏机器名`);
          }
        }
      });
    }

    // 边 / 循环 / join 的 id
    for (const [list, base, what] of [[edges, "edges", "边"], [loops, "loops", "循环"], [joins, "joins", "join"]]) {
      const seen = new Set();
      for (const entry of list) {
        const id = entry.item.id;
        if (typeof id !== "string") continue;
        if (!MACHINE_NAME_RE.test(id)) {
          E("FORGE_E_NAME_COLLISION", `${entry.path}.id`, `${what} id "${id}" 必须是 ASCII 机器名`);
        }
        if (seen.has(id)) {
          E("FORGE_E_NAME_COLLISION", `${entry.path}.id`, `${what} id "${id}" 重复`);
        }
        seen.add(id);
      }
    }

    // graph.state 变量名
    const seenState = new Set();
    asArray(graph.state).forEach((item, i) => {
      if (!isPlainObject(item) || typeof item.name !== "string") return;
      if (!MACHINE_NAME_RE.test(item.name)) {
        E("FORGE_E_NAME_COLLISION", `graph.state[${i}].name`, `状态变量名 "${item.name}" 必须是 ASCII 机器名`);
      }
      if (seenState.has(item.name)) {
        E("FORGE_E_NAME_COLLISION", `graph.state[${i}].name`, `状态变量名 "${item.name}" 重复`);
      }
      seenState.add(item.name);
    });
  }

  // ---- 2. schema 声明（节点 / 契约变量 / 定义里的节点） ----
  {
    for (const entry of nodes) {
      const n = entry.item;
      const okIn = isPlainObject(n.schema) && isPlainObject(n.schema.input);
      const okOut = isPlainObject(n.schema) && isPlainObject(n.schema.output);
      if (!okIn) {
        E("FORGE_E_SCHEMA_MISSING", `${entry.path}.schema.input`, `节点 "${n.id}" 没有声明输入 schema（schema.input）`, { nodeId: n.id });
      }
      if (!okOut) {
        E("FORGE_E_SCHEMA_MISSING", `${entry.path}.schema.output`, `节点 "${n.id}" 没有声明输出 schema（schema.output）`, { nodeId: n.id });
      }
    }
    for (const [dir, base] of [["inputs", "contract.inputs"], ["outputs", "contract.outputs"]]) {
      asArray(contract[dir]).forEach((item, i) => {
        if (!isPlainObject(item)) return;
        if (!isPlainObject(item.schema)) {
          E("FORGE_E_SCHEMA_MISSING", `${base}[${i}].schema`, `契约变量 "${item.name}" 没有声明 schema`);
        }
      });
    }
    for (const [defId, def] of Object.entries(definitions)) {
      if (!isPlainObject(def)) continue;
      for (const entry of entriesOf(def.nodes, `definitions.${defId}.nodes`)) {
        const n = entry.item;
        const okIn = isPlainObject(n.schema) && isPlainObject(n.schema.input);
        const okOut = isPlainObject(n.schema) && isPlainObject(n.schema.output);
        if (!okIn) E("FORGE_E_SCHEMA_MISSING", `${entry.path}.schema.input`, `定义内节点 "${n.id}" 没有声明输入 schema`, { nodeId: n.id });
        if (!okOut) E("FORGE_E_SCHEMA_MISSING", `${entry.path}.schema.output`, `定义内节点 "${n.id}" 没有声明输出 schema`, { nodeId: n.id });
      }
    }
  }

  // ---- 3. 预算（契约总预算 + 每个循环的独立预算） ----
  {
    const checkBudget = (b, basePath, needCost) => {
      if (!isPlainObject(b)) return ["缺失"];
      const problems = [];
      const fields = needCost ? ["tokens", "wallMs", "cost"] : ["tokens", "wallMs"];
      for (const f of fields) {
        if (!Object.hasOwn(b, f)) problems.push(`${f} 缺失`);
        else if (typeof b[f] !== "number" || !Number.isFinite(b[f]) || b[f] < 0) problems.push(`${f} 必须是非负数`);
      }
      if (!needCost && Object.hasOwn(b, "cost") && (typeof b.cost !== "number" || !Number.isFinite(b.cost) || b.cost < 0)) {
        problems.push("cost 必须是非负数");
      }
      return problems;
    };
    const cp = checkBudget(contract.budget, "contract.budget", true);
    if (cp.length) {
      E("FORGE_E_BUDGET_MISSING", "contract.budget", `契约缺少可执行的预算（tokens / wallMs / cost 必填且非负）：${cp.join("；")}`);
    }
    for (const entry of loops) {
      const lp = checkBudget(entry.item.budget, `${entry.path}.budget`, false);
      if (lp.length) {
        E("FORGE_E_BUDGET_MISSING", `${entry.path}.budget`, `循环 "${entry.item.id}" 缺少独立预算（tokens + wallMs 必填且非负）：${lp.join("；")}`, {
          loopId: entry.item.id,
          ...(typeof entry.item.controller === "string" ? { nodeId: entry.item.controller } : {})
        });
      }
    }
  }

  // ---- 4. 边的类型（禁止裸边） ----
  {
    const checkEdgesTyped = (list, base) => {
      for (const entry of list) {
        const e = entry.item;
        if (typeof e.kind !== "string" || !EDGE_KINDS.includes(e.kind)) {
          E("FORGE_E_BARE_EDGE", `${entry.path}.kind`, `边没有声明合法类型：kind 必须是 data / control / back-edge 之一（当前 ${JSON.stringify(e.kind ?? null)}）`, {
            ...(typeof e.id === "string" ? { edgeId: e.id } : {})
          });
        }
        if (!isPlainObject(e.data) || typeof e.data.type !== "string" || e.data.type.trim() === "") {
          E("FORGE_E_BARE_EDGE", `${entry.path}.data`, `边没有声明数据形状 data.type：裸边不允许进入编排`, {
            ...(typeof e.id === "string" ? { edgeId: e.id } : {})
          });
        }
      }
    };
    checkEdgesTyped(edges, "edges");
    for (const [defId, def] of Object.entries(definitions)) {
      if (!isPlainObject(def)) continue;
      checkEdgesTyped(entriesOf(def.edges, `definitions.${defId}.edges`), `definitions.${defId}.edges`);
    }
  }

  // ---- 5. 边端点 + 变量声明 / 块的 inject·export ----
  {
    for (const entry of edges) {
      const e = entry.item;
      const edgeId = typeof e.id === "string" ? e.id : undefined;
      const from = isPlainObject(e.from) ? e.from : null;
      const to = isPlainObject(e.to) ? e.to : null;
      if (!from || !to) continue;
      const src = typeof from.node === "string" ? nodeById.get(from.node) : undefined;
      const dst = typeof to.node === "string" ? nodeById.get(to.node) : undefined;
      if (!src) {
        E("FORGE_E_DANGLING_EDGE", `${entry.path}.from.node`, `边引用了不存在的源节点 "${from.node}"`, { edgeId, nodeId: from.node });
      }
      if (!dst) {
        E("FORGE_E_DANGLING_EDGE", `${entry.path}.to.node`, `边引用了不存在的目标节点 "${to.node}"`, { edgeId, nodeId: to.node });
      }
      if (!src) continue;

      // 5a. 源端口必须声明且（块节点）显式 export
      const outPorts = portNames(src.item, "output");
      if (outPorts && typeof from.port === "string") {
        if (!outPorts.includes(from.port)) {
          E("FORGE_E_VAR_UNDECLARED", `${entry.path}.from.port`, `源节点 "${src.item.id}" 的输出 schema 没有声明端口 "${from.port}"`, {
            edgeId, nodeId: src.item.id
          });
        } else if (isBlockLike(src.item)) {
          const exported = asArray(src.item.export);
          if (!exported.includes(from.port)) {
            E("FORGE_E_VAR_UNDECLARED", `${entry.path}.from.port`, `块节点 "${src.item.id}" 没有显式 export 端口 "${from.port}"：块内部变量默认对外不可见`, {
              edgeId, nodeId: src.item.id
            });
          }
        }
      }

      if (!dst) continue;
      // 5b. 目标端口必须声明且（块节点）显式 inject
      const inPorts = portNames(dst.item, "input");
      if (inPorts && typeof to.port === "string") {
        if (!inPorts.includes(to.port)) {
          E("FORGE_E_VAR_UNDECLARED", `${entry.path}.to.port`, `目标节点 "${dst.item.id}" 的输入 schema 没有声明端口 "${to.port}"`, {
            edgeId, nodeId: dst.item.id
          });
        } else if (isBlockLike(dst.item)) {
          const injected = asArray(dst.item.inject);
          if (!injected.includes(to.port)) {
            E("FORGE_E_VAR_UNDECLARED", `${entry.path}.to.port`, `块节点 "${dst.item.id}" 没有显式 inject 端口 "${to.port}"：外部变量不能隐式穿透块边界`, {
              edgeId, nodeId: dst.item.id
            });
          }
        }
      }
    }
  }

  // ---- 6. 循环守卫（UNGUARDED_CYCLE） ----
  {
    const adj = new Map();
    for (const id of nodeById.keys()) adj.set(id, new Set());
    const validEdges = [];
    for (const entry of edges) {
      const e = entry.item;
      if (!isPlainObject(e.from) || !isPlainObject(e.to)) continue;
      if (!nodeById.has(e.from.node) || !nodeById.has(e.to.node)) continue;
      adj.get(e.from.node).add(e.to.node);
      validEdges.push({ e, entry });
    }
    const comps = stronglyConnectedComponents(nodeById.keys(), adj);
    const compOf = new Map();
    const cyclicComps = [];
    for (const comp of comps) {
      const cyclic = comp.length > 1 || (comp.length === 1 && adj.get(comp[0]).has(comp[0]));
      comp.forEach((id) => compOf.set(id, comp));
      if (cyclic) cyclicComps.push(comp);
    }

    // loops[] 声明索引
    const loopByController = new Map();
    for (const entry of loops) {
      const l = entry.item;
      if (typeof l.controller !== "string") continue;
      const ctrl = nodeById.get(l.controller);
      if (!ctrl) {
        E("FORGE_E_DANGLING_EDGE", `${entry.path}.controller`, `循环声明引用了不存在的控制器节点 "${l.controller}"`, { loopId: l.id });
        continue;
      }
      if (ctrl.item.kind !== "loop") {
        E("FORGE_E_UNGUARDED_CYCLE", `${entry.path}.controller`, `循环声明的 controller "${l.controller}" 不是 kind=loop 的节点`, {
          loopId: l.id, nodeId: l.controller, hint: "controller 必须指向 kind=loop 的循环控制器节点"
        });
        continue;
      }
      if (loopByController.has(l.controller)) {
        E("FORGE_E_STRUCTURE", `${entry.path}.controller`, `循环控制器 "${l.controller}" 被多个 loops[] 条目重复声明`, { loopId: l.id, nodeId: l.controller });
        continue;
      }
      loopByController.set(l.controller, entry);
    }

    const backEdges = validEdges.filter(({ e }) => e.kind === "back-edge");

    for (const comp of cyclicComps) {
      const controllers = comp.filter((id) => nodeById.get(id).item.kind === "loop");
      const compLabel = comp.join(" → ");
      if (controllers.length === 0) {
        E("FORGE_E_UNGUARDED_CYCLE", "graph.nodes", `存在没有循环控制器的环（涉及节点：${compLabel}）`, {
          hint: "每个环必须恰好包含一个 kind=loop 的循环控制器，并在 loops[] 声明 termination 与 budget"
        });
        continue;
      }
      if (controllers.length > 1) {
        E("FORGE_E_UNGUARDED_CYCLE", "graph.nodes", `同一个环里出现 ${controllers.length} 个循环控制器（${controllers.join("、")}）：无法确定唯一的循环守卫`, {
          hint: "一个环只能有一个控制器；请把嵌套循环拆成独立子图"
        });
        continue;
      }
      const ctrl = controllers[0];

      // 6a. 环内回边数量
      const compSet = new Set(comp);
      const inCompBackEdges = backEdges.filter(({ e }) => compSet.has(e.from.node) && compSet.has(e.to.node));
      if (inCompBackEdges.length === 0) {
        E("FORGE_E_UNGUARDED_CYCLE", "graph.nodes", `环（${compLabel}）缺少 back-edge 回边：无法确定迭代的回路闭合点`, {
          nodeId: ctrl, hint: "在回边（从循环体末尾回到控制器）上声明 kind: \"back-edge\""
        });
      } else if (inCompBackEdges.length > 1) {
        E("FORGE_E_UNGUARDED_CYCLE", "graph.nodes", `环（${compLabel}）里有 ${inCompBackEdges.length} 条 back-edge：只能有一条循环回边`, {
          nodeId: ctrl, hint: "只保留一条指向控制器的 back-edge"
        });
      }

      // 6b. loops[] 声明 + termination
      const decl = loopByController.get(ctrl);
      if (!decl) {
        E("FORGE_E_UNGUARDED_CYCLE", "graph.nodes", `环经过控制器 "${ctrl}"，但 loops[] 中没有它的声明（缺少 termination）`, {
          nodeId: ctrl, hint: "在 loops[] 添加 { id, controller, termination, maxIterations?, budget }"
        });
      } else {
        if (!isTerminationDeclared(decl.item.termination)) {
          E("FORGE_E_UNGUARDED_CYCLE", `${decl.path}.termination`, `循环控制器 "${ctrl}" 没有声明终止条件 termination：循环必须带终止条件`, {
            loopId: decl.item.id, nodeId: ctrl, hint: "termination 可以是非空条件字符串，或非空对象（如 { expression, onMissing }）"
          });
        }
        // 6c. AI 生成的循环必须显式 maxIterations（默认 10，不可省略）
        if (meta.source === "ai") {
          const mi = decl.item.maxIterations;
          if (!(Number.isInteger(mi) && mi >= 1)) {
            E("FORGE_E_UNGUARDED_CYCLE", `${decl.path}.maxIterations`, `AI 生成的循环 "${ctrl}" 必须显式声明 maxIterations（默认 10，可向上配置）`, {
              loopId: decl.item.id, nodeId: ctrl, hint: "meta.source = \"ai\" 时缺少 maxIterations 的循环直接拒绝"
            });
          }
        }
      }
    }

    // 6d. back-edge 必须指向所在环的唯一控制器，且位于环内
    for (const { e, entry } of backEdges) {
      const srcId = e.from.node;
      const dstId = e.to.node;
      const tgt = nodeById.get(dstId).item;
      const sameComp = compOf.get(srcId) === compOf.get(dstId) && cyclicComps.includes(compOf.get(srcId));
      if (!sameComp) {
        E("FORGE_E_UNGUARDED_CYCLE", entry.path, `back-edge ${entry.path} 没有构成闭合的环（${srcId} → ${dstId}）`, {
          edgeId: e.id, nodeId: srcId, hint: "back-edge 的起点与终点必须落在同一个环里"
        });
        continue;
      }
      if (tgt.kind !== "loop") {
        E("FORGE_E_UNGUARDED_CYCLE", `${entry.path}.to.node`, `back-edge 必须指向循环控制器（kind=loop），实际指向 "${dstId}"`, {
          edgeId: e.id, nodeId: dstId, hint: "把回边的终点改到该环的循环控制器节点"
        });
      }
    }
  }

  // ---- 7. 孤儿：不可达节点 / 非输出节点的终端（无出边） ----
  {
    const ids = [...nodeById.keys()];
    const indeg = new Map(ids.map((id) => [id, 0]));
    const outdeg = new Map(ids.map((id) => [id, 0]));
    const outAdj = new Map(ids.map((id) => [id, []]));
    for (const entry of edges) {
      const e = entry.item;
      if (!isPlainObject(e.from) || !isPlainObject(e.to)) continue;
      if (!nodeById.has(e.from.node) || !nodeById.has(e.to.node)) continue;
      indeg.set(e.to.node, indeg.get(e.to.node) + 1);
      outdeg.set(e.from.node, outdeg.get(e.from.node) + 1);
      outAdj.get(e.from.node).push(e.to.node);
    }
    const reachable = new Set();
    const queue = ids.filter((id) => indeg.get(id) === 0);
    queue.forEach((id) => reachable.add(id));
    while (queue.length) {
      const u = queue.shift();
      for (const w of outAdj.get(u)) {
        if (!reachable.has(w)) {
          reachable.add(w);
          queue.push(w);
        }
      }
    }
    const isOutputNode = (n) =>
      n.isOutput === true || (typeof n.impl === "string" && n.impl.trim().toLowerCase() === "output");
    for (const entry of nodes) {
      const n = entry.item;
      if (typeof n.id !== "string") continue;
      if (!reachable.has(n.id)) {
        E("FORGE_E_ORPHAN", entry.path, `节点 "${n.id}" 不可达：从任何入口节点（入度 0）出发都到不了它`, { nodeId: n.id });
      } else if (outdeg.get(n.id) === 0 && !isOutputNode(n)) {
        E("FORGE_E_ORPHAN", entry.path, `节点 "${n.id}" 是终端节点却没有出边，且未声明为输出节点（isOutput: true）`, {
          nodeId: n.id, hint: "把它接到下游，或标记 isOutput: true / impl: \"output\""
        });
      }
    }
  }

  // ---- 8. UserInput 单例 ----
  {
    const userInputs = nodes.filter(({ item }) =>
      item.kind === "atom" && typeof item.impl === "string" && /^user[_-]?input$/i.test(item.impl)
    );
    if (userInputs.length > 1) {
      for (const extra of userInputs.slice(1)) {
        E("FORGE_E_USERINPUT_MULTIPLE", `${extra.path}.impl`, `模板里出现了 ${userInputs.length} 个 UserInput 节点：只能有且至多一个用户输入入口（又发现 "${extra.item.id}"）`, {
          nodeId: extra.item.id
        });
      }
    }
  }

  // ---- 9. 绑定：非内置执行器必须声明输入端口绑定 ----
  {
    for (const entry of nodes) {
      const n = entry.item;
      if (n.kind !== "atom" || typeof n.impl !== "string") continue;
      const impl = n.impl;
      if (BUILTIN_EXECUTORS.has(impl.toLowerCase())) continue;
      const mine = bindings.filter((b) => b.executorId === impl);
      if (mine.length === 0) {
        E("FORGE_E_BINDING_MISSING", `${entry.path}.impl`, `非内置执行器 "${impl}" 没有任何 bindings[] 声明：导入的模板必须声明每个输入端口由谁喂给执行器`, {
          nodeId: n.id, hint: "在 bindings[] 写 { executorId, inputPort, sourcePort, required }；内置执行器 subagent / tool / human_gate / http 可省略"
        });
        continue;
      }
      const requiredPorts = asArray(n.schema?.input?.required).filter((p) => typeof p === "string");
      for (const port of requiredPorts) {
        const covered = mine.some((b) => b.inputPort === port && b.required !== false);
        if (!covered) {
          E("FORGE_E_BINDING_MISSING", `${entry.path}.impl`, `非内置执行器 "${impl}" 的必填输入端口 "${port}" 没有绑定声明`, {
            nodeId: n.id, hint: `在 bindings[] 添加 { executorId: "${impl}", inputPort: "${port}", sourcePort, required: true }`
          });
        }
      }
    }
  }

  // ---- 10. join 策略 + 静态死锁 ----
  {
    const joinEntries = joins.map((j) => j.item);
    const strategyOf = new Map(); // join 节点 id -> parsed {type,n} | null(无效) | undefined(非 join)

    for (const entry of nodes) {
      const n = entry.item;
      if (n.kind !== "join") continue;
      let raw;
      const jEntry = joinEntries.find((j) => j.node === n.id || j.id === n.id);
      if (isPlainObject(n.join) && n.join.strategy !== undefined) raw = n.join.strategy;
      else if (n.strategy !== undefined) raw = n.strategy;
      else if (jEntry && jEntry.strategy !== undefined) raw = jEntry.strategy;
      if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
        W("FORGE_W_JOIN_DEFAULTED", entry.path, `join 节点 "${n.id}" 没有声明策略：默认按 all 处理（等待所有入边）`, {
          nodeId: n.id, hint: "在 node.join.strategy、node.strategy 或 joins[] 条目的 strategy 上声明 all / any / quorum(n) / nth / nth(n)"
        });
        strategyOf.set(n.id, { type: "all" });
        continue;
      }
      const parsed = parseStrategy(raw);
      if (!parsed) {
        E("FORGE_E_JOIN_STRATEGY_INVALID", entry.path, `join 节点 "${n.id}" 的策略 ${JSON.stringify(raw)} 无效：只接受 all / any / quorum(n) / nth / nth(n)（n 为正整数）`, {
          nodeId: n.id
        });
        strategyOf.set(n.id, null);
        continue;
      }
      strategyOf.set(n.id, parsed);
    }

    // 10a. 传播门控集合：节点被激活前必须已经触发的分支端口（branchId → port）
    //      - 普通节点与 join all：所有入边都是必需的 → 门控集合为各入边门控的并集
    //      - join any/quorum/nth 与循环控制器入口：取保守空集（可能由任一路激活，不宣称任何强制门控）
    //      - back-edge 不参与激活前置；分支节点每条出边追加 { branchId: port }
    const inSignals = new Map([...nodeById.keys()].map((id) => [id, []]));
    const validEdgeObjs = [];
    for (const entry of edges) {
      const e = entry.item;
      if (!isPlainObject(e.from) || !isPlainObject(e.to)) continue;
      if (!nodeById.has(e.from.node) || !nodeById.has(e.to.node)) continue;
      validEdgeObjs.push(e);
      if (e.kind === "back-edge") continue;
      inSignals.get(e.to.node).push(e);
    }

    const gates = new Map([...nodeById.keys()].map((id) => [id, new Map()]));
    const mergeInto = (target, source) => {
      let changed = false;
      for (const [b, p] of source) {
        if (target.get(b) !== p) {
          target.set(b, p);
          changed = true;
        }
      }
      return changed;
    };
    const signalGate = (e) => {
      const g = new Map(gates.get(e.from.node));
      if (nodeById.get(e.from.node).item.kind === "branch") g.set(e.from.node, e.from.port);
      return g;
    };
    for (let round = 0; round < nodeById.size + 1; round++) {
      let changed = false;
      for (const id of nodeById.keys()) {
        const n = nodeById.get(id).item;
        const sigs = inSignals.get(id);
        if (sigs.length === 0) continue;
        let requiredAll = true;
        if (n.kind === "loop") requiredAll = false; // 控制器入口由外部进入，回边是迭代
        if (n.kind === "join") {
          const strat = strategyOf.get(id);
          if (strat && strat.type !== "all") requiredAll = false;
        }
        if (!requiredAll) continue;
        const g = new Map();
        for (const e of sigs) mergeInto(g, signalGate(e));
        if (mergeInto(gates.get(id), g)) changed = true;
      }
      if (!changed) break;
    }

    // 10b. 每个节点最多能同时获得几路入边信号（受互斥分支约束）→ 与所需路数比较
    for (const entry of nodes) {
      const n = entry.item;
      const sigs = inSignals.get(entry.item.id);
      if (!sigs || sigs.length === 0) continue;

      let needed;
      if (n.kind === "join") {
        const strat = strategyOf.get(n.id);
        if (strat === null) continue; // 策略语法无效，已单独报错
        const s = strat ?? { type: "all" };
        if (s.type === "any") needed = 1;
        else if (s.type === "quorum" || s.type === "nth") needed = s.n;
        else needed = sigs.length;
      } else {
        needed = sigs.length; // 普通节点/数据节点：所有入边都要就绪（AND 激活）
      }

      const sigGates = sigs.map((e) => ({ e, g: signalGate(e) }));
      const branches = new Map(); // branchId -> Set(ports appearing among incoming signal gates)
      for (const { g } of sigGates) {
        for (const [b, p] of g) {
          if (!branches.has(b)) branches.set(b, new Set());
          branches.get(b).add(p);
        }
      }
      let maxDeliverable;
      if (branches.size === 0) {
        maxDeliverable = sigs.length;
      } else {
        let combos = 1;
        for (const ports of branches.values()) combos *= ports.size;
        if (combos > 20000) {
          maxDeliverable = sigs.length; // 组合爆炸时保守取上界，不误报
        } else {
          maxDeliverable = 0;
          const branchArr = [...branches.entries()];
          const chosen = new Map();
          const search = (i) => {
            if (i === branchArr.length) {
              let count = 0;
              for (const { g } of sigGates) {
                let ok = true;
                for (const [b, p] of g) {
                  if (chosen.get(b) !== p) { ok = false; break; }
                }
                if (ok) count++;
              }
              if (count > maxDeliverable) maxDeliverable = count;
              return;
            }
            const [b, ports] = branchArr[i];
            for (const p of ports) {
              chosen.set(b, p);
              search(i + 1);
            }
            chosen.delete(b);
          };
          search(0);
        }
      }

      if (maxDeliverable < needed) {
        const conflictBranches = [...branches.entries()].filter(([, ports]) => ports.size > 1).map(([b, ports]) => `${b}（端口 ${[...ports].join(" / ")}）`);
        if (needed > sigs.length) {
          E("FORGE_E_DEADLOCK", entry.path, `节点 "${n.id}" 的 join 策略要求 ${needed} 路输入，但只有 ${sigs.length} 条入边：永远等不到足够的信号`, {
            nodeId: n.id, hint: "降低 quorum(n)/nth(n) 的 n，或补齐上游入边"
          });
        } else {
          E("FORGE_E_DEADLOCK", entry.path, `节点 "${n.id}" 需要 ${needed} 路输入同时就绪，但受互斥分支约束最多只有 ${maxDeliverable} 路能到达（互斥来源：${conflictBranches.join("；")}）：永远不会被激活`, {
            nodeId: n.id, hint: "互斥分支的多个端口不能在同一轮同时触发；改用 any/quorum(可达路数)，或把两条分支各自接到不同的下游节点"
          });
        }
      }
    }
  }

  // ---- 11. 嵌套深度（atom → block → coarse，最多三层） ----
  {
    const memo = new Map();
    const visiting = new Set();
    const recursionReported = new Set();

    const reportRefProblems = (node, ref, path) => {
      const def = definitions[ref];
      if (!isPlainObject(def)) {
        E("FORGE_E_DANGLING_EDGE", `${path}.ref`, `节点 "${node.id}" 引用的定义 "${ref}" 不存在于 definitions`, { nodeId: node.id });
        return null;
      }
      if (def.layer !== node.kind) {
        E("FORGE_E_LAYER_MISMATCH", `${path}.ref`, `节点 "${node.id}"（kind=${node.kind}）引用的定义 "${ref}" 层为 "${def.layer}"，两者必须一致`, { nodeId: node.id });
      }
      return def;
    };

    const defDepth = (defId, fromPath) => {
      if (memo.has(defId)) return memo.get(defId);
      if (visiting.has(defId)) {
        if (!recursionReported.has(defId)) {
          recursionReported.add(defId);
          E("FORGE_E_RECURSIVE_REF", `definitions.${defId}`, `definitions 出现循环引用：定义 "${defId}" 直接或间接包含了自己`, { hint: "块定义不能递归包含自身" });
        }
        return 0;
      }
      visiting.add(defId);
      const def = definitions[defId];
      let max = 0;
      entriesOf(def?.nodes, `definitions.${defId}.nodes`).forEach((child) => {
        max = Math.max(max, nodeDepth(child.item, `${defId}.${child.index}`, child.path));
      });
      visiting.delete(defId);
      memo.set(defId, max);
      return max;
    };

    const nodeDepth = (node, _key, path) => {
      if (!isPlainObject(node)) return 0;
      if (isBlockLike(node)) {
        if (typeof node.ref !== "string") return 1; // schema 已报 STRUCTURE
        const def = reportRefProblems(node, node.ref, path);
        if (!def) return 1;
        return 1 + defDepth(node.ref);
      }
      return 1;
    };

    let maxChild = 0;
    for (const entry of nodes) {
      maxChild = Math.max(maxChild, nodeDepth(entry.item, `root.${entry.index}`, entry.path));
    }
    const layer = manifest.layer;
    const rootDepth = layer === "atom" ? Math.max(1, maxChild) : 1 + maxChild;
    if (rootDepth > MAX_DEPTH) {
      E("FORGE_E_DEPTH_EXCEEDED", "manifest.layer", `嵌套层数为 ${rootDepth}，超过上限 ${MAX_DEPTH}（atom → block → coarse）；禁止四层嵌套`, {
        hint: "把深层块拆平，或把子块提升为独立定义"
      });
    }
  }

  // ---- 12. --strict：模板契约门禁（§11.1 留给 P1 治理的三条，P0 以警告呈现） ----
  if (options && options.strict === true) {
    if (!Array.isArray(contract.weaknesses) || contract.weaknesses.filter((x) => typeof x === "string" && x.trim() !== "").length === 0) {
      W("FORGE_W_TEMPLATE_WEAKNESSES_MISSING", "contract.weaknesses", "模板契约没有声明任何 weaknesses：必须诚实列出已知弱点");
    }
    if (!Array.isArray(contract.forbid) || contract.forbid.filter((x) => typeof x === "string" && x.trim() !== "").length === 0) {
      W("FORGE_W_TEMPLATE_FORBID_MISSING", "contract.forbid", "模板契约没有声明任何 forbid 边界");
    }
    const tests = Array.isArray(meta.contractTests) ? meta.contractTests : Array.isArray(contract.contractTests) ? contract.contractTests : [];
    const meaningful = tests.filter((t) => (typeof t === "string" && t.trim() !== "") || isPlainObject(t));
    if (meaningful.length < 3) {
      W("FORGE_W_TEMPLATE_CONTRACT_TESTS_MISSING", "meta.contractTests", `模板契约测试只有 ${meaningful.length} 条，至少需要 3 条（contractTests ≥ 3）`);
    }
  }

  // ---- 13. 结构诊断并入（与已定位到具体错误码的诊断重叠的原始结构错误不重复报告） ----
  const dedicated = errors.slice();
  for (const s of structural) {
    if (dedicated.some((d) => relatedPath(d.path, s.path))) continue;
    errors.push(makeError("FORGE_E_STRUCTURE", s.path, `结构不合法（${s.keyword}）：${s.message}`));
  }

  // ---- 14. org 层（P3c）：只有 IR 声明了 org 时才检查（无 org 的 IR 行为不变） ----
  const orgResult = validateOrg(ir);
  if (orgResult.present) {
    for (const e of orgResult.errors) errors.push(e);
    for (const w of orgResult.warnings) warnings.push(w);
  }

  return { ok: errors.length === 0, errors, warnings };
}

export default validateIR;
