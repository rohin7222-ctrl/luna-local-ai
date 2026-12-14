export function extractStreamingReply(rawResponse) {
  const match = /"reply"\s*:\s*"/.exec(rawResponse);
  if (!match) return "";

  const escapes = {
    '"': '"',
    "\\": "\\",
    "/": "/",
    b: "\b",
    f: "\f",
    n: "\n",
    r: "\r",
    t: "\t"
  };
  let reply = "";
  let index = match.index + match[0].length;
  while (index < rawResponse.length) {
    const character = rawResponse[index];
    index += 1;
    if (character === '"') return reply;
    if (character !== "\\") {
      reply += character;
      continue;
    }

    if (index >= rawResponse.length) break;
    const escaped = rawResponse[index];
    index += 1;
    if (Object.prototype.hasOwnProperty.call(escapes, escaped)) {
      reply += escapes[escaped];
      continue;
    }
    if (escaped === "u") {
      const code = rawResponse.slice(index, index + 4);
      if (!/^[\da-f]{4}$/i.test(code)) break;
      reply += String.fromCharCode(Number.parseInt(code, 16));
      index += 4;
      continue;
    }
    break;
  }
  return reply;
}

export async function readOllamaStream(response, onToken, signal, streamError) {
  if (!response.ok) {
    let detail = "";
    try {
      const body = await response.json();
      detail = typeof body.error === "string" ? ` ${body.error}` : "";
    } catch {
      detail = "";
    }
    throw new Error(detail || `Ollama returned HTTP ${response.status}.`);
  }
  if (!response.body) throw new Error(streamError);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let receivedDone = false;

  function processLine(line) {
    const value = line.trim();
    if (!value) return;
    let item;
    try {
      item = JSON.parse(value);
    } catch {
      throw new Error("Ollama returned an invalid streaming response.");
    }
    if (typeof item.error === "string") throw new Error(item.error);
    if (typeof item.message?.content === "string" && item.message.content) onToken(item.message.content);
    if (item.done === true) receivedDone = true;
  }

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    pending += decoder.decode(value, { stream: true });
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() || "";
    for (const line of lines) processLine(line);
  }
  pending += decoder.decode();
  if (pending.trim()) processLine(pending);
  if (!receivedDone && !signal.aborted) throw new Error(streamError);
}
