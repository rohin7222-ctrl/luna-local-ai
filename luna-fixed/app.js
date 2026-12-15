import { lunaSystemPrompt, translations } from "./src/i18n.mjs";
import { extractStreamingReaction, parseEmotionResponse } from "./src/ai/lunaEmotionParser.mjs";
import { detectUserScript, normalizeUserText } from "./src/ai/textNormalizer.mjs";
import { extractStreamingReply, readOllamaStream } from "./src/ai/ollamaStream.mjs";
import { selectRecentMessages } from "./src/ai/chatContext.mjs";
import { rerankFacts, solveDeterministicTool } from "./src/ai/ultraReasoning.mjs";
import { initializeStudioControls } from "./src/ui/studioControls.js";

(() => {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const storageKey = "luna-chat-v1";
  const retiredMemoriesKey = "luna-memories-v1";
  const feedbackKey = "luna-feedback-v1";
  const voiceRepliesKey = "luna-voice-replies-v2";
  const aiModeKey = "luna-ai-mode-v1";
  const defaultModelName = "qwen3-luna";
  const maxAttachmentBytes = 100 * 1024 * 1024;
  const maxTotalAttachmentBytes = 100 * 1024 * 1024;
  const maxAttachmentCount = 4;
  const maxDocumentContextChars = 8000;
  const videoExtensions = new Set([".mp4", ".webm", ".mov", ".mkv", ".avi", ".m4v", ".3gp", ".ogg", ".ogv", ".wmv", ".flv"]);
  const imageTypes = new Map([
    [".jpg", "image/jpeg"], [".jpeg", "image/jpeg"],
    [".png", "image/png"], [".webp", "image/webp"],
    [".gif", "image/gif"], [".bmp", "image/bmp"],
    [".svg", "image/svg+xml"], [".avif", "image/avif"],
    [".tif", "image/tiff"], [".tiff", "image/tiff"]
  ]);
  const safeStorage = {
    get(key) {
      try { return localStorage.getItem(key); } catch (error) {
        console.warn("Luna could not read browser storage.", error);
        return null;
      }
    },
    set(key, value) {
      try { localStorage.setItem(key, value); } catch (error) {
        console.warn("Luna could not save browser storage.", error);
      }
    },
    remove(key) {
      try { localStorage.removeItem(key); } catch (error) {
        console.warn("Luna could not clear browser storage.", error);
      }
    }
  };

  let avatarInstance = null;
  const pendingAvatarCalls = [];
  function callAvatar(method, ...args) {
    if (avatarInstance) return avatarInstance[method](...args);
    pendingAvatarCalls.push([method, args]);
  }
  const animeAvatar = Object.fromEntries([
    "setMood", "setEmotion", "speakLipSync", "setTheme", "setLighting", "setFpsCap",
    "setFraming", "setQuality", "setShadowsEnabled", "setLiteMode", "setEnabled",
    "togglePartVisibility", "setOutfitColor"
  ].map((method) => [method, (...args) => callAvatar(method, ...args)]));

  safeStorage.remove(retiredMemoriesKey);

  const state = {
    language: safeStorage.get("luna-language") === "ta" ? "ta" : "en",
    messages: loadMessages(),
    feedback: loadFeedback(),
    controller: null,
    modelReady: false,
    models: [],
    ollamaOnline: false,
    selectedModel: safeStorage.get("luna-model") || defaultModelName,
    pendingAttachments: [],
    theme: safeStorage.get("luna-theme") === "light" ? "light" : "dark",
    aiMode: ["auto", "lite", "medium", "high"].includes(safeStorage.get(aiModeKey)) ? safeStorage.get(aiModeKey) : "auto",
    preferredReplyScript: null,
    voiceReplies: safeStorage.get(voiceRepliesKey) !== "false",
    recording: null,
    requestingMicrophone: false,
    transcribing: false
  };
  const studio = initializeStudioControls(animeAvatar, safeStorage, () => checkModel());

  function ollamaApiUrl(pathname) {
    const baseUrl = studio.getOllamaBaseUrl();
    if (baseUrl) return `${baseUrl}${pathname}`;
    if (window.Capacitor?.isNativePlatform?.()) return `http://127.0.0.1:11434${pathname}`;
    return pathname;
  }

  function loadFeedback() {
    try {
      const saved = JSON.parse(safeStorage.get(feedbackKey) || "{}");
      return {
        helpful: Number.isSafeInteger(saved.helpful) && saved.helpful > 0 ? saved.helpful : 0,
        needsWork: Number.isSafeInteger(saved.needsWork) && saved.needsWork > 0 ? saved.needsWork : 0
      };
    } catch (error) {
      console.warn("Luna found invalid saved feedback and will start with fresh feedback counts.", error);
      return { helpful: 0, needsWork: 0 };
    }
  }

  function loadMessages() {
    try {
      const saved = JSON.parse(safeStorage.get(storageKey) || "[]");
      if (!Array.isArray(saved)) return [];
      const validMessages = saved.filter((message) =>
        message && ["user", "assistant"].includes(message.role) &&
        typeof message.content === "string"
      );
      const messages = [];
      for (const message of validMessages) {
        if (message.localOnly) {
          if (messages[messages.length - 1]?.role === "user") messages.pop();
          continue;
        }
        messages.push({
          ...message,
          attachments: Array.isArray(message.attachments)
            ? message.attachments.filter((name) => typeof name === "string").slice(0, maxAttachmentCount)
            : []
        });
      }
      if (messages[messages.length - 1]?.role === "assistant" && !messages[messages.length - 1].content.trim()) {
        messages.pop();
      }
      if (messages[messages.length - 1]?.role === "user") messages.pop();
      return messages;
    } catch (error) {
      console.warn("Luna found invalid saved chat history and will start a new conversation.", error);
      return [];
    }
  }

  function saveMessages() {
    const savedMessages = state.messages.map(({ imageData, ...message }) => message);
    safeStorage.set(storageKey, JSON.stringify(savedMessages));
  }

  function getFileKind(file) {
    const dotIndex = file.name.lastIndexOf(".");
    const extension = dotIndex >= 0 ? file.name.slice(dotIndex).toLowerCase() : "";
    if (file.type?.startsWith("image/") || imageTypes.has(extension)) {
      return { kind: "image", mimeType: file.type || imageTypes.get(extension) || "image/png" };
    }
    if (file.type?.startsWith("video/") || videoExtensions.has(extension)) {
      return { kind: "video", mimeType: file.type || "video/mp4" };
    }
    return { kind: "document" };
  }

  function renderPendingAttachments() {
    const tray = $("#attachment-tray");
    tray.hidden = state.pendingAttachments.length === 0;
    tray.replaceChildren(...state.pendingAttachments.map((file, index) => {
      const chip = document.createElement("span");
      chip.className = "attachment-chip";
      const name = document.createElement("span");
      name.className = "attachment-chip-name";
      name.textContent = file.name;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "attachment-remove";
      remove.dataset.removeAttachment = String(index);
      remove.setAttribute("aria-label", `${translations[state.language].removeAttachment}: ${file.name}`);
      remove.textContent = "×";
      chip.append(name, remove);
      return chip;
    }));
  }

  function saveFeedback() {
    safeStorage.set(feedbackKey, JSON.stringify(state.feedback));
  }

  function setStatus(kind, text) {
    $("#connection-label").textContent = text;
    $("#connection-dot").className = `connection-dot${kind === "online" ? " is-online" : kind === "error" ? " is-error" : ""}`;
  }

  function updateModelStatus() {
    const t = translations[state.language];
    if (!state.ollamaOnline) setStatus("error", t.offline);
    else if (!state.models.length) setStatus("error", t.missingModel);
    else if (state.modelReady) setStatus("online", t.online);
    else setStatus("error", t.missingModel);
  }

  function isVisionOnlyModel(name) {
    return /^(moondream|bakllava)(:|$)/i.test(name || "");
  }

  function renderModelOptions() {
    const select = $("#model-select");
    const t = translations[state.language];
    if (!state.models.length) {
      if (select) {
        const option = document.createElement("option");
        option.textContent = t.noModels;
        select.replaceChildren(option);
        select.disabled = true;
      }
      return;
    }

    if (!state.models.some((model) => model.name === state.selectedModel) || isVisionOnlyModel(state.selectedModel)) {
      const preferred = state.models.find((model) => model.name.split(":")[0] === defaultModelName)
        || state.models.find((model) => !isVisionOnlyModel(model.name));
      state.selectedModel = (preferred || state.models[0]).name;
      safeStorage.set("luna-model", state.selectedModel);
    }

    if (!select) return;

    select.replaceChildren(...state.models.map((model) => {
      const option = document.createElement("option");
      const size = Number.isFinite(model.size) && model.size > 0
        ? ` · ${(model.size / 1e9).toFixed(1)} GB`
        : "";
      option.value = model.name;
      option.textContent = `${model.name}${size}`;
      return option;
    }));
    select.value = state.selectedModel;
    select.disabled = Boolean(state.controller);
  }

  function getCloudApiConfig() {
    try {
      const saved = JSON.parse(safeStorage.get("luna-cloud-api-v1") || "{}");
      if (saved.provider && saved.provider !== "local" && typeof saved.apiKey === "string" && saved.apiKey.trim()) {
        return {
          provider: saved.provider,
          apiKey: saved.apiKey.trim(),
          model: typeof saved.model === "string" ? saved.model.trim() : ""
        };
      }
    } catch {}
    return null;
  }

  async function callCloudApi(cloudCfg, history, maxTokens, temperature, signal) {
    const systemMsg = history.find((m) => m.role === "system")?.content || "";
    const chatTurns = history.filter((m) => m.role !== "system");
    if (cloudCfg.provider === "gemini") {
      const modelId = cloudCfg.model || "gemini-2.5-flash";
      const contents = chatTurns.map((m) => {
        const parts = [{ text: m.content || "" }];
        if (Array.isArray(m.images)) {
          for (const b64 of m.images) {
            parts.push({ inlineData: { mimeType: "image/jpeg", data: b64 } });
          }
        }
        return { role: m.role === "assistant" ? "model" : "user", parts };
      });
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(cloudCfg.apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify({
            systemInstruction: systemMsg ? { parts: [{ text: systemMsg }] } : undefined,
            contents,
            generationConfig: {
              maxOutputTokens: Math.max(200, maxTokens),
              temperature,
              responseMimeType: "application/json"
            }
          })
        }
      );
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`Gemini API HTTP ${res.status}${errText ? `: ${errText.slice(0, 120)}` : ""}`);
      }
      const data = await res.json();
      return data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
    }

    const key = cloudCfg.apiKey;
    const isGroq = key.startsWith("gsk_");
    const isOpenRouter = key.startsWith("sk-or-");
    const endpoint = isGroq
      ? "https://api.groq.com/openai/v1/chat/completions"
      : isOpenRouter
        ? "https://openrouter.ai/api/v1/chat/completions"
        : "https://api.openai.com/v1/chat/completions";
    const defaultModel = isGroq ? "llama-3.3-70b-versatile" : isOpenRouter ? "openai/gpt-4o-mini" : "gpt-4o-mini";
    const messages = history.map((m) => {
      if (Array.isArray(m.images) && m.images.length) {
        return {
          role: m.role,
          content: [
            { type: "text", text: m.content || "" },
            ...m.images.map((b64) => ({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${b64}` } }))
          ]
        };
      }
      return { role: m.role, content: m.content };
    });
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`
      },
      signal,
      body: JSON.stringify({
        model: cloudCfg.model || defaultModel,
        messages,
        max_tokens: Math.max(200, maxTokens),
        temperature
      })
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`API HTTP ${res.status}${errText ? `: ${errText.slice(0, 120)}` : ""}`);
    }
    const data = await res.json();
    return data?.choices?.[0]?.message?.content || "";
  }

  async function checkModel() {
    if (document.hidden) return;
    const cloudCfg = getCloudApiConfig();
    if (cloudCfg) {
      state.models = [{ name: `${cloudCfg.provider}:${cloudCfg.model || "api"}`, size: 0 }];
      state.selectedModel = state.models[0].name;
      state.ollamaOnline = true;
      state.modelReady = true;
      renderModelOptions();
      setStatus("online", `${cloudCfg.provider.toUpperCase()} API ready`);
      return;
    }
    if (window.LunaAndroid?.getModelStatus) {
      try {
        const nativeSt = JSON.parse(window.LunaAndroid.getModelStatus());
        if (nativeSt.ready) {
          state.models = [{ name: nativeSt.modelName || defaultModelName, size: 0 }];
          state.selectedModel = state.models[0].name;
          state.ollamaOnline = true;
          state.modelReady = true;
          renderModelOptions();
          updateModelStatus();
          return;
        }
        if (nativeSt.loading) {
          setStatus("checking", translations[state.language].checking);
          return;
        }
        setStatus("error", state.language === "ta" ? "Settings-இல் .gguf model தேர்வு செய்" : "Pick .gguf in Settings");
        return;
      } catch {}
    }
    setStatus("checking", translations[state.language].checking);
    try {
      const response = await fetch(ollamaApiUrl("/api/tags"), { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}.`);
      const data = await response.json();
      state.models = (Array.isArray(data.models) ? data.models : [])
        .filter((model) => model && typeof model.name === "string")
        .sort((left, right) => {
          const leftSize = Number.isFinite(left.size) ? left.size : Number.MAX_SAFE_INTEGER;
          const rightSize = Number.isFinite(right.size) ? right.size : Number.MAX_SAFE_INTEGER;
          return leftSize - rightSize || left.name.localeCompare(right.name);
        });
      state.ollamaOnline = true;
      renderModelOptions();
      state.modelReady = state.models.some((model) => model.name === state.selectedModel);
      updateModelStatus();
    } catch (error) {
      state.ollamaOnline = false;
      state.modelReady = false;
      renderModelOptions();
      updateModelStatus();
      if (error.name !== "AbortError" && error.name !== "TimeoutError") {
        console.info("Luna could not reach the local Ollama service.", error.message);
      }
    }
  }

  function renderMessage(message, index) {
    const row = document.createElement("article");
    row.className = `message ${message.role}`;
    row.dataset.index = String(index);

    if (message.role === "assistant") {
      const avatar = document.createElement("span");
      avatar.className = "message-avatar";
      avatar.setAttribute("aria-hidden", "true");
      avatar.innerHTML = `<svg viewBox="0 0 24 24" fill="none"><path d="M14.8 4.6a7.4 7.4 0 1 0 4.6 13.2A6.2 6.2 0 0 1 14.8 4.6Z" fill="currentColor" opacity="0.9"/><path d="M17.5 4.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z" fill="currentColor"/></svg>`;
      row.append(avatar);
    }

    const body = document.createElement("div");
    body.className = "message-body";
    const label = document.createElement("span");
    label.className = "message-label";
    label.textContent = translations[state.language][message.role];
    const text = document.createElement("div");
    text.className = "message-text";
    if (message.role === "assistant" && !message.content) {
      row.classList.add("is-thinking");
      const indicator = document.createElement("span");
      indicator.className = "thinking-indicator";
      indicator.setAttribute("aria-label", state.language === "ta" ? "லூனா சிந்திக்கிறாள்" : "Luna is thinking");
      const dots = document.createElement("span");
      dots.className = "thinking-dots";
      dots.innerHTML = "<span></span><span></span><span></span>";
      const labelEl = document.createElement("span");
      labelEl.className = "thinking-text";
      labelEl.textContent = state.language === "ta" ? "சிந்திக்கிறேன்…" : "Thinking…";
      indicator.append(dots, labelEl);
      text.append(indicator);
    } else {
      text.textContent = message.content;
    }
    body.append(label, text);
    if (message.role === "user" && message.attachments?.length) {
      const attachmentList = document.createElement("div");
      attachmentList.className = "message-attachments";
      for (const fileName of message.attachments) {
        const chip = document.createElement("span");
        chip.className = "attachment-chip attachment-chip-name";
        chip.textContent = fileName;
        attachmentList.append(chip);
      }
      body.append(attachmentList);
    }
    if (message.attachmentNotice) {
      const notice = document.createElement("span");
      notice.className = "attachment-notice";
      notice.textContent = message.attachmentNotice;
      body.append(notice);
    }
    if (message.role === "assistant" && message.content && !message.localOnly) {
      const actions = document.createElement("div");
      actions.className = "message-actions";
      for (const [rating, key] of [["helpful", "helpful"], ["needsWork", "needsWork"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "feedback-button";
        button.dataset.feedback = rating;
        button.setAttribute("aria-pressed", String(message.feedback === rating));
        button.textContent = translations[state.language][key];
        actions.append(button);
      }
      if (getLocalSpeechVoice(state.language)) {
        const listen = document.createElement("button");
        listen.type = "button";
        listen.className = "feedback-button voice-message-button";
        listen.dataset.speak = String(index);
        listen.setAttribute("aria-label", translations[state.language].listen);
        listen.title = translations[state.language].listen;
        listen.textContent = translations[state.language].listen;
        actions.append(listen);
      }
      if (index === state.messages.length - 1) {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "feedback-button retry-button";
        retry.dataset.retry = "";
        retry.textContent = translations[state.language].tryAgain;
        actions.append(retry);
      }
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "feedback-button copy-button";
      copyBtn.dataset.copy = String(index);
      copyBtn.textContent = state.language === "ta" ? "நகலெடு" : "Copy";
      actions.append(copyBtn);
      body.append(actions);
    }
    row.append(body);
    return row;
  }

  function renderMessages() {
    const list = $("#messages");
    const welcome = $("#welcome");
    welcome.hidden = state.messages.length > 0;
    list.replaceChildren(...state.messages.map(renderMessage));
    scrollConversationToBottom();
  }

  function scrollConversationToBottom() {
    const conversation = $(".conversation");
    conversation.scrollTop = conversation.scrollHeight;
  }

  function applyLanguage(language) {
    const nextLanguage = language === "ta" ? "ta" : "en";
    if (state.language !== nextLanguage) stopOfflineDictation();
    state.language = nextLanguage;
    safeStorage.set("luna-language", state.language);
    document.documentElement.lang = state.language;

    for (const element of document.querySelectorAll("[data-i18n]")) {
      const value = translations[state.language][element.dataset.i18n];
      if (typeof value !== "string") continue;
      if (element.id === "welcome-title") element.innerHTML = value;
      else element.textContent = value;
    }
    for (const element of document.querySelectorAll("[data-i18n-placeholder]")) {
      element.placeholder = translations[state.language][element.dataset.i18nPlaceholder];
    }
    $("#message-input").placeholder = translations[state.language].messagePlaceholder;
    $("#attach-button").setAttribute("aria-label", translations[state.language].attachFiles);
    $("#attach-button").title = translations[state.language].attachFiles;
    for (const button of document.querySelectorAll(".language-button")) {
      const active = button.dataset.language === state.language;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    for (const button of document.querySelectorAll(".suggestion")) {
      button.dataset.prompt = button.dataset[`prompt${state.language === "ta" ? "Ta" : "En"}`];
    }
    renderMessages();
    renderModelOptions();
    updateModelStatus();
    updateVoiceControls();
    studio.refreshLanguage();
  }

  async function loadAnimeCompanion() {
    try {
      const { animeAvatar: avatar, initializeAnimeCompanion } = await import("./src/avatar/index.js");
      avatarInstance = avatar;
      for (const [method, args] of pendingAvatarCalls.splice(0)) avatarInstance[method](...args);
      await initializeAnimeCompanion();
    } catch (error) {
      console.error("Luna's 3D companion could not be loaded; chat remains available.", error);
      $("#avatar-status").textContent = "3D unavailable · chat still works";
    }
  }

  function setComposerBusy(busy) {
    $("#send-button").hidden = busy;
    $("#stop-button").hidden = !busy;
    $("#message-input").disabled = busy;
    $("#attach-button").disabled = busy;
    $("#photo-input").disabled = busy;
    $("#video-input").disabled = busy;
    $("#file-input").disabled = busy;
    if ($("#ai-mode-button")) $("#ai-mode-button").disabled = busy;
    $("#voice-input-button").disabled = busy || state.requestingMicrophone || state.transcribing;
    $("#voice-replies-button").disabled = busy;
    if ($("#model-select")) $("#model-select").disabled = busy || !state.models.length;
    updateVoiceControls();
  }

  function showError(message) {
    const banner = $("#error-banner");
    banner.textContent = message;
    banner.hidden = false;
  }

  function buildFeedbackContext() {
    const context = [];
    if (state.feedback.helpful || state.feedback.needsWork) {
      context.push(
        `The user marked ${state.feedback.helpful} previous replies helpful and ${state.feedback.needsWork} as needing improvement. Adapt future replies to be useful, relevant, and clear.`
      );
    }
    return context.join("\n\n");
  }

  function recordFeedback(index, rating) {
    const message = state.messages[index];
    if (!message || message.role !== "assistant" || message.feedback === rating) return;
    if (message.feedback) state.feedback[message.feedback] = Math.max(0, state.feedback[message.feedback] - 1);
    message.feedback = rating;
    state.feedback[rating] += 1;
    saveFeedback();
    saveMessages();
    renderMessages();
    $("#sr-status").textContent = translations[state.language].feedbackRecorded;
  }

  function retryLatest(index) {
    if (state.controller || index !== state.messages.length - 1) return;
    const answer = state.messages[index];
    const question = state.messages[index - 1];
    if (answer?.role !== "assistant" || question?.role !== "user") return;
    state.messages.pop();
    saveMessages();
    renderMessages();
    sendMessage(question.content, true);
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error(translations[state.language].readFileFailed(file.name)));
      reader.onload = () => {
        if (typeof reader.result !== "string") {
          reject(new Error(translations[state.language].readFileFailed(file.name)));
          return;
        }
        const separator = reader.result.indexOf(",");
        if (separator < 0) {
          reject(new Error(translations[state.language].readFileFailed(file.name)));
          return;
        }
        resolve(reader.result.slice(separator + 1));
      };
      reader.readAsDataURL(file);
    });
  }

  async function extractDocumentText(file, signal) {
    const data = await readFileAsBase64(file);
    const response = await fetch("./api/extract", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      signal,
      body: JSON.stringify({ name: file.name, data })
    });
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error(`Could not read ${file.name}.`);
    }
    if (!response.ok) throw new Error(result.error || `Could not read ${file.name}.`);
    return result;
  }

  async function normalizeImageToBase64(file, mimeType) {
    if (mimeType === "image/png" || mimeType === "image/jpeg" || mimeType === "image/webp") {
      return readFileAsBase64(file);
    }
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error(translations[state.language].readFileFailed(file.name)));
        image.src = url;
      });
      const maxDim = 1024;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round((img.naturalWidth || 512) * scale));
      canvas.height = Math.max(1, Math.round((img.naturalHeight || 512) * scale));
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
      return dataUrl.slice(dataUrl.indexOf(",") + 1);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function extractVideoFramesAndMeta(file) {
    const url = URL.createObjectURL(file);
    try {
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.preload = "auto";
      video.src = url;
      await new Promise((resolve, reject) => {
        video.onloadedmetadata = resolve;
        video.onerror = () => reject(new Error(`Could not decode video ${file.name}.`));
      });
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const width = video.videoWidth || 640;
      const height = video.videoHeight || 360;
      const frames = [];
      const seekPoints = duration > 0.6 ? [duration * 0.15, duration * 0.5, duration * 0.85] : [0];
      const canvas = document.createElement("canvas");
      const targetWidth = Math.min(640, width);
      canvas.width = Math.max(1, targetWidth);
      canvas.height = Math.max(1, Math.round(height * (targetWidth / width)));
      const ctx = canvas.getContext("2d");

      for (const time of seekPoints) {
        await new Promise((resolve) => {
          const done = () => resolve();
          video.onseeked = done;
          video.onerror = done;
          video.currentTime = Math.min(Math.max(0, time), Math.max(0, duration - 0.05));
        });
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
        frames.push(dataUrl.slice(dataUrl.indexOf(",") + 1));
      }
      const meta = `Video file: ${file.name} (${Math.round(file.size / 1024)} KB, ${width}x${height}, duration: ${duration.toFixed(1)}s, ${frames.length} key frames captured)`;
      return { frames, meta };
    } catch {
      return {
        frames: [],
        meta: `Video file: ${file.name} (${Math.round(file.size / 1024)} KB, type: ${file.type || "video"}). Browser could not decode frames.`
      };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function collectAttachments(files, signal) {
    const images = [];
    const documentParts = [];
    let documentTruncated = false;
    let hasPhoto = false;
    for (const file of files) {
      const fileKind = getFileKind(file);
      if (fileKind.kind === "image") {
        hasPhoto = true;
        images.push(await normalizeImageToBase64(file, fileKind.mimeType));
      } else if (fileKind.kind === "video") {
        const videoData = await extractVideoFramesAndMeta(file);
        images.push(...videoData.frames);
        documentParts.push(videoData.meta);
      } else {
        const document = await extractDocumentText(file, signal);
        documentParts.push(`File: ${file.name}\n${document.text}`);
        documentTruncated ||= document.truncated === true;
      }
    }

    let attachmentContext = documentParts.join("\n\n");
    if (attachmentContext.length > maxDocumentContextChars) {
      attachmentContext = attachmentContext.slice(0, maxDocumentContextChars);
      documentTruncated = true;
    }
    return { images, hasPhoto, attachmentContext, documentTruncated };
  }

  async function sendMessage(rawText, reuseLastUser = false) {
    const pendingFiles = reuseLastUser ? [] : [...state.pendingAttachments];
    const content = rawText.trim() || (pendingFiles.length ? translations[state.language].attachmentPrompt : "");
    if ((!content && !pendingFiles.length) || state.controller) return;

    stopOfflineDictation();
    stopSpeaking();
    $("#error-banner").hidden = true;
    setVoiceStatus("");
    let userMessage;
    if (!reuseLastUser) {
      $("#message-input").value = "";
      resizeInput();
      userMessage = {
        role: "user",
        content,
        attachments: pendingFiles.map((file) => file.name)
      };
      state.messages.push(userMessage);
    } else {
      userMessage = state.messages[state.messages.length - 1];
      if (userMessage?.role !== "user") return;
    }
    const assistantMessage = { role: "assistant", content: "" };
    state.messages.push(assistantMessage);
    saveMessages();
    renderMessages();
    setComposerBusy(true);
    animeAvatar.setMood("Thinking", { loop: true });

    const controller = new AbortController();
    state.controller = controller;
    try {
      if (pendingFiles.length && state.messages.length) {
        const attachments = await collectAttachments(pendingFiles, controller.signal);
        userMessage.imageData = attachments.images;
        userMessage.hasPhoto = attachments.hasPhoto;
        userMessage.attachmentContext = attachments.attachmentContext;
        if (attachments.documentTruncated) userMessage.attachmentNotice = translations[state.language].textTruncated;
        for (const oldMessage of state.messages) {
          if (oldMessage !== userMessage) delete oldMessage.imageData;
        }
        state.pendingAttachments = [];
        renderPendingAttachments();
        saveMessages();
        renderMessages();
      }

      const conversationMessages = selectRecentMessages(state.messages.slice(0, -1));
      const hasImages = conversationMessages.some((message) => message.imageData?.length);
      const hasPhoto = conversationMessages.some((message) => message.hasPhoto);
      const visionModel = hasImages
        ? state.models.find((model) =>
          (Array.isArray(model.capabilities) && model.capabilities.includes("vision")) ||
          /moondream|llava|bakllava|minicpm-v|qwen.*vl|llama.*vision|gemma3|pixtral|vision/i.test(model.name)
        )
        : null;
      if (hasImages && !visionModel && hasPhoto) throw new Error(translations[state.language].visionUnavailable);

      const history = conversationMessages.map((message) => {
        const modelMessage = { role: message.role, content: message.content };
        if (message.attachmentContext) {
          modelMessage.content += `\n\nAttached document/media content:\n${message.attachmentContext}`;
        }
        if (message.imageData?.length && visionModel) modelMessage.images = message.imageData;
        return modelMessage;
      });
      const feedbackContext = buildFeedbackContext();
      const detectedScript = detectUserScript(userMessage.content);
      const normalizedQuery = normalizeUserText(userMessage.content);
      const needsNewsContext = /\b(news|seythi|world|country|tech|ai|movie|movies|cinema|film|trailer|padam|game|games|anime|sports|cricket|football|latest|today|update|2025|2026|happened|score)\b/i.test(normalizedQuery);
      let newsContextBlock = "";
      if (needsNewsContext && !hasImages) {
        try {
          const newsRes = await fetch("./api/news/query", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ query: normalizedQuery }),
            signal: controller.signal
          });
          if (newsRes.ok) {
            const newsData = await newsRes.json();
            if (newsData.matches?.length) {
              const topMatches = rerankFacts(normalizedQuery, newsData.matches, 3);
              const lines = topMatches.map((m) =>
                `- [${m.category} | ${m.fetchedDate}${m.isOld ? " OLD DATA" : " TODAY"}] ${m.title}: ${m.summary}`
              );
              newsContextBlock = newsData.hasOldOnly
                ? `Local news memory (ONLY OLD DATA available — honestly tell the user this is old data from ${topMatches[0].fetchedDate}):\n${lines.join("\n")}`
                : `Local news memory:\n${lines.join("\n")}`;
            } else {
              newsContextBlock = "No stored news found for this topic yet. Honestly admit you do not have fresh news for it yet and say it is queued for the next sync.";
            }
          }
        } catch {
          // Offline / unavailable; continue normally
        }
      }

      const wantsTamil = /\b(speak in tamil|reply in tamil|talk in tamil|speak tamil|tamil la pesu|tamil la sollu|tamil pls|in tamil)\b|தமிழில்\s*பேசு|தமிழ்ல/i.test(normalizedQuery);
      const wantsTanglish = /\b(speak in tanglish|reply in tanglish|talk in tanglish|speak tanglish|tanglish la pesu|tanglish la sollu|in tanglish)\b/i.test(normalizedQuery);
      const wantsEnglish = /\b(speak in english|reply in english|talk in english|speak english|in english|english la pesu)\b/i.test(normalizedQuery);
      if (wantsTamil) state.preferredReplyScript = "ta";
      else if (wantsTanglish) state.preferredReplyScript = "tanglish";
      else if (wantsEnglish) state.preferredReplyScript = "en";

      const replyInTamil = wantsTamil || detectedScript === "ta" || (!wantsEnglish && !wantsTanglish && state.language === "ta");
      const replyInTanglish = !replyInTamil && (wantsTanglish || detectedScript === "tanglish" || (state.preferredReplyScript === "tanglish" && detectedScript !== "en"));

      let tamilHint = "";
      if (replyInTanglish || replyInTamil || detectedScript === "tanglish") {
        try {
          const hintRes = await fetch("./api/tamil-learn/hint", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: userMessage.content }),
            signal: controller.signal
          });
          if (hintRes.ok) {
            const hintData = await hintRes.json();
            if (hintData?.hint) tamilHint = hintData.hint;
          }
        } catch {
          // Offline or unavailable; continue normally
        }
      }
      const languageContext = replyInTamil
        ? "CRITICAL: Reply ONLY in simple, clear, everyday spoken Tamil script (தமிழ்). Use short, natural words like: \"வணக்கம்! நான் நல்லா இருக்கேன், நீங்க எப்படி இருக்கீங்க?\" Never invent weird or difficult words."
        : replyInTanglish
          ? "Reply ONLY in natural friendly Tanglish (Romanized Tamil)."
          : "Reply in natural English.";
      const typoHint = [
        normalizedQuery && normalizedQuery !== userMessage.content.toLowerCase()
          ? `Interpreted user intent (with typos corrected): "${normalizedQuery}".`
          : "",
        tamilHint
      ].filter(Boolean).join("\n");
      const chatFallback = state.models.find((candidate) => candidate.name.split(":")[0] === defaultModelName)
        || state.models.find((candidate) => !isVisionOnlyModel(candidate.name));
      const selectedCandidate = state.models.find((candidate) => candidate.name === state.selectedModel);
      const hasDocuments = history.some((m) => m.role === "user" && m.content.includes("Attached document/media content:"));

      // Auto-switch handoff: if visionModel is vision-only and user needs Tamil/Tanglish or mixed docs,
      // analyze visual frames with visionModel first, then hand off to chat model (qwen3-luna).
      let activeVisionModel = visionModel;
      if (visionModel && chatFallback && isVisionOnlyModel(visionModel.name) && (replyInTamil || replyInTanglish || hasDocuments)) {
        const visionPrompt = history.filter((m) => Array.isArray(m.images) && m.images.length).slice(-1).map((m) => ({
          role: "user",
          content: "Describe all key details, text, objects, people, and actions visible in these images concisely.",
          images: m.images
        }));
        if (visionPrompt.length) {
          try {
            const vRes = await fetch(ollamaApiUrl("/api/chat"), {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: controller.signal,
              body: JSON.stringify({
                model: visionModel.name,
                messages: visionPrompt,
                stream: false,
                options: { num_predict: 140, temperature: 0.3 }
              })
            });
            if (vRes.ok) {
              const vJson = await vRes.json();
              const visualDesc = (vJson?.message?.content || "").trim();
              if (visualDesc) {
                for (const m of history) {
                  if (Array.isArray(m.images) && m.images.length) {
                    m.content += `\n\n[Visual analysis of attached media: ${visualDesc}]`;
                    delete m.images;
                  }
                }
                activeVisionModel = null;
              }
            }
          } catch {
            // Fall back to direct visionModel response
          }
        }
      }

      const toolResult = solveDeterministicTool(userMessage.content);
      const latestTurn = history[history.length - 1];
      if (toolResult && latestTurn?.role === "user") {
        latestTurn.content += `\n\n[${toolResult.fact} — use this exact verified result in your reply.]`;
      }
      if (tamilHint && latestTurn?.role === "user") {
        latestTurn.content += `\n\n[${tamilHint}]`;
      }

      const systemContext = activeVisionModel
        ? [
          "You are Luna, a warm, witty young woman talking like a close friend. Describe or answer about the attached image clearly in 1-2 natural sentences.",
          languageContext
        ].join("\n")
        : [
          lunaSystemPrompt,
          languageContext,
          typoHint,
          newsContextBlock,
          feedbackContext
        ].filter(Boolean).join("\n");
      const model = activeVisionModel || (selectedCandidate && !isVisionOnlyModel(selectedCandidate.name) ? selectedCandidate : chatFallback) || selectedCandidate;
      history.unshift({ role: "system", content: systemContext });
      const effectiveAiMode = resolveAiMode(userMessage.content, Boolean(activeVisionModel), hasDocuments);
      const basePredict = effectiveAiMode === "high" ? 240 : effectiveAiMode === "medium" ? 140 : 88;
      const requestBody = {
        model: model ? model.name : state.selectedModel,
        messages: history,
        stream: true,
        think: false,
        keep_alive: "30m",
        options: {
          num_ctx: getContextSize(history, model, Boolean(activeVisionModel) || hasDocuments || Boolean(newsContextBlock), effectiveAiMode),
          num_predict: Boolean(activeVisionModel) || hasDocuments ? Math.max(160, basePredict) : (replyInTamil ? Math.max(150, basePredict) : basePredict),
          temperature: replyInTamil ? 0.55 : 0.82,
          top_k: replyInTamil ? 20 : 40,
          top_p: replyInTamil ? 0.85 : 0.9,
          repeat_penalty: replyInTamil ? 1.06 : 1.18,
          repeat_last_n: 128
        }
      };
      if (!activeVisionModel) requestBody.format = "json";
      const assistantIndex = state.messages.length - 1;
      const assistantText = $("#messages").querySelector(`[data-index="${assistantIndex}"] .message-text`);
      const speaker = state.voiceReplies ? createStreamingSpeaker(state.language) : null;
      let rawResponse = "";
      let pendingReplyFrame = 0;
      let appliedLiveReaction = "";
      const syncStudioUi = (emotion, gesture) => {
        const animSelect = $("#animation-select");
        if (animSelect && gesture) animSelect.value = gesture;
        document.querySelectorAll("[data-emotion]").forEach((item) => {
          item.setAttribute("aria-pressed", String(item.dataset.emotion === emotion));
        });
      };
      const handleStreamToken = (token) => {
        rawResponse += token;
        if (pendingReplyFrame) return;
        pendingReplyFrame = requestAnimationFrame(() => {
          pendingReplyFrame = 0;
          const partialReply = streamPlainText
            ? rawResponse.replace(/<think\b[^>]*>[\s\S]*?(?:<\/think>|$)/gi, "").trimStart()
            : extractStreamingReply(rawResponse);
          const liveReaction = extractStreamingReaction(rawResponse, userMessage.content);
          if (liveReaction) {
            const key = `${liveReaction.emotion}:${liveReaction.gesture}`;
            if (key !== appliedLiveReaction) {
              appliedLiveReaction = key;
              animeAvatar.setEmotion(liveReaction.emotion, 0.72);
              animeAvatar.setMood(liveReaction.gesture);
              syncStudioUi(liveReaction.emotion, liveReaction.gesture);
            }
          }
          if (partialReply && partialReply !== assistantText.textContent) {
            assistantText.closest(".message")?.classList.remove("is-thinking");
            assistantText.textContent = partialReply;
            scrollConversationToBottom();
          }
          if (speaker && partialReply) speaker.feed(partialReply, appliedLiveReaction.split(":")[0] || "neutral");
        });
      };

      const cloudCfg = getCloudApiConfig();
      const useNativeAndroid = Boolean(
        !cloudCfg &&
        window.LunaAndroid?.generateChat &&
        !activeVisionModel &&
        (() => {
          try { return JSON.parse(window.LunaAndroid.getModelStatus()).ready; } catch { return false; }
        })()
      );
      const streamPlainText = hasImages || useNativeAndroid;

      if (cloudCfg) {
        const cloudRaw = await callCloudApi(
          cloudCfg,
          history,
          requestBody.options.num_predict,
          requestBody.options.temperature,
          controller.signal
        );
        rawResponse = cloudRaw;
      } else if (useNativeAndroid) {
        const compactSystem = {
          role: "system",
          content: `You are Luna, a warm friendly companion. Reply directly in 1-2 short natural sentences (${replyInTamil ? "Tamil script" : replyInTanglish ? "Tanglish" : "English"}). Do NOT output JSON.`
        };
        const compactHistory = [compactSystem, ...history.slice(1).slice(-2)];
        const mobileMaxTokens = effectiveAiMode === "high" ? 88 : effectiveAiMode === "medium" ? 64 : 48;
        await new Promise((resolve, reject) => {
          let settled = false;
          const finish = (err) => {
            if (settled) return;
            settled = true;
            controller.signal.removeEventListener("abort", onAbort);
            window.__lunaNativeToken = null;
            window.__lunaNativeDone = null;
            if (err) reject(err);
            else resolve();
          };
          const onAbort = () => {
            try { window.LunaAndroid.abortGeneration(); } catch {}
            finish(new DOMException("Aborted", "AbortError"));
          };
          if (controller.signal.aborted) {
            onAbort();
            return;
          }
          controller.signal.addEventListener("abort", onAbort, { once: true });
          window.__lunaNativeToken = (tok) => handleStreamToken(tok);
          window.__lunaNativeDone = (finalText) => {
            if (!rawResponse && typeof finalText === "string") rawResponse = finalText;
            finish(null);
          };
          window.LunaAndroid.generateChat(
            JSON.stringify(compactHistory),
            mobileMaxTokens,
            requestBody.options.temperature,
            requestBody.options.repeat_penalty
          );
        });
      } else {
        const response = await fetch(ollamaApiUrl("/api/chat"), {
          method: "POST",
          headers: { "Content-Type": "application/json", "Accept": "application/x-ndjson" },
          signal: controller.signal,
          body: JSON.stringify(requestBody)
        });
        await readOllamaStream(response, handleStreamToken, controller.signal, translations[state.language].streamFailed);
      }
      if (pendingReplyFrame) cancelAnimationFrame(pendingReplyFrame);
      let parsedResponse = parseEmotionResponse(rawResponse, translations[state.language].noJsonReply, userMessage.content);
      if (
        state.aiMode === "high" &&
        !useNativeAndroid &&
        !toolResult &&
        userMessage.content.length > 24 &&
        parsedResponse.reply !== translations[state.language].noJsonReply &&
        !controller.signal.aborted
      ) {
        try {
          const verifyMessages = [
            { role: "system", content: systemContext },
            {
              role: "user",
              content: `Question: "${userMessage.content}"\nDraft reply: "${parsedResponse.reply}"\nCheck the draft reply for any factual, math, logic, or language mistake. Return ONLY the improved verified JSON reply.`
            }
          ];
          const vRes = await fetch(ollamaApiUrl("/api/chat"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              ...requestBody,
              messages: verifyMessages,
              stream: false,
              options: { ...requestBody.options, temperature: 0.35, repeat_penalty: 1.15 }
            })
          });
          if (vRes.ok) {
            const vJson = await vRes.json();
            const vText = vJson?.message?.content || "";
            if (vText.trim()) {
              const verified = parseEmotionResponse(vText, translations[state.language].noJsonReply, userMessage.content);
              if (verified.reply !== translations[state.language].noJsonReply) parsedResponse = verified;
            }
          }
        } catch {
          // Keep original draft reply if verification fails
        }
      }
      const recentAssistantReplies = conversationMessages
        .filter((m) => m.role === "assistant" && m.content)
        .slice(-3)
        .map((m) => m.content.trim().toLowerCase());
      const repeatedReply = recentAssistantReplies.includes(parsedResponse.reply.trim().toLowerCase());
      if (repeatedReply && !controller.signal.aborted) {
        const retryMessages = [
          {
            role: "system",
            content: `${systemContext}\nIMPORTANT: Do NOT repeat "${parsedResponse.reply}". Answer "${userMessage.content}" directly with a completely fresh, specific response.`
          },
          ...history.slice(1)
        ];
        const retryRes = await fetch(ollamaApiUrl("/api/chat"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            ...requestBody,
            messages: retryMessages,
            stream: false,
            options: { ...requestBody.options, temperature: replyInTamil ? 0.65 : 0.92, repeat_penalty: replyInTamil ? 1.1 : 1.28 }
          })
        });
        if (retryRes.ok) {
          const retryJson = await retryRes.json();
          const retryText = retryJson?.message?.content || "";
          if (retryText.trim()) {
            const retried = parseEmotionResponse(retryText, translations[state.language].noJsonReply, userMessage.content);
            if (retried.reply !== translations[state.language].noJsonReply) parsedResponse = retried;
          }
        }
      }
      if (parsedResponse.reply === translations[state.language].noJsonReply && !controller.signal.aborted) {
        const partial = extractStreamingReply(rawResponse).trim();
        if (partial) {
          parsedResponse = parseEmotionResponse(partial, translations[state.language].noJsonReply, userMessage.content);
        } else {
          const fallbackBody = { ...requestBody, stream: false };
          delete fallbackBody.format;
          const fallbackRes = await fetch(ollamaApiUrl("/api/chat"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify(fallbackBody)
          });
          if (fallbackRes.ok) {
            const fallbackJson = await fallbackRes.json();
            const fallbackText = fallbackJson?.message?.content || "";
            if (fallbackText.trim()) {
              parsedResponse = parseEmotionResponse(fallbackText, translations[state.language].noJsonReply, userMessage.content);
            }
          }
        }
      }
      assistantMessage.content = parsedResponse.reply;
      assistantMessage.emotion = parsedResponse.emotion;
      assistantMessage.gesture = parsedResponse.gesture;
      assistantMessage.intensity = parsedResponse.intensity;
      animeAvatar.setEmotion(parsedResponse.emotion, parsedResponse.intensity);
      animeAvatar.setMood(parsedResponse.gesture);
      syncStudioUi(parsedResponse.emotion, parsedResponse.gesture);
      assistantText.textContent = assistantMessage.content;
      scrollConversationToBottom();
      saveMessages();
      renderMessages();
      if (!assistantMessage.content && !controller.signal.aborted) {
        throw new Error(translations[state.language].streamFailed);
      }
      const voiceEmotion = parsedResponse.gesture === "Sleepy" ? "sleepy" : parsedResponse.emotion;
      if (speaker && assistantMessage.content) speaker.finish(assistantMessage.content, voiceEmotion);
    } catch (error) {
      if (controller.signal.aborted) {
        animeAvatar.setEmotion("neutral");
        animeAvatar.setMood("Relax");
      }
      if (controller.signal.aborted) {
        if (assistantMessage.content) {
          saveMessages();
        } else {
          state.messages.splice(-2);
          if (pendingFiles.length && state.messages.length) {
            state.pendingAttachments = pendingFiles;
            $("#message-input").value = rawText;
            resizeInput();
            renderPendingAttachments();
          }
          saveMessages();
          renderMessages();
        }
      } else {
        animeAvatar.setEmotion("neutral");
        animeAvatar.setMood("Relax");
        state.messages.pop();
        if (state.messages[state.messages.length - 1]?.role === "user") state.messages.pop();
        if (pendingFiles.length) {
          state.pendingAttachments = pendingFiles;
          $("#message-input").value = rawText;
          resizeInput();
          renderPendingAttachments();
        }
        saveMessages();
        renderMessages();
        const friendly = !state.ollamaOnline
          ? error.message || translations[state.language].requestFailed
          : !state.modelReady
            ? translations[state.language].modelUnavailable
            : error.message || translations[state.language].requestFailed;
        showError(friendly);
        console.error("Luna chat request failed.", error);
      }
    } finally {
      if (state.controller === controller) state.controller = null;
      setComposerBusy(false);
      $("#message-input").focus();
    }
  }

  function resizeInput() {
    const input = $("#message-input");
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 150)}px`;
  }

  function getLocalSpeechVoice(language) {
    if (!window.speechSynthesis) return null;
    const languagePrefix = language === "ta" ? "ta" : "en";
    const allVoices = window.speechSynthesis.getVoices().filter((voice) => typeof voice.lang === "string");
    const localVoices = allVoices.filter((voice) => voice.localService === true);
    const pool = localVoices.length ? localVoices : allVoices;
    const languageVoices = allVoices.filter((voice) => voice.lang.toLowerCase().startsWith(languagePrefix));
    const feminineVoiceName = /\b(zira|heera|aria|jenny|sonia|hazel|samantha|karen|tessa|susan|catherine|female|pallavi|kalpana|shruti|valluvar)\b/i;
    return languageVoices.find((voice) => voice.localService && feminineVoiceName.test(voice.name))
      || languageVoices.find((voice) => feminineVoiceName.test(voice.name))
      || languageVoices[0]
      || pool.find((voice) => feminineVoiceName.test(voice.name))
      || pool[0]
      || null;
  }

  function setVoiceStatus(message) {
    $("#voice-status").textContent = message;
    $("#voice-status").hidden = !message;
    $("#sr-status").textContent = message;
  }

  let activeSpeech = null;

  function isSpeaking() {
    return Boolean(activeSpeech || window.speechSynthesis?.speaking);
  }

  function stopSpeaking() {
    if (activeSpeech) {
      activeSpeech.abortController?.abort();
      if (activeSpeech.lipSyncFrame) cancelAnimationFrame(activeSpeech.lipSyncFrame);
      if (activeSpeech.audio) {
        activeSpeech.audio.onended = null;
        activeSpeech.audio.onerror = null;
        activeSpeech.audio.pause();
        activeSpeech.audio.src = "";
      }
      if (activeSpeech.audioUrl) URL.revokeObjectURL(activeSpeech.audioUrl);
      activeSpeech.audioContext?.close().catch(() => { });
      activeSpeech = null;
    }
    if (window.LunaAndroid?.stopSpeaking) {
      try { window.LunaAndroid.stopSpeaking(); } catch {}
    }
    window.speechSynthesis?.cancel();
    animeAvatar.speakLipSync(false);
    updateVoiceControls();
  }

  function updateVoiceControls() {
    const inputButton = $("#voice-input-button");
    const outputButton = $("#voice-replies-button");
    const t = translations[state.language];
    const listening = Boolean(state.recording);
    inputButton.disabled = Boolean(state.controller || state.requestingMicrophone || state.transcribing);
    inputButton.title = listening
      ? t.stopListening
      : t.voiceInput;
    inputButton.setAttribute("aria-label", listening ? t.stopListening : t.voiceInput);
    inputButton.setAttribute("aria-pressed", String(listening));
    inputButton.classList.toggle("is-listening", listening);
    const speaking = isSpeaking();
    outputButton.title = speaking ? t.stopSpeaking : state.voiceReplies ? t.voiceRepliesOn : t.voiceReplies;
    outputButton.setAttribute("aria-label", outputButton.title);
    outputButton.setAttribute("aria-pressed", String(state.voiceReplies));
    outputButton.classList.toggle("is-active", state.voiceReplies);
    outputButton.innerHTML = state.voiceReplies
      ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4h4l5 4V6l-5 4H4z"></path><path d="M17 9a5 5 0 0 1 0 6m2.5-8.5a8.5 8.5 0 0 1 0 11"></path></svg><span>${state.language === "ta" ? "குரல் ON" : "Voice ON"}</span>`
      : `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4h4l5 4V6l-5 4H4z"></path><path d="M17 9l5 6m0-6l-5 6"></path></svg><span>${state.language === "ta" ? "குரல் OFF" : "Voice OFF"}</span>`;
    const stopVoiceButton = $("#stop-voice-button");
    if (stopVoiceButton) {
      stopVoiceButton.hidden = !speaking;
      stopVoiceButton.textContent = "";
      const dot = document.createElement("span");
      dot.className = "stop-voice-dot";
      dot.setAttribute("aria-hidden", "true");
      const text = document.createElement("span");
      text.textContent = state.language === "ta" ? "குரலை நிறுத்து" : "Stop voice";
      stopVoiceButton.append(dot, text);
    }
  }

  function resolveAiMode(rawText, hasImages, hasDocuments) {
    if (state.aiMode !== "auto") return state.aiMode;
    if (hasImages || hasDocuments || rawText.length > 180) return "high";
    if (rawText.length > 65 || /\b(explain|why|how|compare|detail|story|code|summary|news|epdi|yen|enna|pathu|sollu)\b/i.test(rawText)) {
      return "medium";
    }
    return "lite";
  }

  function getContextSize(messages, model, needsLargeContext = false, aiMode = "lite") {
    const modelLimit = Number.isSafeInteger(model?.details?.context_length) && model.details.context_length > 0
      ? model.details.context_length
      : 4096;
    const modeCap = aiMode === "high" ? 2048 : aiMode === "medium" ? 1536 : 1024;
    const contextLimit = Math.min(modelLimit, Math.max(modeCap, needsLargeContext ? 1536 : 1024));
    const estimatedTokens = messages.reduce((total, message) => {
      const textTokens = Math.ceil((message.content || "").length / 2.5);
      const imageTokens = Array.isArray(message.images) ? message.images.length * 512 : 0;
      return total + textTokens + imageTokens + 12;
    }, 160);
    const requestedContext = Math.ceil(estimatedTokens / 256) * 256;
    return Math.min(contextLimit, Math.max(Math.min(contextLimit, 512), requestedContext));
  }

  const localVoiceProsody = {
    happy: { rate: 1.1, pitch: 1.24, volume: 1 },
    surprised: { rate: 1.12, pitch: 1.28, volume: 1 },
    sad: { rate: 0.88, pitch: 0.96, volume: 0.86 },
    sleepy: { rate: 0.84, pitch: 0.94, volume: 0.82 },
    angry: { rate: 1.12, pitch: 1.04, volume: 1 },
    blush: { rate: 0.98, pitch: 1.18, volume: 0.94 },
    relaxed: { rate: 0.96, pitch: 1.1, volume: 0.94 },
    neutral: { rate: 1.03, pitch: 1.15, volume: 1 }
  };

  function speakWithLocalFallback(text, language, emotion = "neutral") {
    if (window.LunaAndroid?.speak) {
      try {
        if (window.LunaAndroid.speak(text, language === "ta" ? "ta" : "en")) {
          animeAvatar.speakLipSync(0.5);
          updateVoiceControls();
          return true;
        }
      } catch {
        // Fall back to Web Speech API
      }
    }
    const voice = getLocalSpeechVoice(language);
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance || !voice) {
      return false;
    }

    const prosody = localVoiceProsody[emotion] || localVoiceProsody.neutral;
    const utterance = new window.SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.volume = prosody.volume;
    utterance.rate = prosody.rate;
    utterance.pitch = prosody.pitch;
    utterance.onstart = () => {
      animeAvatar.speakLipSync(0.52);
      updateVoiceControls();
    };
    utterance.onboundary = (event) => {
      if (event.name === "word") animeAvatar.speakLipSync(0.25 + Math.min(0.55, event.charLength / 24));
    };
    utterance.onend = () => {
      animeAvatar.speakLipSync(false);
      setVoiceStatus("");
      updateVoiceControls();
    };
    utterance.onerror = () => {
      animeAvatar.speakLipSync(false);
      updateVoiceControls();
    };
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
    return true;
  }

  function playAudioBlob(audioBlob, session) {
    return new Promise((resolve) => {
      if (activeSpeech !== session || session.abortController.signal.aborted) {
        resolve(false);
        return;
      }
      const audioUrl = URL.createObjectURL(audioBlob);
      const audio = new Audio(audioUrl);
      session.audioUrl = audioUrl;
      session.audio = audio;

      const finish = (ok) => {
        if (session.lipSyncFrame) {
          cancelAnimationFrame(session.lipSyncFrame);
          session.lipSyncFrame = 0;
        }
        if (session.audioUrl) {
          URL.revokeObjectURL(session.audioUrl);
          session.audioUrl = "";
        }
        session.audio = null;
        if (session.audioContext) {
          session.audioContext.close().catch(() => { });
          session.audioContext = null;
        }
        resolve(ok);
      };

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        try {
          const audioContext = new AudioCtx();
          const source = audioContext.createMediaElementSource(audio);
          const analyser = audioContext.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          analyser.connect(audioContext.destination);
          session.audioContext = audioContext;
          const bins = new Uint8Array(analyser.frequencyBinCount);
          const tickLipSync = () => {
            if (activeSpeech !== session || audio.paused || audio.ended) return;
            analyser.getByteTimeDomainData(bins);
            let sum = 0;
            for (let i = 0; i < bins.length; i += 1) {
              const v = (bins[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / bins.length);
            animeAvatar.speakLipSync(Math.min(1, rms * 4.5));
            session.lipSyncFrame = requestAnimationFrame(tickLipSync);
          };
          audio.onplay = () => {
            audioContext.resume().catch(() => { });
            tickLipSync();
          };
        } catch {
          audio.onplay = () => animeAvatar.speakLipSync(0.55);
        }
      } else {
        audio.onplay = () => animeAvatar.speakLipSync(0.55);
      }

      audio.onended = () => finish(true);
      audio.onerror = () => finish(false);
      audio.play().catch(() => finish(false));
    });
  }

  function createStreamingSpeaker(language) {
    stopSpeaking();
    const abortController = new AbortController();
    const session = { abortController, audio: null, audioUrl: "", lipSyncFrame: 0, audioContext: null };
    activeSpeech = session;
    updateVoiceControls();

    let spokenOffset = 0;
    let playbackChain = Promise.resolve();
    let queuedAny = false;

    const enqueueChunk = (chunkText, emotion = "neutral") => {
      const cleaned = chunkText.trim();
      if (!cleaned || activeSpeech !== session || abortController.signal.aborted) return;
      queuedAny = true;
      const chunkLang = /[\u0B80-\u0BFF]/.test(cleaned) ? "ta" : language;
      if (window.LunaAndroid?.speak) {
        playbackChain = playbackChain.then(() => new Promise((resolve) => {
          if (activeSpeech !== session || abortController.signal.aborted) {
            resolve();
            return;
          }
          let done = false;
          const finishTts = () => {
            if (done) return;
            done = true;
            window.__lunaTtsDone = null;
            animeAvatar.speakLipSync(false);
            resolve();
          };
          const timer = window.setTimeout(finishTts, Math.min(12000, Math.max(2500, cleaned.length * 95)));
          window.__lunaTtsDone = () => {
            clearTimeout(timer);
            finishTts();
          };
          animeAvatar.speakLipSync(0.52);
          updateVoiceControls();
          const ok = window.LunaAndroid.speak(cleaned, chunkLang);
          if (!ok) {
            clearTimeout(timer);
            finishTts();
          }
        }));
        return;
      }
      const audioPromise = fetch("./api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: cleaned, language: chunkLang, emotion }),
        signal: abortController.signal
      }).then((res) => {
        if (!res.ok) throw new Error("TTS unavailable");
        return res.blob();
      });

      playbackChain = playbackChain.then(async () => {
        if (activeSpeech !== session || abortController.signal.aborted) return;
        try {
          const blob = await audioPromise;
          const ok = await playAudioBlob(blob, session);
          if (!ok && activeSpeech === session && !abortController.signal.aborted) {
            speakWithLocalFallback(cleaned, language, emotion);
          }
        } catch (error) {
          if (error.name !== "AbortError" && activeSpeech === session && !abortController.signal.aborted) {
            speakWithLocalFallback(cleaned, language, emotion);
          }
        }
      });
    };

    return {
      feed(partialReply, emotion = "neutral") {
        if (!state.voiceReplies || !partialReply || activeSpeech !== session) return;
        while (spokenOffset < partialReply.length) {
          const remaining = partialReply.slice(spokenOffset);
          const match = /([.!?]+[\s\n]+|\n+)/.exec(remaining);
          let cut = match ? match.index + match[0].length : -1;
          if (cut < 0 && remaining.length >= 24) {
            const endPunct = /[.!?]+$/.exec(remaining);
            if (endPunct) cut = remaining.length;
          }
          if (cut < 0 && remaining.length >= 42) {
            const comma = /[,;—]\s+/.exec(remaining.slice(18));
            if (comma) cut = 18 + comma.index + comma[0].length;
          }
          if (cut <= 0) break;
          enqueueChunk(remaining.slice(0, cut), emotion);
          spokenOffset += cut;
        }
      },
      finish(finalReply, emotion = "neutral") {
        if (!state.voiceReplies || activeSpeech !== session || abortController.signal.aborted) {
          if (activeSpeech === session) stopSpeaking();
          return;
        }
        const tail = (finalReply || "").slice(spokenOffset).trim();
        if (tail) enqueueChunk(tail, emotion);
        if (!queuedAny) {
          stopSpeaking();
          return;
        }
        playbackChain.finally(() => {
          if (activeSpeech === session) {
            stopSpeaking();
            setVoiceStatus("");
          }
        });
      }
    };
  }

  async function speakText(text, language, emotion = "neutral") {
    const speaker = createStreamingSpeaker(language);
    speaker.finish(text, emotion);
    return true;
  }

  function stopRecording(capture) {
    if (capture.recorder.state !== "inactive") capture.recorder.stop();
  }

  function stopOfflineDictation() {
    const capture = state.recording;
    if (!capture) return;
    clearTimeout(capture.timeout);
    stopRecording(capture);
    animeAvatar.setMood("Relax");
  }

  function audioBufferToWav(audioBuffer) {
    const targetLength = Math.min(240000, Math.ceil(audioBuffer.length * 16000 / audioBuffer.sampleRate));
    const wav = new ArrayBuffer(44 + targetLength * 2);
    const view = new DataView(wav);
    const write = (offset, value) => {
      for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
    };
    write(0, "RIFF");
    view.setUint32(4, 36 + targetLength * 2, true);
    write(8, "WAVE");
    write(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, 16000, true);
    view.setUint32(28, 32000, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    write(36, "data");
    view.setUint32(40, targetLength * 2, true);

    const channels = Array.from({ length: audioBuffer.numberOfChannels }, (_, index) => audioBuffer.getChannelData(index));
    const mixed = new Float32Array(targetLength);
    let peak = 0;
    for (let index = 0; index < targetLength; index += 1) {
      const sourcePosition = index * audioBuffer.sampleRate / 16000;
      const firstSample = Math.floor(sourcePosition);
      const fraction = sourcePosition - firstSample;
      let sample = 0;
      for (const channel of channels) {
        const first = channel[Math.min(firstSample, channel.length - 1)] || 0;
        const second = channel[Math.min(firstSample + 1, channel.length - 1)] || 0;
        sample += first + (second - first) * fraction;
      }
      sample /= channels.length;
      mixed[index] = sample;
      const abs = Math.abs(sample);
      if (abs > peak) peak = abs;
    }
    const gain = peak > 0.008 && peak < 0.45 ? Math.min(6, 0.75 / peak) : 1;
    for (let index = 0; index < targetLength; index += 1) {
      const value = Math.max(-1, Math.min(1, mixed[index] * gain));
      view.setInt16(44 + index * 2, value < 0 ? value * 32768 : value * 32767, true);
    }
    return new Blob([wav], { type: "audio/wav" });
  }

  async function transcribeRecording(blob, language) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) throw new Error("Audio decoding is not supported by this browser.");
    const context = new AudioContext();
    let decoded;
    try {
      decoded = await context.decodeAudioData(await blob.arrayBuffer());
    } finally {
      await context.close();
    }
    if (!decoded.length || decoded.duration > 15.1) throw new Error("Recording exceeds the 15-second limit.");

    const response = await fetch(`./api/transcribe?language=${language}`, {
      method: "POST",
      headers: { "Content-Type": "audio/wav" },
      body: audioBufferToWav(decoded)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || translations[state.language].voiceRecognitionFailed);
    if (!result.text) {
      setVoiceStatus(translations[state.language].emptyTranscription);
      return;
    }

    const input = $("#message-input");
    input.value = [input.value.trim(), result.text.trim()].filter(Boolean).join(" ");
    resizeInput();
    input.focus();
    setVoiceStatus("");
  }

  async function toggleOfflineDictation() {
    if (state.recording) {
      clearTimeout(state.recording.timeout);
      stopRecording(state.recording);
      return;
    }
    if (state.requestingMicrophone || state.transcribing) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setVoiceStatus(translations[state.language].offlineDictationUnsupported);
      return;
    }

    state.requestingMicrophone = true;
    updateVoiceControls();
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      const mimeType = ["audio/webm;codecs=opus", "audio/mp4"].find((type) =>
        window.MediaRecorder.isTypeSupported(type)
      );
      const recorder = new window.MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const capture = { recorder, stream, chunks: [], timeout: null, language: "auto", failed: false };
      recorder.addEventListener("dataavailable", (event) => {
        if (event.data.size) capture.chunks.push(event.data);
      });
      recorder.addEventListener("stop", () => {
        clearTimeout(capture.timeout);
        for (const track of stream.getTracks()) track.stop();
        if (state.recording === capture) state.recording = null;
        animeAvatar.setMood("Relax");
        if (capture.failed) return;
        updateVoiceControls();
        const recording = new Blob(capture.chunks, { type: recorder.mimeType });
        if (!recording.size) {
          setVoiceStatus(translations[state.language].emptyTranscription);
          return;
        }
        state.transcribing = true;
        updateVoiceControls();
        setVoiceStatus(translations[state.language].transcribing);
        transcribeRecording(recording, capture.language).catch((error) => {
          console.warn("Luna could not transcribe the local recording.", error);
          setVoiceStatus(error.name === "NotAllowedError"
            ? translations[state.language].microphonePermission
            : error.message || translations[state.language].voiceRecognitionFailed);
        }).finally(() => {
          state.transcribing = false;
          updateVoiceControls();
        });
      }, { once: true });
      recorder.addEventListener("error", (event) => {
        capture.failed = true;
        console.warn("Luna microphone recording failed.", event.error || event);
        clearTimeout(capture.timeout);
        for (const track of stream.getTracks()) track.stop();
        if (state.recording === capture) state.recording = null;
        animeAvatar.setMood("Relax");
        setVoiceStatus(translations[state.language].voiceRecognitionFailed);
        updateVoiceControls();
      }, { once: true });
      state.recording = capture;
      recorder.start();
      capture.timeout = window.setTimeout(() => stopRecording(capture), 15000);
      animeAvatar.setMood("LookAround", { loop: true });
      setVoiceStatus(translations[state.language].listening);
    } catch (error) {
      if (stream) for (const track of stream.getTracks()) track.stop();
      if (state.recording?.stream === stream) state.recording = null;
      animeAvatar.setMood("Relax");
      console.warn("Luna could not start local microphone recording.", error);
      setVoiceStatus(error.name === "NotAllowedError" || error.name === "SecurityError"
        ? translations[state.language].microphonePermission
        : translations[state.language].voiceRecognitionFailed);
    } finally {
      state.requestingMicrophone = false;
      updateVoiceControls();
    }
  }

  function toggleVoiceReplies() {
    if (state.voiceReplies) {
      state.voiceReplies = false;
      safeStorage.set(voiceRepliesKey, "false");
      stopSpeaking();
      setVoiceStatus("");
    } else {
      state.voiceReplies = true;
      safeStorage.set(voiceRepliesKey, "true");
      setVoiceStatus("");
    }
    updateVoiceControls();
  }

  function performClearChat() {
    state.controller?.abort();
    stopSpeaking();
    state.messages = [];
    state.pendingAttachments = [];
    saveMessages();
    renderPendingAttachments();
    $("#error-banner").hidden = true;
    renderMessages();
    animeAvatar.setEmotion("neutral");
    animeAvatar.setMood("Relax");
  }

  function clearChat() {
    if (!state.messages.length && !state.pendingAttachments.length) return;
    const modal = $("#confirm-modal");
    const titleEl = $("#confirm-modal-title");
    const descEl = $("#confirm-modal-desc");
    const cancelBtn = $("#confirm-modal-cancel");
    const okBtn = $("#confirm-modal-ok");
    if (!modal || !okBtn || !cancelBtn) {
      if (window.confirm(translations[state.language].clearConfirm)) performClearChat();
      return;
    }
    if (titleEl) titleEl.textContent = state.language === "ta" ? "உரையாடலை அழிக்கவா?" : "Clear conversation?";
    if (descEl) descEl.textContent = translations[state.language].clearConfirm;
    cancelBtn.textContent = state.language === "ta" ? "ரத்து செய்" : "Cancel";
    okBtn.textContent = translations[state.language].clearChat;
    modal.hidden = false;

    const closeModal = () => { modal.hidden = true; };
    cancelBtn.onclick = closeModal;
    modal.onclick = (e) => { if (e.target === modal) closeModal(); };
    okBtn.onclick = () => {
      closeModal();
      performClearChat();
    };
  }

  $("#chat-form").addEventListener("submit", (event) => {
    event.preventDefault();
    sendMessage($("#message-input").value);
  });
  $("#message-input").addEventListener("input", () => {
    resizeInput();
    setVoiceStatus("");
  });
  function closeAttachMenu() {
    const menu = $("#attach-menu");
    const button = $("#attach-button");
    if (menu) menu.hidden = true;
    if (button) button.setAttribute("aria-expanded", "false");
  }

  function handleSelectedFiles(fileList) {
    const files = Array.from(fileList || []);
    $("#error-banner").hidden = true;
    let totalBytes = state.pendingAttachments.reduce((total, file) => total + file.size, 0);
    let error = "";

    for (const file of files) {
      if (state.pendingAttachments.length >= maxAttachmentCount) {
        error = translations[state.language].tooManyFiles;
        break;
      }
      if (!getFileKind(file)) {
        error = translations[state.language].unsupportedFile(file.name);
        continue;
      }
      if (file.size > maxAttachmentBytes) {
        error = translations[state.language].fileTooLarge(file.name);
        continue;
      }
      if (totalBytes + file.size > maxTotalAttachmentBytes) {
        error = translations[state.language].totalFilesTooLarge;
        continue;
      }
      state.pendingAttachments.push(file);
      totalBytes += file.size;
    }

    renderPendingAttachments();
    if (error) showError(error);
  }

  $("#attach-button").addEventListener("click", (event) => {
    event.stopPropagation();
    const menu = $("#attach-menu");
    if (!menu) return;
    const willOpen = menu.hidden;
    menu.hidden = !willOpen;
    $("#attach-button").setAttribute("aria-expanded", String(willOpen));
  });
  $("#attach-menu")?.addEventListener("click", (event) => {
    const item = event.target instanceof Element ? event.target.closest("[data-attach-kind]") : null;
    if (!item) return;
    closeAttachMenu();
    const kind = item.dataset.attachKind;
    if (kind === "photo") $("#photo-input").click();
    else if (kind === "video") $("#video-input").click();
    else $("#file-input").click();
  });
  $("#voice-input-button").addEventListener("click", toggleOfflineDictation);
  $("#voice-replies-button").addEventListener("click", toggleVoiceReplies);
  $("#stop-voice-button")?.addEventListener("click", () => {
    stopSpeaking();
    setVoiceStatus("");
  });
  for (const inputId of ["#photo-input", "#video-input", "#file-input"]) {
    $(inputId)?.addEventListener("change", (event) => {
      handleSelectedFiles(event.currentTarget.files);
      event.currentTarget.value = "";
    });
  }
  $("#attachment-tray").addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest("[data-remove-attachment]");
    if (!button) return;
    state.pendingAttachments.splice(Number(button.dataset.removeAttachment), 1);
    renderPendingAttachments();
  });
  $("#message-input").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      $("#chat-form").requestSubmit();
    }
  });
  $("#stop-button").addEventListener("click", () => state.controller?.abort());
  $("#clear-chat").addEventListener("click", clearChat);
  $("#model-select")?.addEventListener("change", (event) => {
    const selectedModel = event.currentTarget.value;
    if (!state.models.some((model) => model.name === selectedModel)) return;
    state.selectedModel = selectedModel;
    state.modelReady = state.ollamaOnline;
    safeStorage.set("luna-model", selectedModel);
    updateModelStatus();
  });
  $("#messages").addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest("button");
    const row = button?.closest(".message");
    if (!button || !row) return;
    const index = Number(row.dataset.index);
    if (button.dataset.feedback) {
      recordFeedback(index, button.dataset.feedback);
    } else if (button.dataset.speak !== undefined) {
      const message = state.messages[Number(button.dataset.speak)];
      if (message?.role === "assistant") {
        if (isSpeaking()) stopSpeaking();
        else speakText(message.content, state.language, message.gesture === "Sleepy" ? "sleepy" : (message.emotion || "neutral"));
      }
    } else if (button.hasAttribute("data-retry")) {
      retryLatest(index);
    } else if (button.dataset.copy !== undefined) {
      const message = state.messages[Number(button.dataset.copy)];
      if (message?.content && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(message.content).then(() => {
          button.textContent = state.language === "ta" ? "நகலெடுக்கப்பட்டது ✓" : "Copied ✓";
          setTimeout(() => {
            button.textContent = state.language === "ta" ? "நகலெடு" : "Copy";
          }, 1500);
        }).catch(() => { });
      }
    }
  });
  document.querySelectorAll(".suggestion").forEach((button) => {
    button.addEventListener("click", () => {
      $("#message-input").value = button.dataset.prompt || "";
      resizeInput();
      $("#message-input").focus();
    });
  });
  document.querySelectorAll(".language-button").forEach((button) => {
    button.addEventListener("click", () => applyLanguage(button.dataset.language));
  });
  $("#theme-toggle").addEventListener("click", () => {
    state.theme = state.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = state.theme;
    safeStorage.set("luna-theme", state.theme);
    animeAvatar.setTheme(state.theme);
  });
  const aiModeButton = $("#ai-mode-button");
  const aiModeMenu = $("#ai-mode-menu");
  const aiModeLabel = $("#ai-mode-label");
  const aiModeTitles = { auto: "Auto", lite: "Lite", medium: "Medium", high: "High" };

  function syncAiModeUi() {
    if (aiModeLabel) aiModeLabel.textContent = aiModeTitles[state.aiMode] || "Auto";
    document.querySelectorAll(".ai-mode-option").forEach((option) => {
      const selected = option.dataset.aiMode === state.aiMode;
      option.classList.toggle("is-selected", selected);
      option.setAttribute("aria-checked", String(selected));
    });
  }

  function closeAiModeMenu() {
    if (aiModeMenu) aiModeMenu.hidden = true;
    if (aiModeButton) aiModeButton.setAttribute("aria-expanded", "false");
  }

  if (aiModeButton && aiModeMenu) {
    syncAiModeUi();
    aiModeButton.addEventListener("click", (event) => {
      event.stopPropagation();
      const willOpen = aiModeMenu.hidden;
      aiModeMenu.hidden = !willOpen;
      aiModeButton.setAttribute("aria-expanded", String(willOpen));
    });
    aiModeMenu.addEventListener("click", (event) => {
      const option = event.target instanceof Element ? event.target.closest("[data-ai-mode]") : null;
      if (!option) return;
      const value = option.dataset.aiMode;
      state.aiMode = ["auto", "lite", "medium", "high"].includes(value) ? value : "auto";
      safeStorage.set(aiModeKey, state.aiMode);
      syncAiModeUi();
      closeAiModeMenu();
    });
  }

  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (!target.closest("#attach-picker")) closeAttachMenu();
    if (!target.closest("#ai-mode-picker")) closeAiModeMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeAttachMenu();
      closeAiModeMenu();
    }
  });

  document.documentElement.dataset.theme = state.theme;
  animeAvatar.setTheme(state.theme);
  applyLanguage(state.language);
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").then(async (reg) => {
      if ("periodicSync" in reg) {
        try {
          await reg.periodicSync.register("luna-daily-news-sync", { minInterval: 12 * 60 * 60 * 1000 });
        } catch {
          // Periodic background sync requires installed PWA permission
        }
      }
    }).catch(() => { });
  }

  const newsBanner = $("#news-permission-banner");
  const newsAllowBtn = $("#news-allow-btn");
  const newsSkipBtn = $("#news-skip-btn");
  fetch("./api/news/status").then((res) => (res.ok ? res.json() : null)).then((status) => {
    if (!status || !newsBanner) return;
    if (status.needsSyncToday && status.settings?.autoSyncEnabled && !status.settings?.permissionGranted) {
      newsBanner.hidden = false;
    }
  }).catch(() => { });

  newsAllowBtn?.addEventListener("click", async () => {
    newsBanner.hidden = true;
    try {
      await fetch("./api/news/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: true, userApproved: true, grantPermission: true, delayMs: 1200 })
      });
    } catch {
      // Ignore when offline
    }
  });
  newsSkipBtn?.addEventListener("click", () => {
    newsBanner.hidden = true;
  });

  if (window.speechSynthesis && typeof window.speechSynthesis.addEventListener === "function") {
    window.speechSynthesis.addEventListener("voiceschanged", () => {
      updateVoiceControls();
      renderMessages();
    });
  }
  renderMessages();
  if (document.querySelector(".app-shell")?.dataset.view !== "chat") {
    loadAnimeCompanion();
  }
  window.addEventListener("luna-view-change", (event) => {
    const isChat = event.detail?.view === "chat";
    if (!isChat && !avatarInstance) {
      loadAnimeCompanion();
    }
    animeAvatar.setEnabled(!document.hidden && !isChat);
  });
  window.addEventListener("luna-native-model-status", () => checkModel());
  window.addEventListener("luna-cloud-api-change", () => checkModel());
  checkModel();
  window.setInterval(checkModel, 15000);
  document.addEventListener("visibilitychange", () => {
    animeAvatar.setEnabled(!document.hidden && document.querySelector(".app-shell").dataset.view !== "chat");
    if (!document.hidden) checkModel();
  });
})();
