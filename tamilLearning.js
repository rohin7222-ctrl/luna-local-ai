"use strict";

const fs = require("node:fs");
const path = require("node:path");

const BASE_SEED_PHRASES = [
  { tanglish: "nee", tamil: "நீ", meaning: "you" },
  { tanglish: "naan", tamil: "நான்", meaning: "I / me" },
  { tanglish: "neenga", tamil: "நீங்கள்", meaning: "you (polite)" },
  { tanglish: "thaana", tamil: "தானா", meaning: "yourself / wasn't it you" },
  { tanglish: "pannalama", tamil: "பண்ணலாமா", meaning: "shall we do / can we play" },
  { tanglish: "keta", tamil: "கேட்ட", meaning: "asked" },
  { tanglish: "nu", tamil: "ன்னு", meaning: "that / saying" },
  { tanglish: "enaku", tamil: "எனக்கு", meaning: "to me / for me" },
  { tanglish: "unaku", tamil: "உனக்கு", meaning: "to you / for you" },
  { tanglish: "athu", tamil: "அது", meaning: "that / it" },
  { tanglish: "ithu", tamil: "இது", meaning: "this" },
  { tanglish: "yen", tamil: "ஏன்", meaning: "why" },
  { tanglish: "eppo", tamil: "எப்போ", meaning: "when" },
  { tanglish: "enga", tamil: "எங்க", meaning: "where" },
  { tanglish: "yaaru", tamil: "யாரு", meaning: "who" },
  { tanglish: "enna", tamil: "என்ன", meaning: "what" },
  { tanglish: "eppadi", tamil: "எப்படி", meaning: "how" },
  { tanglish: "puriyala", tamil: "புரியல", meaning: "don't understand" },
  { tanglish: "theriyala", tamil: "தெரியல", meaning: "don't know" },
  { tanglish: "sollu", tamil: "சொல்லு", meaning: "tell / say" },
  { tanglish: "pannu", tamil: "பண்ணு", meaning: "do / make" },
  { tanglish: "panra", tamil: "பண்ற", meaning: "doing" },
  { tanglish: "irukken", tamil: "இருக்கேன்", meaning: "I am" },
  { tanglish: "irukku", tamil: "இருக்கு", meaning: "is there / exists" },
  { tanglish: "irukka", tamil: "இருக்கா", meaning: "are you / is it" },
  { tanglish: "nalla", tamil: "நல்லா", meaning: "good / well" },
  { tanglish: "sari", tamil: "சரி", meaning: "okay / alright" },
  { tanglish: "illa", tamil: "இல்ல", meaning: "no / not" },
  { tanglish: "aama", tamil: "ஆமா", meaning: "yes" },
  { tanglish: "venum", tamil: "வேணும்", meaning: "want / need" },
  { tanglish: "vendam", tamil: "வேண்டாம்", meaning: "don't want" },
  { tanglish: "kodu", tamil: "கொடு", meaning: "give" },
  { tanglish: "vaanga", tamil: "வாங்க", meaning: "come / please come" },
  { tanglish: "ponga", tamil: "போங்க", meaning: "go / please go" },
  { tanglish: "saptiya", tamil: "சாப்டியா", meaning: "did you eat" },
  { tanglish: "vanakkam", tamil: "வணக்கம்", meaning: "hello / greetings" },
  { tanglish: "nandri", tamil: "நன்றி", meaning: "thank you" },
  { tanglish: "romba", tamil: "ரொம்ப", meaning: "very / a lot" }
];

const SEARCH_QUERIES = [
  "common spoken tamil phrases tanglish english meaning",
  "daily use tamil words in english tanglish conversation",
  "tamil slang tanglish words meaning in english"
];

function decodeHtmlEntities(text = "") {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function createTamilLearningManager(storagePath) {
  let state = loadState();
  let syncInProgress = false;

  function defaultState() {
    return {
      settings: {
        autoLearnEnabled: false
      },
      lastLearnedAt: null,
      phrases: BASE_SEED_PHRASES.map((p) => ({ ...p, source: "built-in" }))
    };
  }

  function loadState() {
    try {
      if (fs.existsSync(storagePath)) {
        const parsed = JSON.parse(fs.readFileSync(storagePath, "utf8"));
        if (parsed && typeof parsed === "object") {
          const base = defaultState();
          const savedPhrases = Array.isArray(parsed.phrases) ? parsed.phrases : base.phrases;
          return {
            settings: { ...base.settings, ...(parsed.settings || {}) },
            lastLearnedAt: parsed.lastLearnedAt || null,
            phrases: savedPhrases.length ? savedPhrases : base.phrases
          };
        }
      }
    } catch (err) {
      console.warn("Luna could not load Tamil/Tanglish learning memory, starting fresh:", err.message);
    }
    return defaultState();
  }

  function saveState() {
    fs.mkdirSync(path.dirname(storagePath), { recursive: true });
    fs.writeFileSync(storagePath, JSON.stringify(state, null, 2), "utf8");
  }

  function getStatus() {
    return {
      settings: { ...state.settings },
      lastLearnedAt: state.lastLearnedAt,
      totalPhrases: state.phrases.length,
      syncInProgress
    };
  }

  function updateSettings(next = {}) {
    if (typeof next.autoLearnEnabled === "boolean") {
      state.settings.autoLearnEnabled = next.autoLearnEnabled;
    }
    saveState();
    return getStatus();
  }

  async function fetchDuckDuckGoSnippets(query) {
    const results = [];
    try {
      const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
        signal: AbortSignal.timeout(10000)
      });
      if (res.ok) {
        const html = await res.text();
        const regex = /<a[^>]*class="result__a"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
        let match;
        while ((match = regex.exec(html)) && results.length < 5) {
          const title = decodeHtmlEntities(match[1].replace(/<[^>]+>/g, ""));
          const snippet = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ""));
          if (title && snippet) results.push({ title, snippet });
        }
      }
    } catch {
      // Offline or blocked
    }
    return results;
  }

  function extractLearnedPairs(snippets) {
    const discovered = [];
    for (const item of snippets) {
      const text = `${item.title}. ${item.snippet}`;
      // Match patterns like "word - meaning" or "word = meaning"
      const pairRegex = /\b([a-z]{2,18})\s*(?:-|–|:|=)\s*([a-zA-Z\s/]{2,32})/g;
      let match;
      while ((match = pairRegex.exec(text)) && discovered.length < 15) {
        const tanglish = match[1].toLowerCase().trim();
        const meaning = match[2].trim();
        if (tanglish.length >= 2 && meaning.length >= 2 && !/^(http|www|html|page|read|more)$/i.test(tanglish)) {
          discovered.push({ tanglish, tamil: "", meaning, source: "web-learned" });
        }
      }
    }
    return discovered;
  }

  async function runLearnSync() {
    if (syncInProgress) return { ok: false, reason: "already_running", status: getStatus() };
    syncInProgress = true;
    let addedCount = 0;
    try {
      const existing = new Set(state.phrases.map((p) => (p.tanglish || "").toLowerCase()));
      for (const query of SEARCH_QUERIES) {
        const snippets = await fetchDuckDuckGoSnippets(query);
        const pairs = extractLearnedPairs(snippets);
        for (const pair of pairs) {
          if (!existing.has(pair.tanglish)) {
            existing.add(pair.tanglish);
            state.phrases.push(pair);
            addedCount += 1;
          }
        }
      }
      if (state.phrases.length > 500) {
        state.phrases = state.phrases.slice(-500);
      }
      state.lastLearnedAt = new Date().toISOString();
      saveState();
      return { ok: true, addedCount, totalPhrases: state.phrases.length, status: getStatus() };
    } finally {
      syncInProgress = false;
    }
  }

  function buildLanguageHint(userText = "") {
    if (!userText || typeof userText !== "string") return "";
    const words = userText.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
    const wordSet = new Set(words);
    const matches = [];
    for (const entry of state.phrases) {
      const key = (entry.tanglish || "").toLowerCase();
      if (key && wordSet.has(key)) {
        matches.push(`${entry.tanglish}${entry.tamil ? ` (${entry.tamil})` : ""} = "${entry.meaning}"`);
      }
      if (matches.length >= 10) break;
    }
    if (!matches.length) return "";
    return `Tamil/Tanglish vocabulary reference to understand the user accurately: ${matches.join("; ")}.`;
  }

  return {
    getStatus,
    updateSettings,
    runLearnSync,
    buildLanguageHint
  };
}

module.exports = {
  createTamilLearningManager
};
