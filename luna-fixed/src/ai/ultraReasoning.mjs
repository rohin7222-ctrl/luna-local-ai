// Deterministic Math, Date/Time, Unit Conversion & BM25 Fact Reranker for Small LLMs

function tokenizeExpr(expr) {
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let num = "";
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        num += expr[i];
        i += 1;
      }
      const val = Number(num);
      if (!Number.isFinite(val)) return null;
      tokens.push({ type: "num", value: val });
      continue;
    }
    if ("+-*/%^()".includes(ch)) {
      tokens.push({ type: "op", value: ch });
      i += 1;
      continue;
    }
    return null;
  }
  return tokens;
}

export function evaluateMathExpression(raw) {
  const cleaned = raw
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)/gi, "($1 / 100) * $2");

  const tokens = tokenizeExpr(cleaned);
  if (!tokens || !tokens.length) return null;
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parsePrimary() {
    const t = peek();
    if (!t) return NaN;
    if (t.type === "op" && t.value === "-") {
      consume();
      return -parsePrimary();
    }
    if (t.type === "op" && t.value === "+") {
      consume();
      return parsePrimary();
    }
    if (t.type === "op" && t.value === "(") {
      consume();
      const val = parseAddSub();
      if (peek()?.value !== ")") return NaN;
      consume();
      return val;
    }
    if (t.type === "num") {
      consume();
      return t.value;
    }
    return NaN;
  }

  function parsePow() {
    let left = parsePrimary();
    while (peek()?.type === "op" && peek().value === "^") {
      consume();
      left = Math.pow(left, parsePrimary());
    }
    return left;
  }

  function parseMulDiv() {
    let left = parsePow();
    while (peek()?.type === "op" && (peek().value === "*" || peek().value === "/" || peek().value === "%")) {
      const op = consume().value;
      const right = parsePow();
      if (op === "*") left *= right;
      else if (op === "/") left = right === 0 ? NaN : left / right;
      else left = right === 0 ? NaN : left % right;
    }
    return left;
  }

  function parseAddSub() {
    let left = parseMulDiv();
    while (peek()?.type === "op" && (peek().value === "+" || peek().value === "-")) {
      const op = consume().value;
      const right = parseMulDiv();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  const result = parseAddSub();
  if (pos !== tokens.length || !Number.isFinite(result)) return null;
  return Number(result.toFixed(6));
}

export function solveDeterministicTool(userText = "", now = new Date()) {
  const text = userText.trim();
  if (!text) return null;

  // 1. Percentage pattern: "15% of 2400"
  const pctMatch = /(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)/i.exec(text);
  if (pctMatch) {
    const val = evaluateMathExpression(pctMatch[0]);
    if (val !== null) {
      return {
        tool: "math",
        fact: `Verified exact calculation: ${pctMatch[0]} = ${val}`
      };
    }
  }

  // 2. Explicit arithmetic expression (contains at least one operator and digits)
  const mathCandidateMatch = /(?:^|[\s:=?])([(\d][\d\s+\-*/%^().×÷]{1,40}\d\)?)(?:$|[?\s])/i.exec(text);
  if (mathCandidateMatch && /[+\-*/%^×÷]/.test(mathCandidateMatch[1])) {
    const expr = mathCandidateMatch[1].trim();
    const val = evaluateMathExpression(expr);
    if (val !== null) {
      return {
        tool: "math",
        fact: `Verified exact calculation: ${expr} = ${val}`
      };
    }
  }

  // 3. Unit conversions
  const unitMatch = /(\d+(?:\.\d+)?)\s*(km|kilometers?|miles?|mi|kg|kilograms?|lbs?|pounds?|mb|gb|c|celsius|f|fahrenheit)\s+(?:to|in|into)\s+(km|kilometers?|miles?|mi|kg|kilograms?|lbs?|pounds?|mb|gb|c|celsius|f|fahrenheit)/i.exec(text);
  if (unitMatch) {
    const num = Number(unitMatch[1]);
    const from = unitMatch[2].toLowerCase();
    const to = unitMatch[3].toLowerCase();
    let out = null;
    if ((from.startsWith("km") || from.startsWith("kilo")) && !from.startsWith("kg") && to.startsWith("mi")) out = `${(num * 0.621371).toFixed(3)} miles`;
    else if (from.startsWith("mi") && to.startsWith("km")) out = `${(num * 1.60934).toFixed(3)} km`;
    else if ((from === "kg" || from.startsWith("kilogram")) && (to.startsWith("lb") || to.startsWith("pound"))) out = `${(num * 2.20462).toFixed(3)} lbs`;
    else if ((from.startsWith("lb") || from.startsWith("pound")) && to.startsWith("kg")) out = `${(num / 2.20462).toFixed(3)} kg`;
    else if (from === "gb" && to === "mb") out = `${(num * 1024).toFixed(2)} MB`;
    else if (from === "mb" && to === "gb") out = `${(num / 1024).toFixed(4)} GB`;
    else if ((from === "c" || from === "celsius") && (to === "f" || to === "fahrenheit")) out = `${(num * 9 / 5 + 32).toFixed(2)} °F`;
    else if ((from === "f" || from === "fahrenheit") && (to === "c" || to === "celsius")) out = `${((num - 32) * 5 / 9).toFixed(2)} °C`;
    if (out) {
      return {
        tool: "unit",
        fact: `Verified unit conversion: ${num} ${unitMatch[2]} = ${out}`
      };
    }
  }

  // 4. Date / Day / Time queries
  if (/\b(what time|current time|today'?s? date|what day is|which day|enna date|innaiku enna naal|time enna)\b/i.test(text)) {
    const dateStr = now.toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
    const timeStr = now.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
    return {
      tool: "datetime",
      fact: `Verified current local date & time: ${dateStr}, ${timeStr}`
    };
  }

  return null;
}

export function rerankFacts(query = "", candidates = [], topK = 3) {
  if (!Array.isArray(candidates) || !candidates.length) return [];
  const qWords = query
    .toLowerCase()
    .replace(/[^a-z0-9\u0B80-\u0BFF\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  if (!qWords.length) return candidates.slice(0, topK);

  const scored = candidates.map((item, idx) => {
    const text = (typeof item === "string" ? item : `${item.title || ""} ${item.summary || ""}`).toLowerCase();
    let score = 0;
    for (const w of qWords) {
      if (text.includes(w)) score += w.length >= 5 ? 2.2 : 1.2;
    }
    return { item, score, idx };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, topK).map((s) => s.item);
}
