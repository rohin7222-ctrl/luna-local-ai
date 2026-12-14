import { normalizeUserText } from "./textNormalizer.mjs";

const emotions = new Set(["neutral", "happy", "sad", "angry", "surprised", "relaxed", "blush"]);
const gestures = new Set(["Relax", "Thinking", "Goodbye", "Clapping", "Jump", "Blush", "Sad", "Angry", "Surprised", "LookAround", "Sleepy"]);
const defaultGesture = {
  neutral: "Relax",
  happy: "Jump",
  sad: "Sad",
  angry: "Angry",
  surprised: "Surprised",
  relaxed: "Relax",
  blush: "Blush"
};

function stripPrivateFormatting(text) {
  return text
    .replace(/<think\b[^>]*>[\s\S]*?(?:<\/think>|$)/gi, "")
    .replace(/<\/think>/gi, "")
    .replace(/```(?:json)?/gi, "")
    .trim();
}

function firstJsonObject(text) {
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < text.length; index += 1) {
      const character = text[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === "\"") inString = false;
        continue;
      }
      if (character === "\"") inString = true;
      else if (character === "{") depth += 1;
      else if (character === "}" && --depth === 0) {
        try {
          const value = JSON.parse(text.slice(start, index + 1));
          if (value && typeof value === "object" && !Array.isArray(value)) return value;
        } catch {
          break;
        }
      }
    }
  }
  return null;
}

function inferReaction(reply, userText = "") {
  const normalizedUser = normalizeUserText(userText);
  const combined = `${userText} ${normalizedUser} ${reply}`.toLowerCase();
  if (/\b(bye|goodbye|see you|see ya|farewell|ttyl)\b|போய் வருகிறேன்|பிரியாவிடை/i.test(combined)) {
    return { emotion: "happy", gesture: "Goodbye" };
  }
  if (/\b(sleep|sleepy|tired|exhausted|good\s?night|yawn|bedtime|nap|drowsy|thookam|thoongu)\b|தூக்கம்|சோர்வு/i.test(combined)) {
    return { emotion: "relaxed", gesture: "Sleepy" };
  }
  if (/\b(congrats|congratulations|well done|proud of|nailed it|awesome job|bravo|applause|clap)\b|வாழ்த்துக்கள்|சூப்பர்/i.test(combined)) {
    return { emotion: "happy", gesture: "Clapping" };
  }
  if (/\b(cute|sweet|blush|love you|crush|pretty|adorable|flatter|handsome)\b|அழகு|பிடிக்கும்|காதல்/i.test(combined) || /😉|😳|🥰|💕/u.test(reply)) {
    return { emotion: "blush", gesture: "Blush" };
  }
  if (/\b(sorry|sad|upset|unhappy|hurt|cry|miss you|lonely|depressed|heartbroken|grief|pain)\b|சோகம்|வருத்தம்|கவலை|அழுகை/i.test(combined) || /😢|😭|😔/u.test(reply)) {
    return { emotion: "sad", gesture: "Sad" };
  }
  if (/\b(angry|annoyed|furious|mad|hate|frustrated|unfair|ugh|irritated)\b|கோபம்|எரிச்சல்/i.test(combined) || /😠|😡/u.test(reply)) {
    return { emotion: "angry", gesture: "Angry" };
  }
  if (/\b(wow|amazing|whoa|omg|unbelievable|shocked|surprise|unexpected|no way)\b|ஆச்சரியம்|அடடா/i.test(combined) || /!{2,}/.test(reply) || /😮|😲|🤯/u.test(reply)) {
    return { emotion: "surprised", gesture: "Surprised" };
  }
  if (/\b(happy|glad|excited|yay|great|wonderful|awesome|fun|haha|lol|good morning|morning)\b|நன்றி|மகிழ்ச்சி|சந்தோஷம்/i.test(combined) || /[😊😄✨🎉]/u.test(reply)) {
    return { emotion: "happy", gesture: "Jump" };
  }
  if (/\b(calm|relax|chill|peaceful|take your time|breathe|rest easy)\b|பரவாயில்லை|நிதானம்|அமைதி/i.test(combined)) {
    return { emotion: "relaxed", gesture: "Relax" };
  }
  return { emotion: "neutral", gesture: "Relax" };
}

export function extractStreamingReaction(rawResponse, userText = "") {
  if (typeof rawResponse !== "string" || !rawResponse) return null;
  const emotionMatch = /"emotion"\s*:\s*"([a-z]+)"/i.exec(rawResponse);
  const gestureMatch = /"gesture"\s*:\s*"([a-z]+)"/i.exec(rawResponse);
  const emotion = emotionMatch && emotions.has(emotionMatch[1]) ? emotionMatch[1] : null;
  const gesture = gestureMatch && gestures.has(gestureMatch[1]) ? gestureMatch[1] : null;
  if (emotion || gesture) {
    const resolvedEmotion = emotion || "neutral";
    return {
      emotion: resolvedEmotion,
      gesture: gesture || defaultGesture[resolvedEmotion]
    };
  }
  if (userText) {
    const inferred = inferReaction("", userText);
    if (inferred.emotion !== "neutral" || inferred.gesture !== "Relax") return inferred;
  }
  return null;
}

export function parseEmotionResponse(rawText, noReplyText = "I couldn't format a reply just now. Please try again.", userText = "") {
  const cleaned = stripPrivateFormatting(typeof rawText === "string" ? rawText : "");
  const parsed = firstJsonObject(cleaned);
  if (parsed && typeof parsed.reply === "string" && parsed.reply.trim()) {
    const reply = parsed.reply.trim();
    const inferred = inferReaction(reply, userText);
    let emotion = emotions.has(parsed.emotion) ? parsed.emotion : inferred.emotion;
    let gesture = gestures.has(parsed.gesture)
      ? parsed.gesture
      : (emotion !== "neutral" ? defaultGesture[emotion] : inferred.gesture);
    if (emotion === "neutral" && inferred.emotion !== "neutral") emotion = inferred.emotion;
    if (gesture === "Relax" && inferred.gesture !== "Relax") gesture = inferred.gesture;
    const intensity = Number.isFinite(parsed.intensity) ? Math.min(1, Math.max(0, parsed.intensity)) : 0.65;
    return { reply, emotion, gesture, intensity };
  }

  if (cleaned.trimStart().startsWith("{")) {
    return { reply: noReplyText, emotion: "neutral", gesture: "Relax", intensity: 0.5 };
  }
  const reply = cleaned.replace(/^\s*["']|["']\s*$/g, "").trim();
  if (!reply) return { reply: noReplyText, emotion: "neutral", gesture: "Relax", intensity: 0.5 };
  const inferred = inferReaction(reply, userText);
  return { reply, emotion: inferred.emotion, gesture: inferred.gesture, intensity: 0.6 };
}
