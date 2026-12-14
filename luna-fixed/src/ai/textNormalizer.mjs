const typoCorrections = new Map([
  ["teech", "tech"],
  ["tecnology", "technology"],
  ["technolgy", "technology"],
  ["gittar", "guitar"],
  ["guiter", "guitar"],
  ["cobord", "cupboard"],
  ["cupbord", "cupboard"],
  ["shaddos", "shadows"],
  ["shaddow", "shadow"],
  ["caliry", "clarity"],
  ["realsitic", "realistic"],
  ["realstic", "realistic"],
  ["sportss", "sports"],
  ["spors", "sports"],
  ["animes", "anime"],
  ["gams", "games"],
  ["gmae", "game"],
  ["neews", "news"],
  ["newss", "news"],
  ["wrold", "world"],
  ["contry", "country"],
  ["cuntries", "countries"],
  ["wether", "weather"],
  ["wheather", "weather"],
  ["tommorow", "tomorrow"],
  ["tomorow", "tomorrow"],
  ["yestrday", "yesterday"],
  ["toady", "today"],
  ["plz", "please"],
  ["pls", "please"],
  ["thx", "thanks"],
  ["tq", "thanks"],
  ["epdi", "eppadi"],
  ["epadi", "eppadi"],
  ["ena", "enna"],
  ["solu", "sollu"],
  ["sollunga", "sollu"],
  ["vanakam", "vanakkam"],
  ["thukam", "thookam"],
  ["thoongu", "thookam"],
  ["sokam", "sogam"],
  ["santhosam", "sandhosham"],
  ["nandri", "nanri"],
  ["iruka", "irukka"],
  ["irukingala", "irukkingala"]
]);

const tanglishPattern = /\b(vanakkam|eppadi|epdi|epadi|enna|ena|sollu|solu|irukka|iruka|irukken|irukku|nalla|nallairukku|romba|thookam|thukam|sogam|sokam|sandhosham|santhosam|nanri|nandri|illa|illai|aama|seri|sari|pannu|panna|pannalama|panra|keta|thaana|nee|naan|neenga|enaku|unaku|athu|ithu|eppo|enga|yaaru|puriyala|kodu|vaanga|ponga|saptiya|machan|vendam|venum|theriyum|theriyala|theriyatha|kathai|paatu|padam|vilaiyattu|ulagam|naadu|varthaigal|seythi|inniku|innaiku|naalaiku|nethu|kaalai|maalai|iravu)\b/i;

export function detectUserScript(text = "") {
  if (/[\u0B80-\u0BFF]/.test(text)) return "ta";
  if (tanglishPattern.test(text)) return "tanglish";
  return "en";
}

export function normalizeWord(word) {
  const cleaned = word.toLowerCase().replace(/[^a-z0-9\u0B80-\u0BFF]/g, "");
  if (!cleaned) return "";
  if (typoCorrections.has(cleaned)) return typoCorrections.get(cleaned);
  // Collapse 3+ repeated letters (e.g. "hellooo" -> "hello", "newsss" -> "newss" -> "news")
  const collapsed = cleaned.replace(/(.)\1{2,}/g, "$1$1");
  if (typoCorrections.has(collapsed)) return typoCorrections.get(collapsed);
  const singleCollapsed = cleaned.replace(/(.)\1+/g, "$1");
  if (typoCorrections.has(singleCollapsed)) return typoCorrections.get(singleCollapsed);
  return collapsed;
}

export function normalizeUserText(text = "") {
  return String(text)
    .split(/\s+/)
    .map((token) => normalizeWord(token) || token.toLowerCase())
    .filter(Boolean)
    .join(" ");
}

export function editDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > 2) return 99;

  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const temp = dp[j];
      dp[j] = a[i - 1] === b[j - 1]
        ? prev
        : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = temp;
    }
  }
  return dp[b.length];
}

export function fuzzyTokenMatch(queryToken, targetText) {
  const normalizedQuery = normalizeWord(queryToken);
  if (!normalizedQuery || normalizedQuery.length < 2) return false;
  const lowerTarget = targetText.toLowerCase();
  if (lowerTarget.includes(normalizedQuery)) return true;
  if (normalizedQuery.length < 4) return false;

  const targetWords = lowerTarget.split(/[^a-z0-9\u0B80-\u0BFF]+/).filter((w) => w.length >= 3);
  const maxDist = normalizedQuery.length >= 6 ? 2 : 1;
  return targetWords.some((word) => editDistance(normalizedQuery, word) <= maxDist);
}
