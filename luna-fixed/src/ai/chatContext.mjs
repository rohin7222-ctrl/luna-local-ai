const maxRecentMessages = 6;
const maxEstimatedTokens = 1024;

export function selectRecentMessages(messages) {
  const recent = [];
  let estimatedTokens = 0;

  for (let index = messages.length - 1; index >= 0 && recent.length < maxRecentMessages; index -= 1) {
    const message = messages[index];
    const text = `${message.content || ""}${message.attachmentContext || ""}`;
    const images = Array.isArray(message.imageData) ? message.imageData.length : Array.isArray(message.images) ? message.images.length : 0;
    const messageTokens = Math.ceil(text.length / 2.5) + images * 512 + 16;
    if (recent.length && estimatedTokens + messageTokens > maxEstimatedTokens) break;
    recent.unshift(message);
    estimatedTokens += messageTokens;
  }

  return recent;
}
