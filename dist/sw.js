self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

async function runScheduledNewsSync() {
  try {
    const statusRes = await fetch("./api/news/status");
    if (!statusRes.ok) return;
    const status = await statusRes.json();
    if (!status?.settings?.autoSyncEnabled || !status?.settings?.permissionGranted) return;
    if (!status.needsSyncToday) return;
    await fetch("./api/news/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force: false, delayMs: 4000 })
    });
  } catch {
    // Offline or server unreachable; will retry on next wake cycle
  }
}

self.addEventListener("periodicsync", (event) => {
  if (event.tag === "luna-daily-news-sync") {
    event.waitUntil(runScheduledNewsSync());
  }
});

self.addEventListener("sync", (event) => {
  if (event.tag === "luna-daily-news-sync") {
    event.waitUntil(runScheduledNewsSync());
  }
});
