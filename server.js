"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawn, spawnSync } = require("node:child_process");
const { PDFParse } = require("pdf-parse");
const mammoth = require("mammoth");
const { isAudioSilent, maxAudioBytes, parsePcmWav } = require("./luna-fixed/audio");
const { createNewsMemoryManager, isWithinSyncWindow } = require("./newsSync");
const { createTamilLearningManager } = require("./tamilLearning");

const publicRoot = path.resolve(__dirname, "dist");
const whisperModelPath = path.resolve(__dirname, "models", "whisper-tiny");
const piperVoicePath = path.resolve(__dirname, "models", "piper", "en_US-amy-medium.onnx");
const newsMemory = createNewsMemoryManager(path.resolve(__dirname, "data", "news-memory.json"));
const tamilLearning = createTamilLearningManager(path.resolve(__dirname, "data", "tamil-tanglish-memory.json"));
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || "127.0.0.1";
const ollamaHost = "127.0.0.1";
const ollamaPort = 11434;
const maxAttachmentBytes = 100 * 1024 * 1024;
const maxAttachmentRequestBytes = 140 * 1024 * 1024;
const maxExtractedTextChars = 8000;
const maxAudioRequestBytes = maxAudioBytes + 1024;
const textFileExtensions = new Set([
  ".txt", ".md", ".csv", ".tsv", ".json", ".jsonl", ".js", ".ts", ".jsx", ".tsx", ".mjs", ".cjs",
  ".py", ".html", ".htm", ".css", ".scss", ".xml", ".yaml", ".yml", ".toml", ".log", ".ini",
  ".cfg", ".conf", ".env", ".sql", ".sh", ".bat", ".ps1", ".c", ".cpp", ".h", ".hpp", ".java",
  ".go", ".rs", ".php", ".rb", ".swift", ".kt", ".srt", ".vtt", ".svg", ".rtf"
]);
const archiveOfficeExtensions = new Set([".zip", ".xlsx", ".pptx", ".odt", ".ods", ".odp"]);
let ollamaProcess = null;
let ollamaStartPromise = null;
let transcriberPromise = null;
let piperWorker = null;
let piperQueue = Promise.resolve();
const contentTypes = {
  ".bin": "application/octet-stream",
  ".css": "text/css; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm"
};

function respondJson(response, status, value) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}

function readJsonBody(request, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let received = 0;
    let tooLarge = false;

    request.on("data", (chunk) => {
      if (tooLarge) return;
      received += chunk.length;
      if (received > limit) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (tooLarge) {
        const error = new Error("Attachment request exceeds the 12 MB limit.");
        error.statusCode = 413;
        reject(error);
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        const error = new Error("Attachment request must contain valid JSON.");
        error.statusCode = 400;
        reject(error);
      }
    });
    request.on("error", reject);
  });
}

function readAudioBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let received = 0;
    let tooLarge = false;

    request.on("data", (chunk) => {
      if (tooLarge) return;
      received += chunk.length;
      if (received > maxAudioRequestBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (tooLarge) {
        const error = new Error("Audio recording exceeds the 15-second limit.");
        error.statusCode = 413;
        reject(error);
        return;
      }
      resolve(Buffer.concat(chunks));
    });
    request.on("error", reject);
  });
}

async function getTranscriber() {
  if (!transcriberPromise) {
    transcriberPromise = import("@huggingface/transformers").then(({ env, pipeline }) => {
      env.allowLocalModels = true;
      env.allowRemoteModels = false;
      env.localModelPath = path.resolve(__dirname, "models") + path.sep;
      return pipeline("automatic-speech-recognition", whisperModelPath, {
        device: "cpu",
        dtype: "q8",
        local_files_only: true
      });
    }).catch((error) => {
      transcriberPromise = null;
      throw error;
    });
  }
  return transcriberPromise;
}

async function transcribeAudio(request, response, requestUrl) {
  if (request.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "audio/wav") {
    respondJson(response, 415, { error: "Local transcription requires a WAV audio recording." });
    request.resume();
    return;
  }

  const language = requestUrl.searchParams.get("language") || "auto";
  if (language !== "auto" && language !== "en" && language !== "ta") {
    respondJson(response, 400, { error: "Language must be auto, en, or ta." });
    request.resume();
    return;
  }

  let samples;
  try {
    const audio = await readAudioBody(request);
    samples = parsePcmWav(audio);
  } catch (error) {
    respondJson(response, error.statusCode || 400, { error: error.message });
    return;
  }

  if (isAudioSilent(samples)) {
    respondJson(response, 200, { text: "" });
    return;
  }

  // Gently boost quiet microphone recordings so Whisper captures soft Tamil/English speech clearly
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
  }
  if (peak > 0.008 && peak < 0.45) {
    const gain = Math.min(6, 0.75 / peak);
    for (let i = 0; i < samples.length; i += 1) {
      samples[i] = Math.max(-1, Math.min(1, samples[i] * gain));
    }
  }

  try {
    const transcriber = await getTranscriber();
    const options = { task: "transcribe" };
    if (language === "ta") options.language = "tamil";
    else if (language === "en") options.language = "english";
    const result = await transcriber(samples, options);
    respondJson(response, 200, { text: (result?.text || "").trim() });
  } catch (error) {
    console.error("Luna local transcription failed:", error.message);
    respondJson(response, 503, { error: "Local speech recognition could not start. Check the Whisper model files and try again." });
  }
}

async function extractAttachment(request, response) {
  if (!request.headers["content-type"]?.startsWith("application/json")) {
    respondJson(response, 415, { error: "Attachment extraction requires application/json." });
    request.resume();
    return;
  }

  let payload;
  try {
    payload = await readJsonBody(request, maxAttachmentRequestBytes);
  } catch (error) {
    respondJson(response, error.statusCode || 400, { error: error.message });
    return;
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    respondJson(response, 400, { error: "Attachment request must be a JSON object." });
    return;
  }

  const fileName = typeof payload.name === "string" ? path.basename(payload.name) : "attachment";
  const extension = path.extname(fileName).toLowerCase();
  if (typeof payload.data !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(payload.data) || payload.data.length % 4 !== 0) {
    respondJson(response, 400, { error: "The attachment data is not valid base64." });
    return;
  }
  if (payload.data.length > Math.ceil(maxAttachmentBytes / 3) * 4) {
    respondJson(response, 413, { error: "Each attachment must be 100 MB or smaller." });
    return;
  }

  const bytes = Buffer.from(payload.data, "base64");
  if (!bytes.length || bytes.length > maxAttachmentBytes) {
    respondJson(response, 413, { error: "Each attachment must be between 1 byte and 100 MB." });
    return;
  }

  try {
    let text = "";
    if (textFileExtensions.has(extension)) {
      text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    } else if (extension === ".pdf") {
      const parser = new PDFParse({ data: bytes });
      try {
        const result = await parser.getText();
        text = result.text;
      } finally {
        await parser.destroy();
      }
    } else if (extension === ".docx") {
      const result = await mammoth.extractRawText({ buffer: bytes });
      text = result.value;
    } else if (archiveOfficeExtensions.has(extension)) {
      text = extractArchiveOrOfficeText(bytes, fileName, extension);
    } else {
      text = extractGenericFileText(bytes, fileName, extension);
    }

    if (typeof text !== "string" || !text.trim()) {
      text = `File: ${fileName} (${extension || "unknown"}, ${bytes.length} bytes). No plain text was embedded.`;
    }
    const truncated = text.length > maxExtractedTextChars;
    respondJson(response, 200, {
      text: truncated ? text.slice(0, maxExtractedTextChars) : text,
      truncated
    });
  } catch (error) {
    console.warn("Luna could not extract document text:", error.message);
    const fallback = extractGenericFileText(bytes, fileName, extension);
    respondJson(response, 200, { text: fallback.slice(0, maxExtractedTextChars), truncated: fallback.length > maxExtractedTextChars });
  }
}

function extractArchiveOrOfficeText(bytes, fileName, extension) {
  const tempPath = path.join(os.tmpdir(), `luna-extract-${crypto.randomUUID()}${extension}`);
  try {
    fs.writeFileSync(tempPath, bytes);
    const psScript = `
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead('${tempPath.replace(/'/g, "''")}')
try {
  $entries = $zip.Entries | Select-Object -First 40
  foreach ($e in $entries) {
    Write-Output ("--- ENTRY: " + $e.FullName + " (" + $e.Length + " bytes) ---")
    if ($e.Length -gt 0 -and $e.Length -lt 300000 -and $e.FullName -match '\\.(xml|txt|md|csv|json|rels)$') {
      $sr = New-Object System.IO.StreamReader($e.Open())
      $raw = $sr.ReadToEnd()
      $sr.Close()
      $clean = ($raw -replace '<[^>]+>', ' ') -replace '\\s+', ' '
      if ($clean.Trim().Length -gt 0) { Write-Output $clean.Trim().Substring(0, [Math]::Min(1500, $clean.Trim().Length)) }
    }
  }
} finally { $zip.Dispose() }`;
    const res = spawnSync("powershell", ["-NoProfile", "-Command", psScript], { encoding: "utf8", timeout: 8000, windowsHide: true });
    if (res.status === 0 && res.stdout?.trim()) {
      return `Archive/Office file: ${fileName} (${bytes.length} bytes)\n${res.stdout.trim()}`;
    }
  } catch {
    // Fall back to generic binary string extraction
  } finally {
    fs.rmSync(tempPath, { force: true });
  }
  return extractGenericFileText(bytes, fileName, extension);
}

function extractGenericFileText(bytes, fileName, extension) {
  let printableCount = 0;
  const sampleLen = Math.min(bytes.length, 4096);
  for (let i = 0; i < sampleLen; i += 1) {
    const b = bytes[i];
    if (b === 9 || b === 10 || b === 13 || (b >= 32 && b <= 126) || b >= 128) printableCount += 1;
  }
  if (sampleLen > 0 && printableCount / sampleLen > 0.88) {
    try {
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (decoded.trim()) return decoded;
    } catch {
      // Not valid UTF-8; fall through to string extraction
    }
  }
  const headerHex = bytes.subarray(0, 16).toString("hex").match(/.{1,2}/g)?.join(" ") || "";
  const matches = bytes.toString("latin1").match(/[\x20-\x7E]{4,}/g) || [];
  const strings = matches.slice(0, 120).join(" | ");
  return [
    `File: ${fileName} (${extension || "binary"}, ${bytes.length} bytes)`,
    `Header bytes: ${headerHex}`,
    strings ? `Extracted readable strings: ${strings}` : "No readable ASCII strings found."
  ].join("\n");
}

function isOllamaReachable() {
  return new Promise((resolve) => {
    const probe = http.get({ hostname: ollamaHost, port: ollamaPort, path: "/api/tags", timeout: 1000 }, (result) => {
      result.resume();
      resolve((result.statusCode || 500) < 500);
    });
    probe.on("timeout", () => {
      probe.destroy();
      resolve(false);
    });
    probe.on("error", () => resolve(false));
  });
}

function findOllamaExecutable() {
  const candidates = [
    process.env.OLLAMA_PATH,
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs", "Ollama", "ollama.exe"),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, "Ollama", "ollama.exe")
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }

  const locator = process.platform === "win32" ? "where.exe" : "which";
  const result = spawnSync(locator, ["ollama"], { encoding: "utf8", windowsHide: true });
  if (result.status === 0) {
    const executable = result.stdout.split(/\r?\n/).find((line) => line.trim());
    if (executable) return executable.trim();
  }
  throw new Error("Ollama is not installed. Install Ollama before starting Luna.");
}

function waitForOllama(child, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve();
    };
    const timeout = setTimeout(() => finish(new Error("Ollama did not become ready within 30 seconds.")), timeoutMs);

    child.once("error", (error) => finish(new Error(`Could not start Ollama: ${error.message}`)));
    child.once("exit", (code, signal) => {
      finish(new Error(`Ollama stopped before becoming ready (${code === null ? signal : `exit code ${code}`}).`));
    });

    const check = async () => {
      if (settled) return;
      if (await isOllamaReachable()) {
        finish();
      } else if (child.exitCode !== null || child.signalCode !== null) {
        const reason = child.exitCode === null ? child.signalCode : `exit code ${child.exitCode}`;
        finish(new Error(`Ollama stopped before becoming ready (${reason}).`));
      } else {
        setTimeout(check, 500);
      }
    };
    check();
  });
}

async function startOllamaIfNeeded() {
  if (await isOllamaReachable()) return;

  const executable = findOllamaExecutable();
  const child = spawn(executable, ["serve"], {
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true
  });
  ollamaProcess = child;
  child.stderr.on("data", (chunk) => {
    console.error(`Ollama: ${chunk.toString().trimEnd()}`);
  });

  try {
    await waitForOllama(child);
    console.log("Ollama started by Luna.");
  } catch (error) {
    if (ollamaProcess === child) ollamaProcess = null;
    if (!child.killed) child.kill();
    throw error;
  }
}

function ensureOllama() {
  if (!ollamaStartPromise) {
    ollamaStartPromise = startOllamaIfNeeded().finally(() => {
      ollamaStartPromise = null;
    });
  }
  return ollamaStartPromise;
}

function proxyToOllama(request, response, pathname) {
  ensureOllama().then(() => {
    proxyRequestToOllama(request, response, pathname);
  }).catch((error) => {
    request.resume();
    if (!response.headersSent) {
      respondJson(response, 503, { error: error.message });
    }
    console.error("Luna could not start Ollama:", error.message);
  });
}

function proxyRequestToOllama(request, response, pathname) {
  const target = new URL(pathname, `http://${ollamaHost}:${ollamaPort}`);
  const upstream = http.request(target, {
    method: request.method,
    headers: {
      "Content-Type": request.headers["content-type"] || "application/json",
      "Accept": request.headers.accept || "application/json"
    }
  }, (upstreamResponse) => {
    response.writeHead(upstreamResponse.statusCode || 502, {
      "Content-Type": upstreamResponse.headers["content-type"] || "application/json",
      "Cache-Control": "no-store"
    });
    upstreamResponse.pipe(response);
  });

  upstream.on("error", (error) => {
    if (response.headersSent) {
      response.destroy(error);
      return;
    }
    respondJson(response, 503, { error: "The Ollama service stopped unexpectedly. Please retry." });
    console.warn("Ollama proxy request failed:", error.message);
  });

  response.on("close", () => {
    if (!response.writableEnded) upstream.destroy();
  });
  request.pipe(upstream);
}

function serveStatic(request, response, pathname) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    respondJson(response, 405, { error: "Method not allowed." });
    return;
  }

  let relativePath;
  try {
    relativePath = decodeURIComponent(pathname === "/" ? "/index.html" : pathname);
  } catch {
    respondJson(response, 400, { error: "Invalid URL path." });
    return;
  }

  const filePath = path.resolve(publicRoot, `.${relativePath}`);
  if (!filePath.startsWith(`${publicRoot}${path.sep}`)) {
    respondJson(response, 403, { error: "Forbidden." });
    return;
  }

  fs.stat(filePath, (statError, stats) => {
    if (statError || !stats.isFile()) {
      respondJson(response, 404, { error: "Not found." });
      return;
    }
    const extension = path.extname(filePath).toLowerCase();
    const cacheControl = extension === ".svg" ? "public, max-age=86400" : "no-cache";
    response.writeHead(200, {
      "Content-Length": stats.size,
      "Content-Type": contentTypes[extension] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": cacheControl
    });
    if (request.method === "HEAD") {
      response.end();
      return;
    }
    fs.createReadStream(filePath).pipe(response);
  });
}

const piperWorkerScript = `
import json, sys, wave
from piper_tts import PiperVoice, SynthesisConfig
voice = PiperVoice.load(sys.argv[1])
base_rate = voice.config.sample_rate
EMOTION_PROFILES = {
    "happy":     {"length_scale": 0.94, "noise_scale": 0.78, "noise_w_scale": 0.90, "volume": 1.00, "pitch": 1.06},
    "surprised": {"length_scale": 0.90, "noise_scale": 0.82, "noise_w_scale": 0.92, "volume": 1.00, "pitch": 1.08},
    "sad":       {"length_scale": 1.12, "noise_scale": 0.50, "noise_w_scale": 0.65, "volume": 0.85, "pitch": 0.94},
    "sleepy":    {"length_scale": 1.18, "noise_scale": 0.48, "noise_w_scale": 0.62, "volume": 0.82, "pitch": 0.93},
    "angry":     {"length_scale": 0.88, "noise_scale": 0.85, "noise_w_scale": 0.92, "volume": 1.00, "pitch": 0.97},
    "blush":     {"length_scale": 1.06, "noise_scale": 0.65, "noise_w_scale": 0.78, "volume": 0.94, "pitch": 1.04},
    "relaxed":   {"length_scale": 1.06, "noise_scale": 0.60, "noise_w_scale": 0.74, "volume": 0.94, "pitch": 1.01},
    "neutral":   {"length_scale": 0.96, "noise_scale": 0.667, "noise_w_scale": 0.80, "volume": 1.00, "pitch": 1.00},
}
sys.stdout.write("READY\\n")
sys.stdout.flush()
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        req = json.loads(line)
        prof = EMOTION_PROFILES.get(req.get("emotion", "neutral"), EMOTION_PROFILES["neutral"])
        syn = SynthesisConfig(
            length_scale=prof["length_scale"],
            noise_scale=prof["noise_scale"],
            noise_w_scale=prof["noise_w_scale"],
            volume=prof["volume"],
        )
        with wave.open(req["out"], "wb") as wav_file:
            wav_file.setnchannels(1)
            wav_file.setsampwidth(2)
            wav_file.setframerate(max(8000, int(base_rate * prof["pitch"])))
            voice.synthesize_wav(req["text"], wav_file, syn_config=syn, set_wav_format=False)
        sys.stdout.write("OK\\n")
    except Exception as exc:
        sys.stdout.write("ERR:" + str(exc) + "\\n")
    sys.stdout.flush()
`;

function startPiperWorker() {
  if (piperWorker && piperWorker.ready) return Promise.resolve(piperWorker);
  if (piperWorker && piperWorker.starting) return piperWorker.starting;

  const starting = new Promise((resolve, reject) => {
    const child = spawn(
      process.env.PYTHON_PATH || "python",
      ["-u", "-c", piperWorkerScript, piperVoicePath],
      { stdio: ["pipe", "pipe", "pipe"], windowsHide: true }
    );
    const state = { child, ready: false, starting: null, pendingResolve: null, pendingReject: null };
    let stdoutBuffer = "";

    child.stdout.on("data", (chunk) => {
      stdoutBuffer += chunk.toString();
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() || "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        if (!state.ready && line === "READY") {
          state.ready = true;
          resolve(state);
          continue;
        }
        if (state.pendingResolve) {
          const res = state.pendingResolve;
          const rej = state.pendingReject;
          state.pendingResolve = null;
          state.pendingReject = null;
          if (line === "OK") res();
          else rej(new Error(line));
        }
      }
    });

    child.stderr.on("data", (chunk) => {
      const msg = chunk.toString().trim();
      if (msg) console.warn("Piper:", msg);
    });

    const failAll = (err) => {
      if (piperWorker === state) piperWorker = null;
      if (!state.ready) reject(err);
      if (state.pendingReject) {
        const rej = state.pendingReject;
        state.pendingResolve = null;
        state.pendingReject = null;
        rej(err);
      }
    };
    child.once("error", failAll);
    child.once("exit", (code) => failAll(new Error(`Piper worker exited (${code})`)));
    piperWorker = state;
  });

  if (piperWorker) piperWorker.starting = starting;
  return starting;
}

function synthesizeWithPiper(text, outputPath, emotion = "neutral") {
  const run = async () => {
    const worker = await startPiperWorker();
    await new Promise((resolve, reject) => {
      worker.pendingResolve = resolve;
      worker.pendingReject = reject;
      worker.child.stdin.write(JSON.stringify({ text, out: outputPath, emotion }) + "\n");
    });
  };
  const next = piperQueue.then(run, run);
  piperQueue = next.catch(() => { });
  return next;
}

function synthesizeTamilWithWindows(text, outputPath) {
  return new Promise((resolve, reject) => {
    const safeText = text.replace(/'/g, "''");
    const safeOut = outputPath.replace(/'/g, "''");
    const psScript = [
      "Add-Type -AssemblyName System.Runtime.WindowsRuntime",
      "$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]",
      "$s = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer",
      "$v = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.Language -like 'ta*' } | Select-Object -First 1",
      "if (-not $v) { throw 'NO_TAMIL_VOICE' }",
      "$s.Voice = $v",
      `$op = $s.SynthesizeTextToStreamAsync('${safeText}')`,
      "$task = $asTask.MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream]).Invoke($null, @($op))",
      "$stream = $task.Result",
      "$reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))",
      "$loadOp = $reader.LoadAsync([uint32]$stream.Size)",
      "$loadAsTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]",
      "$loadTask = $loadAsTask.MakeGenericMethod([uint32]).Invoke($null, @($loadOp))",
      "$null = $loadTask.Result",
      "$bytes = New-Object byte[] $stream.Size",
      "$reader.ReadBytes($bytes)",
      `[System.IO.File]::WriteAllBytes('${safeOut}', $bytes)`,
      "$reader.Dispose(); $stream.Dispose(); $s.Dispose()"
    ].join("; ");
    const child = spawn("powershell", ["-NoProfile", "-Command", psScript], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true
    });
    let stderr = "";
    child.stderr.on("data", (c) => { stderr += c.toString(); });
    child.on("close", (code) => {
      if (code === 0 && fs.existsSync(outputPath)) resolve();
      else reject(new Error(stderr.trim() || `Tamil TTS exited with code ${code}`));
    });
    child.on("error", reject);
  });
}

async function synthesizeSpeech(request, response) {
  if (!request.headers["content-type"]?.startsWith("application/json")) {
    respondJson(response, 415, { error: "Speech synthesis requires application/json." });
    request.resume();
    return;
  }

  let payload;
  try {
    payload = await readJsonBody(request, 64 * 1024);
  } catch (error) {
    respondJson(response, error.statusCode || 400, { error: error.message });
    return;
  }

  const rawText = typeof payload?.text === "string" ? payload.text : "";
  const language = payload?.language === "ta" ? "ta" : "en";
  const isTamil = language === "ta" || /[\u0B80-\u0BFF]/.test(rawText);
  if (!isTamil && !fs.existsSync(piperVoicePath)) {
    respondJson(response, 501, { error: "Use offline browser voice for this language." });
    return;
  }
  const cleanedText = rawText
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[*_`~#>\[\]]/g, " ")
    .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2000);

  if (!cleanedText) {
    respondJson(response, 400, { error: "Text is required for speech synthesis." });
    return;
  }

  const emotion = typeof payload?.emotion === "string" ? payload.emotion.toLowerCase() : "neutral";
  const tempFile = path.join(os.tmpdir(), `luna-tts-${crypto.randomUUID()}.wav`);
  try {
    if (isTamil) {
      await synthesizeTamilWithWindows(cleanedText, tempFile);
    } else {
      await synthesizeWithPiper(cleanedText, tempFile, emotion);
    }
    const audioBuffer = await fs.promises.readFile(tempFile);
    if (!audioBuffer.length) {
      respondJson(response, 502, { error: "Offline Piper TTS returned empty audio." });
      return;
    }
    response.writeHead(200, {
      "Content-Type": "audio/wav",
      "Content-Length": audioBuffer.length,
      "Cache-Control": "no-store"
    });
    response.end(audioBuffer);
  } catch (error) {
    console.warn("Luna offline Piper TTS failed:", error.message);
    if (!response.headersSent) {
      respondJson(response, 503, { error: "Offline speech synthesis failed." });
    }
  } finally {
    fs.promises.unlink(tempFile).catch(() => { });
  }
}

const server = http.createServer((request, response) => {
  const requestUrl = new URL(request.url || "/", "http://localhost");
  if (requestUrl.pathname === "/api/tags" && request.method === "GET") {
    proxyToOllama(request, response, requestUrl.pathname);
    return;
  }
  if (requestUrl.pathname === "/api/chat" && request.method === "POST") {
    proxyToOllama(request, response, requestUrl.pathname);
    return;
  }
  if (requestUrl.pathname === "/api/extract" && request.method === "POST") {
    extractAttachment(request, response);
    return;
  }
  if (requestUrl.pathname === "/api/transcribe" && request.method === "POST") {
    transcribeAudio(request, response, requestUrl);
    return;
  }
  if (requestUrl.pathname === "/api/tts" && request.method === "POST") {
    synthesizeSpeech(request, response);
    return;
  }
  if (requestUrl.pathname === "/api/news/status" && request.method === "GET") {
    respondJson(response, 200, newsMemory.getStatus());
    return;
  }
  if (requestUrl.pathname === "/api/tamil-learn/status" && request.method === "GET") {
    respondJson(response, 200, tamilLearning.getStatus());
    return;
  }
  if (requestUrl.pathname === "/api/tamil-learn/settings" && request.method === "POST") {
    readJsonBody(request, 16 * 1024).then((body) => {
      respondJson(response, 200, tamilLearning.updateSettings(body || {}));
    }).catch((err) => respondJson(response, err.statusCode || 400, { error: err.message }));
    return;
  }
  if (requestUrl.pathname === "/api/tamil-learn/sync" && request.method === "POST") {
    tamilLearning.runLearnSync().then((result) => {
      respondJson(response, 200, result);
    }).catch((err) => respondJson(response, 500, { error: err.message }));
    return;
  }
  if (requestUrl.pathname === "/api/tamil-learn/hint" && request.method === "POST") {
    readJsonBody(request, 16 * 1024).then((body) => {
      const hint = tamilLearning.buildLanguageHint(body?.text || "");
      respondJson(response, 200, { hint });
    }).catch((err) => respondJson(response, err.statusCode || 400, { error: err.message }));
    return;
  }
  if (requestUrl.pathname === "/api/news/settings" && request.method === "POST") {
    readJsonBody(request, 16 * 1024).then((body) => {
      respondJson(response, 200, newsMemory.updateSettings(body || {}));
    }).catch((err) => respondJson(response, err.statusCode || 400, { error: err.message }));
    return;
  }
  if (requestUrl.pathname === "/api/news/sync" && request.method === "POST") {
    readJsonBody(request, 16 * 1024).then(async (body) => {
      if (body?.grantPermission === true) newsMemory.updateSettings({ permissionGranted: true });
      const status = newsMemory.getStatus();
      if (!status.settings.permissionGranted && !body?.userApproved) {
        respondJson(response, 403, { error: "User permission is required before syncing web news." });
        return;
      }
      const next = await newsMemory.runSync({
        force: body?.force !== false,
        delayMs: Number.isFinite(body?.delayMs) ? Math.min(15000, Math.max(500, body.delayMs)) : 2000
      });
      respondJson(response, 200, next);
    }).catch((err) => respondJson(response, err.statusCode || 500, { error: err.message }));
    return;
  }
  if (requestUrl.pathname === "/api/news/query" && request.method === "POST") {
    readJsonBody(request, 16 * 1024).then(async (body) => {
      const q = typeof body?.query === "string" ? body.query : "";
      const result = await newsMemory.queryMemory(q);
      respondJson(response, 200, result);
    }).catch((err) => respondJson(response, err.statusCode || 400, { error: err.message }));
    return;
  }
  if (requestUrl.pathname.startsWith("/api/")) {
    respondJson(response, 404, { error: "Unknown local API endpoint." });
    return;
  }
  serveStatic(request, response, requestUrl.pathname);
});

let newsSchedulerTimer = null;

function startNewsScheduler() {
  if (newsSchedulerTimer) return;
  newsSchedulerTimer = setInterval(() => {
    const now = new Date();
    const status = newsMemory.getStatus(now);
    if (!status.settings.autoSyncEnabled || !status.settings.permissionGranted) return;
    if (!status.needsSyncToday || status.syncInProgress) return;
    if (!isWithinSyncWindow(now, status.settings.syncStart, status.settings.syncEnd)) return;
    newsMemory.runSync({ delayMs: 8000, force: false }).catch((err) => {
      console.warn("Luna scheduled news sync failed:", err.message);
    });
  }, 60 * 1000);
}

function stopOwnedOllama() {
  if (newsSchedulerTimer) {
    clearInterval(newsSchedulerTimer);
    newsSchedulerTimer = null;
  }
  if (piperWorker?.child && !piperWorker.child.killed) {
    piperWorker.child.kill();
    piperWorker = null;
  }
  if (!ollamaProcess) return;
  const child = ollamaProcess;
  ollamaProcess = null;
  if (!child.killed) child.kill();
}

server.on("close", stopOwnedOllama);
process.once("SIGINT", () => {
  stopOwnedOllama();
  server.close();
});
process.once("SIGTERM", () => {
  stopOwnedOllama();
  server.close();
});

server.on("error", (error) => {
  console.error(`Luna could not start on ${host}:${port}.`, error.message);
  process.exitCode = 1;
});

function checkOllamaHasModel(modelName = "qwen3-luna") {
  return new Promise((resolve) => {
    const req = http.get({
      hostname: ollamaHost,
      port: ollamaPort,
      path: "/api/tags",
      timeout: 3000
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        try {
          const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          const models = Array.isArray(data?.models) ? data.models : [];
          resolve(models.some((m) => typeof m?.name === "string" && (m.name === modelName || m.name.startsWith(`${modelName}:`))));
        } catch {
          resolve(false);
        }
      });
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function ensureLunaModel() {
  const modelName = "qwen3-luna";
  if (await checkOllamaHasModel(modelName)) return true;
  const modelfilePath = path.join(__dirname, "Modelfile");
  const ggufPath = path.join(__dirname, "models", "Qwen3-1.7B-Q4_K_M.gguf");
  if (!fs.existsSync(modelfilePath) || !fs.existsSync(ggufPath)) return false;
  const executable = findOllamaExecutable();
  if (!executable) return false;
  console.log("Registering local Ollama model qwen3-luna from ./Modelfile...");
  return new Promise((resolve) => {
    const child = spawn(executable, ["create", modelName, "-f", modelfilePath], {
      cwd: __dirname,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true
    });
    child.on("close", (code) => {
      if (code === 0) console.log("Local Ollama model qwen3-luna is registered.");
      else console.warn(`ollama create qwen3-luna exited with code ${code}`);
      resolve(code === 0);
    });
    child.on("error", () => resolve(false));
  });
}

function prewarmOllamaModel(modelName = "qwen3-luna") {
  const payload = JSON.stringify({ model: modelName, messages: [], keep_alive: "30m" });
  const req = http.request({
    hostname: ollamaHost,
    port: ollamaPort,
    path: "/api/chat",
    method: "POST",
    headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) },
    timeout: 5000
  }, (res) => { res.resume(); });
  req.on("error", () => { });
  req.on("timeout", () => req.destroy());
  req.end(payload);
}

server.listen(port, host, () => {
  console.log(`Luna is ready at http://${host}:${port}`);
  startNewsScheduler();
  if (fs.existsSync(piperVoicePath)) {
    startPiperWorker().catch((error) => {
      console.warn("Luna could not pre-warm Piper TTS:", error.message);
    });
  }
  ensureOllama().then(async () => {
    await ensureLunaModel();
    prewarmOllamaModel();
  }).catch((error) => {
    console.error("Luna could not start Ollama:", error.message);
  });
});
