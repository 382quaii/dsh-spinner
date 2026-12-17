// explain(verdict) -> string —— 每个裁决都必须能向人类解释：规则 → 依据 → 谁能解锁 → 替代方案。
// 依据必须来自 verdict 本身（由规则表计算得出），而不是重新询问模型。

export function explain(verdict) {
  if (!verdict || typeof verdict !== "object") {
    throw new TypeError("explain: 需要 arbitrate() 返回的 verdict 对象");
  }
  const v = verdict.verdict;
  const why = typeof verdict.why === "string" ? verdict.why : "";
  const unlockBy = Array.isArray(verdict.unlockBy) ? verdict.unlockBy : [];
  const alternatives = Array.isArray(verdict.alternatives) ? verdict.alternatives : [];

  if (v === "allow") {
    return `【允许】未命中危险动作规则：${why}。`;
  }
  const label = v === "deny" ? "拒绝" : v === "confirm" ? "需要确认" : String(v);
  const rule = verdict.ruleId ? `规则 ${verdict.ruleId}${verdict.ruleTitle ? `（${verdict.ruleTitle}）` : ""}` : "未登记规则";
  let text = `【${label}】${rule}：${why}。`;
  text += unlockBy.length ? `解锁方式：${unlockBy.join("；")}。` : "解锁方式：无。";
  if (alternatives.length) text += `替代方案：${alternatives.join("；")}。`;
  return text;
}

export default explain;
