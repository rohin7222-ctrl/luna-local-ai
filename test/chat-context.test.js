"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { selectRecentMessages } = require("../luna-fixed/src/ai/chatContext.mjs");

test("keeps a bounded recent window for inference without mutating chat history", () => {
  const messages = Array.from({ length: 12 }, (_, index) => ({
    role: index % 2 ? "assistant" : "user",
    content: `message ${index}`
  }));

  assert.deepEqual(selectRecentMessages(messages), messages.slice(-6));
  assert.equal(messages.length, 12);
});

test("keeps the newest prompt while dropping older content that exceeds the prompt budget", () => {
  const messages = [
    { role: "user", content: "x".repeat(10000) },
    { role: "assistant", content: "recent answer" },
    { role: "user", content: "new question" }
  ];

  assert.deepEqual(selectRecentMessages(messages), messages.slice(1));
});

test("keeps the current message even when it alone exceeds the estimate budget", () => {
  const current = { role: "user", content: "x".repeat(10000) };

  assert.deepEqual(selectRecentMessages([current]), [current]);
});
