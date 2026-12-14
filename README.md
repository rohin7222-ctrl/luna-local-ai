# Luna

Luna is a responsive English/Tamil personal assistant for everyday planning, writing, organizing ideas, and general questions. It uses the included Qwen3 1.7B 4-bit GGUF through Ollama. The browser does not download the model or send messages to a cloud API; the Node server proxies chat requests to Ollama on this computer.

Chat history is stored in this browser, and the full text conversation is sent to Ollama with each request. The system prompt keeps Luna's personality and selected reply language consistent. Sampling uses temperature 0.75, top-p 0.9, and repeat penalty 1.1. Long conversations still depend on the selected model's context limit. Helpful / needs-work feedback also guides response style. This is prompt context, not model training or weight updates.

Use the **+** button to attach PNG, JPG, WEBP, TXT, MD, CSV, JSON, PDF, or DOCX files (up to 8 MB each and 12 MB total per message). Images are sent to the smallest installed Ollama vision model; documents are extracted locally and included as chat context. Extracted document text is capped at 6,000 characters for low-memory inference and a notice is shown when truncated. Image bytes are not saved in browser history; extracted document text is kept with its chat message.

The microphone records up to 15 seconds in the browser, converts the recording to mono 16 kHz audio, and sends it only to Luna's local Node server. A quantized multilingual Whisper tiny model transcribes English or Tamil locally on the CPU; the server disables remote model downloads. The first run loads the included model files, and later dictation works offline. Replies are read aloud automatically at full volume with an installed local female voice when available for the selected language; otherwise Luna uses that language's installed local voice. Use the speaker control to mute or re-enable voice replies.

## Start the local model

Install [Ollama for Windows](https://ollama.com/download), then open PowerShell in this project folder and run:

```powershell
.\setup-model.ps1
```

The script registers the already-downloaded GGUF as `qwen3-luna` with Luna's personality instructions and default sampling parameters. If you have already created the model, rerun the script to update them. Ollama stores its own model copy. The app sizes the context to the conversation and the model's advertised maximum; longer conversations can use more memory and take longer. Actual speed and memory use still depend on the device and Ollama build.

## Start the website

In the project folder:

```powershell
npm start
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). The Node server starts Ollama automatically if it is not already running; when Luna starts Ollama itself, stopping the Node server also stops that Ollama process. The model picker lists installed local models from smallest to largest and remembers your selection.

The site server uses only Node.js built-ins and binds to `127.0.0.1` by default. To preview it on a phone on the same trusted Wi-Fi network, set `HOST=0.0.0.0` before starting the server and open the computer's LAN address on the phone. This exposes the local Ollama chat proxy to devices on that network; do not use that mode on a public or untrusted network.

The model file is stored locally at `models/Qwen3-1.7B-Q4_K_M.gguf` and is intentionally not bundled into the website. Recent-chat context and model selection do not train weights; RL algorithms and architecture changes require a separate training pipeline and compatible model weights. A native Android port and on-device performance testing are separate next steps.

To keep replies responsive on modest devices, chat sends up to six recent messages, caps the context window at 2,048 tokens, and limits generated replies to 128 tokens. Text appears as soon as the model streams it; older messages remain in browser history but are not resent with every request.

## Offline 3D companion

The companion scene is built locally with Vite and Three.js. Luna's VRM avatar, room, VRMA animations, and Draco decoders are bundled under `luna-fixed/public`; the browser does not fetch 3D assets or libraries from a CDN. The avatar code is loaded separately from the chat interface, and a 3D loading failure does not prevent chatting.

The studio settings include 30 FPS, waist-up framing, and a lite mode that hides the room to reduce rendering work on mobile devices. Luna's relaxed standing idle follows a subtle 10-second VRM humanoid keyframe loop. The other ten poses use local normalized-humanoid keyframes in `luna-fixed/src/avatar/animationData.json`; each pose's loop or one-shot behavior follows that data, and no animation contains mouth or jaw tracks. Luna gives a brief wave about every two idle minutes. 3D rendering requires browser WebGL support. The bundled model and animation files retain their original metadata and licensing terms; preserve those terms if redistributing the assets.
