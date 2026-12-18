// 安全的布尔/取值表达式求值器（branch.cases.condition、loops[].termination.expression 用）。
// 只支持字面量、标识符/点访问/下标、括号、算术与比较/逻辑运算符；没有函数调用、赋值、正则，也不用 eval/Function。
// 未定义的标识符/属性按 undefined 处理（与可选链相近），因此 `feedback.approved === true` 在 feedback 缺字段时为 false。

export class ExpressionError extends Error {
  constructor(message, expression) {
    super(`${message}（表达式：${String(expression).slice(0, 120)}）`);
    this.name = "ExpressionError";
    this.code = "EXPRESSION_ERROR";
    this.expression = expression;
  }
}

function tokenize(src, expression) {
  const tokens = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    // 字符串
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      let out = "";
      while (j < n && src[j] !== quote) {
        if (src[j] === "\\") {
          const next = src[j + 1];
          if (next === undefined) throw new ExpressionError("字符串转义不完整", expression);
          out += next === "n" ? "\n" : next === "t" ? "\t" : next;
          j += 2;
        } else {
          out += src[j];
          j += 1;
        }
      }
      if (j >= n) throw new ExpressionError("字符串没有闭合", expression);
      tokens.push({ type: "literal", value: out });
      i = j + 1;
      continue;
    }
    // 数字
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      const raw = m[0];
      tokens.push({ type: "literal", value: Number(raw) });
      i += raw.length;
      continue;
    }
    // 标识符
    if (/[A-Za-z_$]/.test(ch)) {
      const m = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(src.slice(i));
      const word = m[0];
      if (word === "true") tokens.push({ type: "literal", value: true });
      else if (word === "false") tokens.push({ type: "literal", value: false });
      else if (word === "null") tokens.push({ type: "literal", value: null });
      else if (word === "undefined") tokens.push({ type: "literal", value: undefined });
      else tokens.push({ type: "ident", value: word });
      i += word.length;
      continue;
    }
    // 运算符（最长匹配）
    const three = src.slice(i, i + 3);
    if (three === "===" || three === "!==") {
      tokens.push({ type: "op", value: three });
      i += 3;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["==", "!=", "<=", ">=", "&&", "||"].includes(two)) {
      tokens.push({ type: "op", value: two });
      i += 2;
      continue;
    }
    if (["(", ")", "[", "]", ".", ",", "!", "<", ">", "+", "-", "*", "/", "%"].includes(ch)) {
      tokens.push({ type: ch });
      i += 1;
      continue;
    }
    throw new ExpressionError(`无法识别的字符 "${ch}"`, expression);
  }
  tokens.push({ type: "eof" });
  return tokens;
}

/**
 * 求值表达式。scope 为普通对象；标识符在 scope 中查找，缺失为 undefined。
 * @throws {ExpressionError} 语法错误
 */
export function evaluateExpression(expression, scope = {}) {
  if (typeof expression !== "string" || expression.trim().length === 0) {
    throw new ExpressionError("表达式必须是非空字符串", expression);
  }
  const tokens = tokenize(expression, expression);
  let pos = 0;
  const peek = () => tokens[pos];
  const take = () => tokens[pos++];
  const isOp = (value) => peek().type === "op" && peek().value === value;
  const isPunct = (value) => peek().type === value;
  const fail = (message) => {
    throw new ExpressionError(message, expression);
  };
  const expect = (type) => {
    if (peek().type !== type) fail(`期望 "${type}"，实际为 "${peek().value ?? peek().type}"`);
    return take();
  };

  function parseOr() {
    let left = parseAnd();
    while (isOp("||")) {
      take();
      const right = parseAnd();
      left = left || right;
    }
    return left;
  }
  function parseAnd() {
    let left = parseEquality();
    while (isOp("&&")) {
      take();
      const right = parseEquality();
      left = left && right;
    }
    return left;
  }
  function parseEquality() {
    let left = parseRelational();
    while (peek().type === "op" && ["===", "!==", "==", "!="].includes(peek().value)) {
      const op = take().value;
      const right = parseRelational();
      if (op === "===") left = left === right;
      else if (op === "!==") left = left !== right;
      else if (op === "==") left = left == right; // eslint-disable-line eqeqeq
      else left = left != right; // eslint-disable-line eqeqeq
    }
    return left;
  }
  function parseRelational() {
    let left = parseAdditive();
    while (peek().type === "op" && ["<", "<=", ">", ">="].includes(peek().value)) {
      const op = take().value;
      const right = parseAdditive();
      if (op === "<") left = left < right;
      else if (op === "<=") left = left <= right;
      else if (op === ">") left = left > right;
      else left = left >= right;
    }
    return left;
  }
  function parseAdditive() {
    let left = parseMultiplicative();
    while (peek().type === "op" && ["+", "-"].includes(peek().value)) {
      const op = take().value;
      const right = parseMultiplicative();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }
  function parseMultiplicative() {
    let left = parseUnary();
    while (peek().type === "op" && ["*", "/", "%"].includes(peek().value)) {
      const op = take().value;
      const right = parseUnary();
      if (op === "*") left = left * right;
      else if (op === "/") left = left / right;
      else left = left % right;
    }
    return left;
  }
  function parseUnary() {
    if (isPunct("!")) {
      take();
      return !parseUnary();
    }
    if (peek().type === "op" && (peek().value === "-" || peek().value === "+")) {
      const op = take().value;
      const v = parseUnary();
      return op === "-" ? -v : +v;
    }
    return parsePostfix();
  }
  function parsePostfix() {
    let value = parsePrimary();
    for (;;) {
      if (isPunct(".")) {
        take();
        const name = peek();
        if (name.type !== "ident") fail("点号后必须是属性名");
        take();
        value = value === null || value === undefined ? undefined : value[name.value];
      } else if (isPunct("[")) {
        take();
        const key = parseOr();
        expect("]");
        value = value === null || value === undefined ? undefined : value[key];
      } else {
        break;
      }
    }
    return value;
  }
  function parsePrimary() {
    const tok = peek();
    if (tok.type === "literal") {
      take();
      return tok.value;
    }
    if (tok.type === "ident") {
      take();
      return Object.hasOwn(scope, tok.value) ? scope[tok.value] : undefined;
    }
    if (tok.type === "(") {
      take();
      const v = parseOr();
      expect(")");
      return v;
    }
    fail(`意外的记号 "${tok.value ?? tok.type}"`);
    return undefined;
  }

  const result = parseOr();
  if (peek().type !== "eof") fail(`表达式末尾有多余内容 "${peek().value ?? peek().type}"`);
  return result;
}

/** 把结果按 JS 真值判断；语法错误返回 false 且不抛出。 */
export function evaluateCondition(expression, scope = {}) {
  try {
    return Boolean(evaluateExpression(expression, scope));
  } catch {
    return false;
  }
}
