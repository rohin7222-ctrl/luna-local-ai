"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const parser = import("../luna-fixed/src/ai/lunaEmotionParser.mjs");

test("parses a fenced JSON reply after discarding hidden reasoning", async () => {
  const { parseEmotionResponse } = await parser;
  assert.deepEqual(
    parseEmotionResponse('<think>private thoughts</think>\n```json\n{"reply":"Hello!","emotion":"happy","gesture":"Clapping","intensity":0.8}\n```'),
    { reply: "Hello!", emotion: "happy", gesture: "Clapping", intensity: 0.8 }
  );
});

test("extracts the first valid object and clamps an invalid intensity", async () => {
  const { parseEmotionResponse } = await parser;
  assert.deepEqual(
    parseEmotionResponse('response: {"reply":"Good news","emotion":"happy","gesture":"not-real","intensity":3} trailing'),
    { reply: "Good news", emotion: "happy", gesture: "Jump", intensity: 1 }
  );
});

test("plain text falls back to safe reply and emotion inference", async () => {
  const { parseEmotionResponse } = await parser;
  assert.deepEqual(parseEmotionResponse("I'm so happy for you!"), {
    reply: "I'm so happy for you!",
    emotion: "happy",
    gesture: "Jump",
    intensity: 0.6
  });
});

test("invalid JSON never leaks JSON syntax to the chat", async () => {
  const { parseEmotionResponse } = await parser;
  assert.deepEqual(
    parseEmotionResponse('{"reply": "unfinished', "Try again."),
    { reply: "Try again.", emotion: "neutral", gesture: "Relax", intensity: 0.5 }
  );
});
