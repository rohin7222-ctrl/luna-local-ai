"use strict";

const sampleRate = 16000;
const maxDurationSeconds = 15;
const maxAudioBytes = sampleRate * maxDurationSeconds * 2;

function parsePcmWav(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 44 || buffer.length > maxAudioBytes + 1024) {
    throw new RangeError("Audio must be a non-empty WAV recording no longer than 15 seconds.");
  }
  if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") {
    throw new TypeError("Audio must use the WAV format.");
  }

  let format = null;
  let channels = null;
  let inputSampleRate = null;
  let bitsPerSample = null;
  let dataStart = null;
  let dataLength = null;

  for (let offset = 12; offset + 8 <= buffer.length;) {
    const chunkName = buffer.toString("ascii", offset, offset + 4);
    const chunkLength = buffer.readUInt32LE(offset + 4);
    const chunkStart = offset + 8;
    const chunkEnd = chunkStart + chunkLength;
    if (chunkEnd > buffer.length) throw new TypeError("WAV audio contains an incomplete chunk.");

    if (chunkName === "fmt ") {
      if (chunkLength < 16) throw new TypeError("WAV audio has an invalid format header.");
      format = buffer.readUInt16LE(chunkStart);
      channels = buffer.readUInt16LE(chunkStart + 2);
      inputSampleRate = buffer.readUInt32LE(chunkStart + 4);
      bitsPerSample = buffer.readUInt16LE(chunkStart + 14);
    } else if (chunkName === "data") {
      dataStart = chunkStart;
      dataLength = chunkLength;
    }

    offset = chunkEnd + (chunkLength % 2);
  }

  if (format !== 1 || channels !== 1 || inputSampleRate !== sampleRate || bitsPerSample !== 16) {
    throw new TypeError("WAV audio must be mono, 16-bit PCM sampled at 16 kHz.");
  }
  if (dataStart === null || !dataLength || dataLength % 2 !== 0 || dataLength > maxAudioBytes) {
    throw new TypeError("WAV audio must contain between 1 sample and 15 seconds of audio.");
  }

  const samples = new Float32Array(dataLength / 2);
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = buffer.readInt16LE(dataStart + index * 2) / 32768;
  }
  return samples;
}

function isAudioSilent(samples, threshold = 0.003) {
  if (!(samples instanceof Float32Array) || samples.length === 0) return true;
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  return Math.sqrt(energy / samples.length) < threshold;
}

module.exports = { isAudioSilent, maxAudioBytes, maxDurationSeconds, parsePcmWav, sampleRate };
