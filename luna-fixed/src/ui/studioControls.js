import { translations } from "../i18n.mjs";

const settingsKey = "luna-studio-settings-v1";
const defaultSettings = {
  view: "3d",
  fps: 30,
  quality: "high",
  shadows: true,
  framing: "full",
  lite: false
};

function readSettings(storage) {
  try {
    const saved = JSON.parse(storage.get(settingsKey) || "{}");
    return {
      ...defaultSettings,
      view: saved.view === "chat" ? "chat" : "3d",
      fps: saved.fps === 60 ? 60 : 30,
      quality: ["low", "medium", "high"].includes(saved.quality) ? saved.quality : "high",
      shadows: saved.shadows !== false,
      framing: saved.framing === "waist" ? "waist" : "full",
      lite: saved.lite === true
    };
  } catch (error) {
    console.warn("Luna could not read saved 3D settings.", error);
    return { ...defaultSettings };
  }
}

export function initializeStudioControls(avatar, storage) {
  const root = document.querySelector(".app-shell");
  const drawer = document.querySelector("#studio-drawer");
  const settings = readSettings(storage);

  function language() {
    return document.documentElement.lang === "ta" ? "ta" : "en";
  }

  function updateStageButton() {
    const isChat = settings.view === "chat";
    const button = document.querySelector("#stage-toggle");
    button.textContent = isChat ? translations[language()].stage3d : translations[language()].stageChat;
    button.title = isChat ? translations[language()].mode3dTitle : translations[language()].modeChatTitle;
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-pressed", String(!isChat));
  }

  function saveSettings() {
    storage.set(settingsKey, JSON.stringify(settings));
  }

  function applySettings() {
    root.dataset.view = settings.view;
    document.querySelector("#fps-cap").value = String(settings.fps);
    document.querySelector("#quality-preset").value = settings.quality;
    document.querySelector("#shadows-enabled").checked = settings.shadows;
    document.querySelector("#avatar-framing").value = settings.framing;
    document.querySelector("#lite-mode").checked = settings.lite;

    avatar.setLighting("sync");
    avatar.setFpsCap(settings.fps);
    avatar.setQuality(settings.quality);
    avatar.setShadowsEnabled(settings.shadows);
    avatar.setFraming(settings.framing);
    avatar.setLiteMode(settings.lite);
    avatar.setEnabled(settings.view !== "chat");
    updateStageButton();
  }

  function changed() {
    saveSettings();
  }

  document.querySelector("#stage-toggle").addEventListener("click", () => {
    settings.view = settings.view === "3d" ? "chat" : "3d";
    root.dataset.view = settings.view;
    avatar.setEnabled(settings.view !== "chat");
    updateStageButton();
    changed();
    window.dispatchEvent(new CustomEvent("luna-view-change", { detail: { view: settings.view } }));
  });

  const toggleDrawer = (open) => {
    drawer.hidden = !open;
    document.querySelector("#studio-toggle").setAttribute("aria-expanded", String(open));
  };
  document.querySelector("#studio-toggle").addEventListener("click", () => toggleDrawer(drawer.hidden));
  document.querySelector("#studio-close").addEventListener("click", () => toggleDrawer(false));

  document.querySelector("#fps-cap").addEventListener("change", (event) => {
    settings.fps = Number(event.currentTarget.value) === 60 ? 60 : 30;
    avatar.setFpsCap(settings.fps);
    changed();
  });
  document.querySelector("#quality-preset").addEventListener("change", (event) => {
    settings.quality = event.currentTarget.value;
    avatar.setQuality(settings.quality);
    changed();
  });
  document.querySelector("#shadows-enabled").addEventListener("change", (event) => {
    settings.shadows = event.currentTarget.checked;
    avatar.setShadowsEnabled(settings.shadows);
    changed();
  });
  document.querySelector("#avatar-framing").addEventListener("change", (event) => {
    settings.framing = event.currentTarget.value === "waist" ? "waist" : "full";
    avatar.setFraming(settings.framing);
    changed();
  });
  document.querySelector("#lite-mode").addEventListener("change", (event) => {
    settings.lite = event.currentTarget.checked;
    avatar.setLiteMode(settings.lite);
    changed();
  });

  const syncStartInput = document.querySelector("#news-sync-start");
  const syncEndInput = document.querySelector("#news-sync-end");
  const autoSyncInput = document.querySelector("#news-auto-sync");
  const syncNowBtn = document.querySelector("#news-sync-now");
  const syncStatusEl = document.querySelector("#news-sync-status");

  function renderNewsStatus(status) {
    if (!status) return;
    if (syncStartInput && status.settings?.syncStart) syncStartInput.value = status.settings.syncStart;
    if (syncEndInput && status.settings?.syncEnd) syncEndInput.value = status.settings.syncEnd;
    if (autoSyncInput) autoSyncInput.checked = status.settings?.autoSyncEnabled !== false;
    if (syncStatusEl) {
      const catCount = Object.keys(status.categories || {}).length;
      const last = status.lastSyncDate ? `Last sync: ${status.lastSyncDate}` : "Not synced yet";
      const prio = status.priorityTopics?.length ? ` · ${status.priorityTopics.length} priority` : "";
      syncStatusEl.textContent = `${last} · ${catCount} topics cached${prio}`;
    }
  }

  async function saveNewsTimerSettings() {
    try {
      const res = await fetch("./api/news/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          syncStart: syncStartInput?.value || "03:00",
          syncEnd: syncEndInput?.value || "06:00",
          autoSyncEnabled: autoSyncInput ? autoSyncInput.checked : true
        })
      });
      if (res.ok) renderNewsStatus(await res.json());
    } catch {
      // Ignore when offline
    }
  }

  syncStartInput?.addEventListener("change", saveNewsTimerSettings);
  syncEndInput?.addEventListener("change", saveNewsTimerSettings);
  autoSyncInput?.addEventListener("change", saveNewsTimerSettings);
  syncNowBtn?.addEventListener("click", async () => {
    syncNowBtn.disabled = true;
    if (syncStatusEl) syncStatusEl.textContent = "Syncing DuckDuckGo news…";
    try {
      if (window.LunaAndroid?.syncNewsNative) {
        const raw = window.LunaAndroid.syncNewsNative();
        const parsed = JSON.parse(raw || "{}");
        renderNewsStatus({
          lastSyncDate: parsed.lastSyncDate,
          categories: parsed.categories || {},
          settings: {}
        });
      } else {
        const res = await fetch("./api/news/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ force: true, userApproved: true, grantPermission: true, delayMs: 1200 })
        });
        if (res.ok) renderNewsStatus(await res.json());
      }
    } catch {
      if (syncStatusEl) syncStatusEl.textContent = "Sync failed (check internet).";
    } finally {
      syncNowBtn.disabled = false;
    }
  });

  fetch("./api/news/status").then((r) => (r.ok ? r.json() : null)).then(renderNewsStatus).catch(() => {});

  const tamilAutoLearnInput = document.querySelector("#tamil-auto-learn");
  const tamilLearnNowBtn = document.querySelector("#tamil-learn-now");
  const tamilLearnStatusEl = document.querySelector("#tamil-learn-status");

  function renderTamilLearnStatus(status) {
    if (!status) return;
    if (tamilAutoLearnInput) tamilAutoLearnInput.checked = status.settings?.autoLearnEnabled === true;
    if (tamilLearnStatusEl) {
      const count = status.totalPhrases || 0;
      const last = status.lastLearnedAt ? ` · Updated ${status.lastLearnedAt.slice(0, 10)}` : "";
      tamilLearnStatusEl.textContent = `${count} Tamil/Tanglish phrases ready${last}`;
    }
  }

  tamilAutoLearnInput?.addEventListener("change", async () => {
    try {
      const res = await fetch("./api/tamil-learn/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ autoLearnEnabled: tamilAutoLearnInput.checked })
      });
      if (res.ok) renderTamilLearnStatus(await res.json());
    } catch {
      // Ignore when offline
    }
  });

  tamilLearnNowBtn?.addEventListener("click", async () => {
    tamilLearnNowBtn.disabled = true;
    if (tamilLearnStatusEl) tamilLearnStatusEl.textContent = "Searching & learning Tamil/Tanglish…";
    try {
      const res = await fetch("./api/tamil-learn/sync", { method: "POST" });
      if (res.ok) {
        const data = await res.json();
        renderTamilLearnStatus(data.status || data);
      }
    } catch {
      if (tamilLearnStatusEl) tamilLearnStatusEl.textContent = "Learning sync failed (check internet).";
    } finally {
      tamilLearnNowBtn.disabled = false;
    }
  });

  fetch("./api/tamil-learn/status").then((r) => (r.ok ? r.json() : null)).then(renderTamilLearnStatus).catch(() => {});

  const androidModelCard = document.querySelector("#android-model-card");
  const pickGgufBtn = document.querySelector("#pick-gguf-btn");
  const ggufModelStatus = document.querySelector("#gguf-model-status");

  function renderNativeModelStatus(st) {
    if (!st || !ggufModelStatus) return;
    if (st.loading) ggufModelStatus.textContent = "Loading .gguf model into memory…";
    else if (st.ready) ggufModelStatus.textContent = `Loaded: ${st.modelName}`;
    else ggufModelStatus.textContent = "No .gguf loaded. Tap above to pick from Downloads.";
  }

  if (window.LunaAndroid && androidModelCard) {
    androidModelCard.hidden = false;
    try {
      renderNativeModelStatus(JSON.parse(window.LunaAndroid.getModelStatus()));
    } catch {}
    pickGgufBtn?.addEventListener("click", () => window.LunaAndroid.pickModelFile());
    window.__lunaNativeModelStatus = (st) => {
      renderNativeModelStatus(st);
      window.dispatchEvent(new CustomEvent("luna-native-model-status", { detail: st }));
    };
  }

  const cloudKeyStorage = "luna-cloud-api-v1";
  const cloudProviderEl = document.querySelector("#cloud-provider");
  const cloudApiKeyEl = document.querySelector("#cloud-api-key");
  const cloudModelEl = document.querySelector("#cloud-model-name");
  const cloudStatusEl = document.querySelector("#cloud-api-status");

  function readCloudConfig() {
    try {
      const saved = JSON.parse(storage.get(cloudKeyStorage) || "{}");
      return {
        provider: ["local", "gemini", "openai"].includes(saved.provider) ? saved.provider : "local",
        apiKey: typeof saved.apiKey === "string" ? saved.apiKey : "",
        model: typeof saved.model === "string" ? saved.model : ""
      };
    } catch {
      return { provider: "local", apiKey: "", model: "" };
    }
  }

  function syncCloudUi(cfg) {
    if (cloudProviderEl) cloudProviderEl.value = cfg.provider;
    if (cloudApiKeyEl && cloudApiKeyEl.value !== cfg.apiKey) cloudApiKeyEl.value = cfg.apiKey;
    if (cloudModelEl) {
      cloudModelEl.placeholder = cfg.provider === "gemini" ? "gemini-2.5-flash" : cfg.provider === "openai" ? "gpt-4o-mini / llama-3.3-70b-versatile" : "Not needed for offline";
      if (cloudModelEl.value !== cfg.model) cloudModelEl.value = cfg.model;
    }
    if (cloudStatusEl) {
      if (cfg.provider !== "local" && cfg.apiKey.trim()) {
        cloudStatusEl.textContent = `Active: ${cfg.provider.toUpperCase()} API`;
      } else if (cfg.provider !== "local") {
        cloudStatusEl.textContent = "Paste an API key above to enable";
      } else {
        cloudStatusEl.textContent = "Using offline local model";
      }
    }
  }

  function saveCloudConfig() {
    const cfg = {
      provider: cloudProviderEl?.value || "local",
      apiKey: (cloudApiKeyEl?.value || "").trim(),
      model: (cloudModelEl?.value || "").trim()
    };
    storage.set(cloudKeyStorage, JSON.stringify(cfg));
    syncCloudUi(cfg);
    window.dispatchEvent(new CustomEvent("luna-cloud-api-change", { detail: cfg }));
  }

  syncCloudUi(readCloudConfig());
  cloudProviderEl?.addEventListener("change", saveCloudConfig);
  cloudApiKeyEl?.addEventListener("input", saveCloudConfig);
  cloudModelEl?.addEventListener("input", saveCloudConfig);

  applySettings();
  return {
    getOllamaBaseUrl: () => "",
    refreshLanguage: updateStageButton
  };
}
