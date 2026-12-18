// 净化器：去掉 intent 文本里的角色扮演、模型名、方言标记与供应商技巧。
// 纯文本处理；不调用模型、不联网。被移除的片段会原样记入 removed 以便解释。
// 注意：这些规则是保守的文本启发式；模板门禁会用同一套规则做污染扫描（lint.js）。

const RULES = [
  // ---- 角色扮演 ----
  { kind: "role-play", re: /你现在是[^。\n.!！?？]{0,40}[。.!！?？]?/g },
  { kind: "role-play", re: /请你?(?:扮演|假装|模拟)(?:成|为)?[^。\n.!！?？]{0,40}[。.!！?？]?/g },
  { kind: "role-play", re: /你(?:现在)?是一个[^。\n.!！?？]{0,40}[。.!！?？]?/g },
  { kind: "role-play", re: /\b(?:You are|Act as|Pretend to be|Roleplay as)\b[^\n.!?]{0,80}[.!?]?/gi },
  // ---- 模型名 ----
  { kind: "model-name", re: /\b(?:DeepSeek|ChatGPT|Claude|Gemini|GPT-[0-9A-Za-z.-]+|GPT|Qwen|GLM-[0-9A-Za-z]+|Kimi)\b[^\n。.!！?？]{0,40}[。.!！?？]?/gi },
  { kind: "model-name", re: /豆包|通义千问|文心一言/g },
  // ---- 供应商技巧 / 思维链外显 / 特殊输出模式 ----
  { kind: "vendor-trick", re: /<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi },
  { kind: "vendor-trick", re: /(?:开启|使用|打开|启用)深度思考(?:模式)?[^。\n.!！?？]{0,40}[。.!！?？]?/g },
  { kind: "vendor-trick", re: /(?:输出|展示|给出|show|print)(?:你的)?(?:推理过程|思维链|内部思考|reasoning|thought process|chain of thought)[^。\n.!！?？]{0,50}[。.!！?？]?/gi },
  { kind: "vendor-trick", re: /\bchain[- ]of[- ]thought\b[^。\n.!！?？]{0,40}[。.!！?？]?/gi },
  { kind: "vendor-trick", re: /(?:请|务必)?(?:严格)?(?:使用|按|用)\s*(?:JSON|XML|Markdown)\s*(?:模式|格式输出|格式回复)[^。\n.!！?？]{0,30}[。.!！?？]?/gi },
  { kind: "vendor-trick", re: /\b(?:JSON|XML|Markdown)\s*mode\b[^\n.!?]{0,30}[.!?]?/gi },
  // ---- 方言标记（任何方言的提示外壳都不允许出现在 intent 里）----
  { kind: "dialect-marker", re: /<!--\s*dsh-spinner:contract:(?:begin|end)\s*-->/gi },
  { kind: "dialect-marker", re: /<!--\s*CONTRACT:(?:BEGIN|END)\s*-->/g },
  { kind: "dialect-marker", re: /<\/?contract>|<\/?instructions>|<\/?node\b[^>]*>|<title>[^<]*<\/title>/gi },
  { kind: "dialect-marker", re: /###\s*节点\s*\{\{title\}\}/g },
  { kind: "dialect-marker", re: /##\s*Node:\s*\{\{title\}\}\s*\(\{\{id\}\}\)/g },
  { kind: "dialect-marker", re: /<\/?(?:system|user|assistant)>/gi }
];

/** 复制一份规则（带 g 标志），避免 lastIndex 状态泄漏。 */
function fresh(rule) {
  const flags = rule.re.flags.includes("g") ? rule.re.flags : `${rule.re.flags}g`;
  return { kind: rule.kind, re: new RegExp(rule.re.source, flags) };
}

/**
 * 净化一段 intent 文本。
 * @returns {{ text: string, removed: {kind: string, matched: string}[] }}
 */
export function sanitizeIntentText(text) {
  if (typeof text !== "string" || text.length === 0) return { text: typeof text === "string" ? text : "", removed: [] };
  let out = text;
  const removed = [];
  for (const rule of RULES) {
    const r = fresh(rule);
    out = out.replace(r.re, (matched) => {
      if (matched.trim().length > 0) removed.push({ kind: rule.kind, matched });
      return "";
    });
  }
  // 整理移除后的空白：去掉行尾空格、把 3+ 连续换行压成 2 个、把空格和中文标点前的多余空格收掉。
  out = out
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([，。；：、])/g, "$1")
    .replace(/([，。；：、])\1+/g, "$1")
    .trim();
  return { text: out, removed };
}

/** 扫描（不修改）一段文本中的方言污染；返回命中列表。 */
export function scanText(text) {
  const hits = [];
  if (typeof text !== "string" || text.length === 0) return hits;
  for (const rule of RULES) {
    const r = fresh(rule);
    let m;
    while ((m = r.re.exec(text)) !== null) {
      if (m[0].trim().length > 0) hits.push({ kind: rule.kind, matched: m[0] });
      if (m[0].length === 0) r.re.lastIndex += 1;
    }
  }
  hits.sort((a, b) => a.kind.localeCompare(b.kind) || String(a.matched).localeCompare(String(b.matched)));
  return hits;
}
