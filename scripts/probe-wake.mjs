// Run the native wake model offscreen on mono 16 kHz PCM16 WAV recordings.
// Example: node scripts/probe-wake.mjs wake.wav background.wav
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { KeywordSpotter } = require("sherpa-onnx-node");
const model = resolve("models/ren-kws");
const threshold = Number(process.env.REN_WAKE_THRESHOLD ?? 0.25);
if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 1) throw new Error("REN_WAKE_THRESHOLD must be between 0 and 1");
const spotter = new KeywordSpotter({
  featConfig: { sampleRate: 16000, featureDim: 80 },
  modelConfig: { transducer: { encoder: join(model, "encoder.onnx"), decoder: join(model, "decoder.onnx"), joiner: join(model, "joiner.onnx") }, tokens: join(model, "tokens.txt"), numThreads: 1, provider: "cpu", debug: 0 },
  keywordsFile: join(model, "keywords.txt"), keywordsThreshold: threshold,
});

function readWav(file) {
  const data = readFileSync(file);
  if (data.toString("ascii", 0, 4) !== "RIFF" || data.toString("ascii", 8, 12) !== "WAVE") throw new Error(`${file}: expected WAV`);
  let format;
  let pcm;
  for (let offset = 12; offset + 8 <= data.length;) {
    const tag = data.toString("ascii", offset, offset + 4);
    const length = data.readUInt32LE(offset + 4);
    if (offset + 8 + length > data.length) throw new Error(`${file}: truncated WAV`);
    if (tag === "fmt ") format = [data.readUInt16LE(offset + 8), data.readUInt16LE(offset + 10), data.readUInt32LE(offset + 12), data.readUInt16LE(offset + 22)];
    if (tag === "data") pcm = data.subarray(offset + 8, offset + 8 + length);
    offset += 8 + length + (length & 1);
  }
  if (!format || format.join() !== "1,1,16000,16" || !pcm || pcm.length % 2) throw new Error(`${file}: expected mono 16 kHz PCM16 WAV`);
  const samples = new Float32Array(pcm.length / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768;
  return samples;
}

function detect(samples) {
  const stream = spotter.createStream();
  const hits = [];
  // Continue with silence so short clips finish decoding as a live microphone would.
  const padded = new Float32Array(samples.length + 16000);
  padded.set(samples);
  for (let i = 0; i < padded.length; i += 2048) {
    stream.acceptWaveform({ samples: padded.subarray(i, i + 2048), sampleRate: 16000 });
    while (spotter.isReady(stream)) spotter.decode(stream);
    const keyword = spotter.getResult(stream).keyword;
    if (keyword) { hits.push({ second: +(i / 16000).toFixed(2), keyword }); spotter.reset(stream); }
  }
  return hits;
}

if (!process.argv[2]) throw new Error("Supply a wake recording path, optionally followed by background audio");
const wake = readWav(process.argv[2]);
const background = process.argv[3] ? readWav(process.argv[3]) : null;
const result = { threshold, wake: detect(wake) };
if (background) {
  result.background = detect(background);
  const mixed = new Float32Array(Math.max(wake.length, background.length));
  for (let i = 0; i < mixed.length; i++) mixed[i] = Math.max(-1, Math.min(1, (wake[i] || 0) * 0.9 + (background[i] || 0) * 0.18));
  result.mixed = detect(mixed);
}
console.log(JSON.stringify(result));
