"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createNewsMemoryManager, isWithinSyncWindow } = require("../newsSync");

test("normalizes spelling mistakes and detects Tamil, Tanglish, and English", async () => {
  const { detectUserScript, fuzzyTokenMatch, normalizeUserText } = await import("../luna-fixed/src/ai/textNormalizer.mjs");

  assert.equal(normalizeUserText("teech newss and gittar"), "tech news and guitar");
  assert.equal(normalizeUserText("epdi iruka thukam varuthu"), "eppadi irukka thookam varuthu");
  assert.equal(detectUserScript("வணக்கம் எப்படி இருக்கீங்க"), "ta");
  assert.equal(detectUserScript("eppadi irukka nalla irukka"), "tanglish");
  assert.equal(detectUserScript("Hello how are you"), "en");
  assert.equal(fuzzyTokenMatch("tecnology", "Latest technology breakthroughs"), true);
});

test("checks custom sync time windows including overnight ranges", () => {
  const at4am = new Date(2026, 11, 14, 4, 15, 0);
  const at11pm = new Date(2026, 11, 14, 23, 30, 0);
  const at2pm = new Date(2026, 11, 14, 14, 0, 0);

  assert.equal(isWithinSyncWindow(at4am, "03:00", "06:00"), true);
  assert.equal(isWithinSyncWindow(at2pm, "03:00", "06:00"), false);
  assert.equal(isWithinSyncWindow(at11pm, "22:00", "02:00"), true);
});

test("news memory manager saves custom timer settings and queues missing topics as priority", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "luna-news-"));
  const storePath = path.join(tempDir, "news-memory.json");
  try {
    const manager = createNewsMemoryManager(storePath);
    const updated = manager.updateSettings({ syncStart: "04:30", syncEnd: "07:00", permissionGranted: true });
    assert.equal(updated.settings.syncStart, "04:30");
    assert.equal(updated.settings.syncEnd, "07:00");
    assert.equal(updated.settings.permissionGranted, true);

    const queryResult = await manager.queryMemory("latest anime news");
    assert.equal(queryResult.matches.length, 0);
    const afterStatus = manager.getStatus();
    assert.ok(afterStatus.priorityTopics.includes("latest anime news"));

    // Verify permanent archive preserves older movie entries even after 14+ days
    const rawStore = JSON.parse(fs.readFileSync(storePath, "utf8"));
    rawStore.archive.push({
      category: "Movies & Cinema",
      title: "Coolie Movie Release",
      summary: "Action thriller starring Rajinikanth.",
      fetchedDate: "2026-08-14",
      fetchedAt: "2026-08-14T04:00:00.000Z",
      hits: 0
    });
    fs.writeFileSync(storePath, JSON.stringify(rawStore, null, 2), "utf8");

    const archiveResult = await manager.queryMemory("tell me about Coolie movie");
    assert.equal(archiveResult.matches.length, 1);
    assert.equal(archiveResult.matches[0].source, "archive");
    assert.equal(archiveResult.matches[0].fetchedDate, "2026-08-14");
    assert.equal(archiveResult.hasOldOnly, true);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
