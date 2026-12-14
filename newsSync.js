"use strict";

const fs = require("node:fs");
const path = require("node:path");

const defaultCategories = [
  { id: "world", label: "World & Country News", query: "top world country breaking news today" },
  { id: "tech", label: "Tech News", query: "latest technology news today" },
  { id: "ai", label: "AI News", query: "latest artificial intelligence AI news today" },
  { id: "movies", label: "Movies & Cinema", query: "latest new movies cinema releases news today" },
  { id: "games", label: "Game News", query: "latest video game gaming news today" },
  { id: "anime", label: "Anime News", query: "latest anime manga news today" },
  { id: "sports", label: "Sports News", query: "latest world sports cricket football news today" }
];

const maxAgeDays = 14;
const maxItemsPerCategory = 10;
const maxArchiveItems = 2500;
const maxPriorityTopics = 12;

function defaultStore() {
  return {
    settings: {
      autoSyncEnabled: true,
      syncStart: "03:00",
      syncEnd: "06:00",
      permissionGranted: false
    },
    lastSyncAt: null,
    lastSyncDate: null,
    priorityTopics: [],
    categories: {},
    archive: []
  };
}

function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseTimeMinutes(hhmm) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm || "").trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function isWithinSyncWindow(date, syncStart, syncEnd) {
  const start = parseTimeMinutes(syncStart);
  const end = parseTimeMinutes(syncEnd);
  if (start === null || end === null) return false;
  const nowMinutes = date.getHours() * 60 + date.getMinutes();
  if (start <= end) return nowMinutes >= start && nowMinutes <= end;
  return nowMinutes >= start || nowMinutes <= end;
}

function decodeHtmlEntities(text) {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(html) {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " "));
}

function parseDuckDuckGoHtml(html) {
  const items = [];
  const titleRegex = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRegex = /<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;

  const titles = [];
  let match;
  while ((match = titleRegex.exec(html)) !== null && titles.length < 10) {
    titles.push(stripTags(match[1]));
  }

  const snippets = [];
  while ((match = snippetRegex.exec(html)) !== null && snippets.length < 10) {
    snippets.push(stripTags(match[1] || match[2] || ""));
  }

  for (let i = 0; i < titles.length; i += 1) {
    const title = titles[i];
    const snippet = snippets[i] || "";
    if (!title) continue;
    items.push({ title: title.slice(0, 140), summary: snippet.slice(0, 260) });
  }
  return items;
}

async function fetchDuckDuckGo(query) {
  const encoded = encodeURIComponent(query);
  try {
    const res = await fetch(`https://html.duckduckgo.com/html/?q=${encoded}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) LunaLocalAssistant/1.0",
        "Accept-Language": "en-US,en;q=0.9"
      },
      signal: AbortSignal.timeout(10000)
    });
    if (res.ok) {
      const html = await res.text();
      const parsed = parseDuckDuckGoHtml(html);
      if (parsed.length) return parsed;
    }
  } catch {
    // Fallback to Instant Answer API below
  }

  try {
    const apiRes = await fetch(`https://api.duckduckgo.com/?q=${encoded}&format=json&no_html=1&skip_disambig=1`, {
      signal: AbortSignal.timeout(8000)
    });
    if (apiRes.ok) {
      const data = await apiRes.json();
      const items = [];
      if (data.AbstractText) {
        items.push({ title: data.Heading || query, summary: String(data.AbstractText).slice(0, 260) });
      }
      for (const topic of (data.RelatedTopics || []).slice(0, 6)) {
        if (topic?.Text) {
          items.push({ title: query, summary: String(topic.Text).slice(0, 260) });
        }
      }
      return items;
    }
  } catch {
    return [];
  }
  return [];
}

function createNewsMemoryManager(storageFilePath) {
  let syncInProgress = false;

  function loadStore() {
    try {
      if (!fs.existsSync(storageFilePath)) return defaultStore();
      const raw = JSON.parse(fs.readFileSync(storageFilePath, "utf8"));
      const base = defaultStore();
      return {
        ...base,
        ...raw,
        settings: { ...base.settings, ...(raw.settings || {}) },
        priorityTopics: Array.isArray(raw.priorityTopics) ? raw.priorityTopics.slice(0, maxPriorityTopics) : [],
        categories: raw.categories && typeof raw.categories === "object" ? raw.categories : {},
        archive: Array.isArray(raw.archive) ? raw.archive.slice(0, maxArchiveItems) : []
      };
    } catch {
      return defaultStore();
    }
  }

  function saveStore(store) {
    fs.mkdirSync(path.dirname(storageFilePath), { recursive: true });
    fs.writeFileSync(storageFilePath, JSON.stringify(store, null, 2), "utf8");
  }

  function pruneOldEntries(store, now = new Date()) {
    const cutoff = now.getTime() - maxAgeDays * 24 * 60 * 60 * 1000;
    for (const [key, entry] of Object.entries(store.categories)) {
      if (!entry || !Array.isArray(entry.items)) {
        delete store.categories[key];
        continue;
      }
      entry.items = entry.items
        .filter((item) => {
          const ts = Date.parse(item.fetchedAt || entry.fetchedAt || 0);
          return Number.isFinite(ts) && ts >= cutoff;
        })
        .slice(0, maxItemsPerCategory);
      if (entry.items.length === 0) delete store.categories[key];
    }
  }

  function mergeIntoArchive(store, categoryLabel, items, dateStr, ts) {
    const existingIndex = new Map();
    for (let i = 0; i < store.archive.length; i += 1) {
      const key = String(store.archive[i].title || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
      if (key) existingIndex.set(key, i);
    }

    for (const item of items) {
      const key = String(item.title || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
      if (!key) continue;
      const record = {
        category: categoryLabel,
        title: String(item.title).slice(0, 140),
        summary: String(item.summary || "").slice(0, 220),
        fetchedDate: dateStr,
        fetchedAt: ts,
        hits: 0
      };
      if (existingIndex.has(key)) {
        const idx = existingIndex.get(key);
        record.hits = store.archive[idx].hits || 0;
        store.archive[idx] = record;
      } else {
        store.archive.unshift(record);
        existingIndex.set(key, 0);
      }
    }

    if (store.archive.length > maxArchiveItems) {
      store.archive.sort((a, b) => (b.hits || 0) - (a.hits || 0) || Date.parse(b.fetchedAt || 0) - Date.parse(a.fetchedAt || 0));
      store.archive = store.archive.slice(0, maxArchiveItems);
    }
  }

  function getStatus(now = new Date()) {
    const store = loadStore();
    pruneOldEntries(store, now);
    const today = localDateKey(now);
    const summary = {};
    for (const [cat, entry] of Object.entries(store.categories)) {
      summary[cat] = {
        count: entry.items?.length || 0,
        fetchedDate: entry.fetchedDate || null,
        fetchedAt: entry.fetchedAt || null
      };
    }
    return {
      settings: store.settings,
      lastSyncAt: store.lastSyncAt,
      lastSyncDate: store.lastSyncDate,
      needsSyncToday: store.lastSyncDate !== today,
      syncInProgress,
      priorityTopics: store.priorityTopics,
      archiveCount: store.archive.length,
      categories: summary
    };
  }

  function updateSettings(patch) {
    const store = loadStore();
    if (typeof patch.autoSyncEnabled === "boolean") store.settings.autoSyncEnabled = patch.autoSyncEnabled;
    if (typeof patch.permissionGranted === "boolean") store.settings.permissionGranted = patch.permissionGranted;
    if (parseTimeMinutes(patch.syncStart) !== null) store.settings.syncStart = patch.syncStart.trim();
    if (parseTimeMinutes(patch.syncEnd) !== null) store.settings.syncEnd = patch.syncEnd.trim();
    saveStore(store);
    return getStatus();
  }

  async function runSync({ delayMs = 2500, force = false } = {}) {
    if (syncInProgress) return getStatus();
    const store = loadStore();
    const now = new Date();
    const today = localDateKey(now);
    if (!force && store.lastSyncDate === today) return getStatus(now);

    syncInProgress = true;
    try {
      pruneOldEntries(store, now);
      const tasks = [];

      // First priority: topics where Luna had missing or old data
      for (const topic of store.priorityTopics) {
        tasks.push({
          id: `priority:${topic.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 32)}`,
          label: topic,
          query: `${topic} latest news today`,
          isPriority: true
        });
      }
      for (const cat of defaultCategories) {
        tasks.push({ ...cat, isPriority: false });
      }

      const completedPriority = new Set();
      for (let i = 0; i < tasks.length; i += 1) {
        const task = tasks[i];
        if (i > 0 && delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
        const results = await fetchDuckDuckGo(task.query);
        if (results.length) {
          const ts = new Date().toISOString();
          const dateStr = localDateKey(new Date());
          store.categories[task.id] = {
            label: task.label,
            fetchedAt: ts,
            fetchedDate: dateStr,
            items: results.slice(0, maxItemsPerCategory).map((item) => ({
              ...item,
              fetchedAt: ts,
              fetchedDate: dateStr
            }))
          };
          mergeIntoArchive(store, task.label, results.slice(0, maxItemsPerCategory), dateStr, ts);
          if (task.isPriority) completedPriority.add(task.label);
        }
      }

      store.priorityTopics = store.priorityTopics.filter((t) => !completedPriority.has(t));
      store.lastSyncAt = new Date().toISOString();
      store.lastSyncDate = today;
      saveStore(store);
      return getStatus();
    } finally {
      syncInProgress = false;
    }
  }

  async function queryMemory(rawQuery) {
    const { fuzzyTokenMatch, normalizeUserText } = await import("./luna-fixed/src/ai/textNormalizer.mjs");
    const store = loadStore();
    const now = new Date();
    const today = localDateKey(now);
    const normalized = normalizeUserText(rawQuery);
    const tokens = normalized.split(/\s+/).filter((t) => t.length >= 2);

    const categoryHints = {
      world: ["world", "country", "countries", "india", "global", "international", "politics", "ulagam", "naadu"],
      tech: ["tech", "technology", "gadget", "phone", "apple", "google", "microsoft", "software", "hardware"],
      ai: ["ai", "artificial", "intelligence", "openai", "gemini", "claude", "llm", "ollama", "model", "robot"],
      movies: ["movie", "movies", "cinema", "film", "trailer", "box", "office", "actor", "actress", "padam"],
      games: ["game", "games", "gaming", "ps5", "xbox", "nintendo", "pc", "esports", "gta", "minecraft"],
      anime: ["anime", "manga", "one", "piece", "naruto", "jujutsu", "solo", "leveling", "crunchyroll"],
      sports: ["sports", "cricket", "football", "ipl", "fifa", "nba", "tennis", "match", "score"]
    };

    const matchedCategories = new Set();
    for (const [catId, hints] of Object.entries(categoryHints)) {
      if (tokens.some((tok) => hints.some((h) => fuzzyTokenMatch(tok, h)))) {
        matchedCategories.add(catId);
      }
    }

    const candidates = [];
    const seenTitles = new Set();
    for (const [catId, entry] of Object.entries(store.categories)) {
      if (!entry?.items?.length) continue;
      for (const item of entry.items) {
        const textBlob = `${entry.label || catId} ${item.title} ${item.summary}`;
        let score = matchedCategories.has(catId) ? 2 : 0;
        for (const tok of tokens) {
          if (fuzzyTokenMatch(tok, textBlob)) score += 1;
        }
        if (score > 0) {
          seenTitles.add(String(item.title || "").toLowerCase());
          candidates.push({
            category: entry.label || catId,
            title: item.title,
            summary: item.summary,
            fetchedDate: item.fetchedDate || entry.fetchedDate || "unknown",
            isOld: (item.fetchedDate || entry.fetchedDate) !== today,
            source: "daily",
            score
          });
        }
      }
    }

    // Also search permanent evergreen archive so older movies/events are never forgotten
    let archiveUpdated = false;
    for (const item of store.archive) {
      const titleKey = String(item.title || "").toLowerCase();
      if (seenTitles.has(titleKey)) continue;
      const textBlob = `${item.category || ""} ${item.title} ${item.summary}`;
      let score = 0;
      for (const tok of tokens) {
        if (fuzzyTokenMatch(tok, textBlob)) score += 1.5;
      }
      if (score >= 1.5) {
        item.hits = (item.hits || 0) + 1;
        archiveUpdated = true;
        candidates.push({
          category: item.category || "Archive",
          title: item.title,
          summary: item.summary,
          fetchedDate: item.fetchedDate || "unknown",
          isOld: item.fetchedDate !== today,
          source: "archive",
          score
        });
      }
    }
    if (archiveUpdated) saveStore(store);

    candidates.sort((a, b) => b.score - a.score);
    const topMatches = candidates.slice(0, 4);
    const hasFreshMatch = topMatches.some((m) => !m.isOld);
    const hasOldOnly = topMatches.length > 0 && !hasFreshMatch;

    // Queue missing or old topics for first priority in the next sync cycle
    if ((!topMatches.length || hasOldOnly) && normalized.length >= 3) {
      const topic = normalized.slice(0, 60);
      if (!store.priorityTopics.includes(topic)) {
        store.priorityTopics.unshift(topic);
        store.priorityTopics = store.priorityTopics.slice(0, maxPriorityTopics);
        saveStore(store);
      }
    }

    return {
      matches: topMatches,
      hasFreshMatch,
      hasOldOnly,
      lastSyncDate: store.lastSyncDate,
      today
    };
  }

  return {
    getStatus,
    updateSettings,
    runSync,
    queryMemory,
    isWithinSyncWindow
  };
}

module.exports = {
  createNewsMemoryManager,
  defaultCategories,
  isWithinSyncWindow,
  parseDuckDuckGoHtml
};
