// 三层抽象（atom → block → coarse）展开：把 root 里的 block/coarse 节点递归替换为其 definitions 的原子子图。
// 纯函数，不修改入参。约定：
//   - block 节点的 inject[] 列出可被外部写入的输入端口名；export[] 列出可被外部读取的输出端口名。
//   - 端口按「同名匹配」映射到定义内未被内部边消费的原子输入端口 / 原子输出端口（多个同名端口 → 扇出）。
//   - 嵌套块内部节点 id：outer__inner__leaf；内部边 id 加同样前缀；重复扇出边加 __k 后缀。
//   - 输入/输出边界只暴露显式 inject/export 的端口；子块节点继承父块的 role/isJudge（若子节点自己没有）。
//   - 定义内部节点不再参与顶层完成判定（isOutput 被移除）。

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function isBlockLike(node) {
  return isPlainObject(node) && (node.kind === "block" || node.kind === "coarse");
}
function schemaPorts(node, dir) {
  const props = node?.schema?.[dir]?.properties;
  return isPlainObject(props) ? Object.keys(props) : [];
}

export function hasBlockNodes(ir) {
  return Array.isArray(ir?.nodes) && ir.nodes.some(isBlockLike);
}

/**
 * @returns {{ok:boolean, ir?:object, errors:object[], expanded:object[]}}
 */
export function flattenIR(ir) {
  const errors = [];
  const expanded = [];
  const fail = (path, message, nodeId) => errors.push({ code: "FORGE_E_FLATTEN_FAILED", level: "error", path, message, ...(nodeId ? { nodeId } : {}) });
  if (!isPlainObject(ir) || !Array.isArray(ir.nodes)) return { ok: false, errors: [{ code: "FORGE_E_FLATTEN_FAILED", level: "error", path: "", message: "flattenIR: ir.nodes 必须是数组" }], expanded };
  if (!hasBlockNodes(ir)) return { ok: true, ir, errors: [], expanded };

  const definitions = isPlainObject(ir.definitions) ? ir.definitions : {};

  function expandNode(node, prefix, stack, inherited) {
    const nodes = [];
    const inputMap = new Map();
    const outputMap = new Map();
    const addMap = (map, name, target) => {
      if (!map.has(name)) map.set(name, []);
      map.get(name).push(target);
    };
    if (!isPlainObject(node) || typeof node.id !== "string") return { nodes, edges: [], in: inputMap, out: outputMap };
    const inside = prefix.length > 0;

    if (!isBlockLike(node)) {
      const copy = { ...node, id: prefix + node.id };
      if (inside) delete copy.isOutput;
      // 继承父块的 org 角色标注（不覆盖子节点自己声明的）。
      if (inherited && copy.role === undefined && inherited.role !== undefined) copy.role = inherited.role;
      if (inherited && copy.isJudge === undefined && inherited.isJudge !== undefined) copy.isJudge = inherited.isJudge;
      if (Array.isArray(copy.roleIds) && inherited?.role) copy.roleIds = [inherited.role]; // 兼容 org.nodeRoles 形式
      nodes.push(copy);
      for (const name of schemaPorts(copy, "input")) addMap(inputMap, name, { node: copy.id, port: name });
      for (const name of schemaPorts(copy, "output")) addMap(outputMap, name, { node: copy.id, port: name });
      return { nodes, edges: [], in: inputMap, out: outputMap };
    }

    const ref = node.ref;
    const def = typeof ref === "string" ? definitions[ref] : undefined;
    if (!isPlainObject(def) || def.layer !== node.kind) {
      fail(`nodes.${node.id}.ref`, `块节点 "${node.id}"（${node.kind}）引用的定义 ${JSON.stringify(ref)} 不存在或层级不匹配`, node.id);
      return { nodes, edges: [], in: inputMap, out: outputMap };
    }
    if (stack.includes(ref)) {
      fail(`nodes.${node.id}.ref`, `块定义 "${ref}" 出现循环引用`, node.id);
      return { nodes, edges: [], in: inputMap, out: outputMap };
    }
    const childPrefix = prefix + node.id + "__";
    const nextInherited = { ...(inherited || {}), ...(node.role !== undefined ? { role: node.role } : {}), ...(node.isJudge !== undefined ? { isJudge: node.isJudge } : {}) };
    const childResults = new Map();
    const childNodes = [];
    for (const child of Array.isArray(def.nodes) ? def.nodes : []) {
      const res = expandNode(child, childPrefix, [...stack, ref], nextInherited);
      childResults.set(child.id, res);
      nodes.push(...res.nodes);
      childNodes.push(...res.nodes);
    }
    const localEdges = [];
    const nestedEdges = [];
    for (const res of childResults.values()) nestedEdges.push(...(res.edges || []));
    const consumedInputs = new Set();
    const link = (srcs, tgts, edge, suffixBase = null) => {
      let k = 0;
      for (const s of srcs) for (const t of tgts) {
        const suffix = k === 0 ? "" : "__" + k;
        localEdges.push({ ...edge, id: (suffixBase ?? childPrefix) + edge.id + suffix, from: { node: s.node, port: s.port }, to: { node: t.node, port: t.port } });
        consumedInputs.add(t.node + "\u0000" + t.port);
        k += 1;
      }
    };
    for (const edge of Array.isArray(def.edges) ? def.edges : []) {
      const srcChild = childResults.get(edge?.from?.node);
      const dstChild = childResults.get(edge?.to?.node);
      const srcs = srcChild?.out.get(edge?.from?.port);
      const tgts = dstChild?.in.get(edge?.to?.port);
      if (!srcs || srcs.length === 0) { fail(`definitions.${ref}.edges.${edge?.id ?? "?"}.from`, `块 "${ref}" 内边 ${edge?.id} 的源端口 ${edge?.from?.node}.${edge?.from?.port} 无法映射到原子输出`, node.id); continue; }
      if (!tgts || tgts.length === 0) { fail(`definitions.${ref}.edges.${edge?.id ?? "?"}.to`, `块 "${ref}" 内边 ${edge?.id} 的目标端口 ${edge?.to?.node}.${edge?.to?.port} 无法映射到原子输入`, node.id); continue; }
      link(srcs, tgts, edge);
    }
    // 汇总子边界：原子 / 子块已经只暴露其 inject/export。
    const mergedIn = new Map();
    const mergedOut = new Map();
    for (const res of childResults.values()) {
      for (const [name, list] of res.in) for (const p of list) {
        if (consumedInputs.has(p.node + "\u0000" + p.port)) continue;
        addMap(mergedIn, name, p);
      }
      for (const [name, list] of res.out) for (const p of list) addMap(mergedOut, name, p);
    }
    const inject = Array.isArray(node.inject) ? node.inject : [];
    const expt = Array.isArray(node.export) ? node.export : [];
    for (const name of inject) {
      if (!mergedIn.has(name)) { fail(`nodes.${node.id}.inject`, `块 "${node.id}" 的 inject 端口 "${name}" 在定义 "${ref}" 内没有可用的未连接原子输入（同名匹配）`, node.id); continue; }
      for (const p of mergedIn.get(name)) addMap(inputMap, name, p);
    }
    for (const name of expt) {
      if (!mergedOut.has(name)) { fail(`nodes.${node.id}.export`, `块 "${node.id}" 的 export 端口 "${name}" 在定义 "${ref}" 内没有可用的原子输出（同名匹配）`, node.id); continue; }
      for (const p of mergedOut.get(name)) addMap(outputMap, name, p);
    }
    expanded.push({ nodeId: node.id, ref, layer: node.kind, nodes: [...new Set(childNodes.map((n) => n.id))], inputs: [...inputMap.keys()], outputs: [...outputMap.keys()] });
    return { nodes: childNodes, edges: [...nestedEdges, ...localEdges], in: inputMap, out: outputMap };
  }

  const childResults = new Map();
  const flatNodes = [];
  for (const node of ir.nodes) {
    const res = expandNode(node, "", [], null);
    childResults.set(node.id, res);
    flatNodes.push(...res.nodes);
  }
  if (errors.length > 0) return { ok: false, errors, expanded };

  const flatEdges = [];
  for (const res of childResults.values()) flatEdges.push(...(res.edges || []));
  for (const edge of Array.isArray(ir.edges) ? ir.edges : []) {
    const srcChild = childResults.get(edge?.from?.node);
    const dstChild = childResults.get(edge?.to?.node);
    const srcs = srcChild?.out.get(edge?.from?.port);
    const tgts = dstChild?.in.get(edge?.to?.port);
    if (!srcs || srcs.length === 0) { fail(`edges.${edge?.id ?? "?"}.from`, `外部边 ${edge?.id} 的源端口 ${edge?.from?.node}.${edge?.from?.port} 无法映射（块需要显式 export 同名端口）`, edge?.from?.node); continue; }
    if (!tgts || tgts.length === 0) { fail(`edges.${edge?.id ?? "?"}.to`, `外部边 ${edge?.id} 的目标端口 ${edge?.to?.node}.${edge?.to?.port} 无法映射（块需要显式 inject 同名端口）`, edge?.to?.node); continue; }
    let k = 0;
    for (const s of srcs) for (const t of tgts) {
      const suffix = k === 0 ? "" : "__" + k;
      flatEdges.push({ ...edge, id: edge.id + suffix, from: { node: s.node, port: s.port }, to: { node: t.node, port: t.port } });
      k += 1;
    }
  }
  if (errors.length > 0) return { ok: false, errors, expanded };

  const flat = { ...ir, nodes: flatNodes, edges: flatEdges };
  delete flat.definitions;
  return { ok: true, ir: flat, errors: [], expanded };
}
