"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { isAudioSilent, maxAudioBytes, parsePcmWav } = require("../luna-fixed/audio");

function createWav(sampleCount = 4, { format = 1, channels = 1, sampleRate = 16000, bitsPerSample = 16 } = {}) {
  const dataLength = sampleCount * channels * bitsPerSample / 8;
  const buffer = Buffer.alloc(44 + dataLength);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataLength, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(format, 20);
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channels * bitsPerSample / 8, 28);
  buffer.writeUInt16LE(channels * bitsPerSample / 8, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataLength, 40);
  if (bitsPerSample === 16 && sampleCount > 0) {
    buffer.writeInt16LE(-32768, 44);
    if (sampleCount > 1) buffer.writeInt16LE(16384, 46);
  }
  return buffer;
}

test("parses mono 16 kHz PCM samples into normalized model input", () => {
  const samples = parsePcmWav(createWav());
  assert.deepEqual(Array.from(samples), [-1, 0.5, 0, 0]);
});

test("rejects malformed, unsupported, and empty WAV recordings", () => {
  assert.throws(() => parsePcmWav(Buffer.from("not audio")), /WAV recording/);
  assert.throws(() => parsePcmWav(createWav(4, { format: 3 })), /mono, 16-bit PCM/);
  assert.throws(() => parsePcmWav(createWav(4, { channels: 2 })), /mono, 16-bit PCM/);
  assert.throws(() => parsePcmWav(createWav(0)), /between 1 sample and 15 seconds/);
});

test("rejects recordings above the 15-second sample limit", () => {
  const oversized = createWav(maxAudioBytes / 2 + 1);
  assert.throws(() => parsePcmWav(oversized), /15 seconds/);
});

test("recognizes silence without calling the speech model", () => {
  assert.equal(isAudioSilent(new Float32Array(16000)), true);
  assert.equal(isAudioSilent(Float32Array.from([0.1, -0.1])), false);
});
