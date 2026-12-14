"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { extractStreamingReply } = require("../luna-fixed/src/ai/ollamaStream.mjs");

test("extracts a readable reply from an incomplete streamed JSON string", () => {
  const partial = JSON.stringify({ reply: 'Hi "Luna"\nவணக்கம்' }).slice(0, -1);

  assert.equal(extractStreamingReply(partial), 'Hi "Luna"\nவணக்கம்');
});

test("ignores incomplete escape sequences until their full value arrives", () => {
  assert.equal(extractStreamingReply('{"reply":"hello\\u0'), "hello");
  assert.equal(extractStreamingReply('{"reply":"hello\\u0a'), "hello");
  assert.equal(extractStreamingReply('{"reply":"hello\\u0a9'), "hello");
  assert.equal(extractStreamingReply('{"reply":"hello\\u0a9f'), `hello${String.fromCharCode(0x0a9f)}`);
});

test("returns an empty preview until the reply field starts", () => {
  assert.equal(extractStreamingReply('{"emotion":"happy"'), "");
  assert.equal(extractStreamingReply('{"reply":'), "");
});
