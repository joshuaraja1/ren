// Offscreen voice probe. Supply DEEPGRAM_API_KEY in the environment, then run:
// npm run build:electron && electron scripts/probe-voice.mjs /path/to/mono-16k.wav
// Sends the supplied recording to the configured speech provider; never plays audio or opens a window.
import { app } from "electron";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

function pcm16MonoWav(buffer) {
  if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") throw new Error("Expected a WAV file");
  let format;
  let data;
  for (let offset = 12; offset + 8 <= buffer.length;) {
    const type = buffer.toString("ascii", offset, offset + 4);
    const length = buffer.readUInt32LE(offset + 4);
    if (offset + 8 + length > buffer.length) throw new Error("Truncated WAV file");
    if (type === "fmt ") format = { encoding: buffer.readUInt16LE(offset + 8), channels: buffer.readUInt16LE(offset + 10), rate: buffer.readUInt32LE(offset + 12), bits: buffer.readUInt16LE(offset + 22) };
    if (type === "data") data = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 8 + length + (length & 1);
  }
  if (!format || format.encoding !== 1 || format.channels !== 1 || format.rate !== 16000 || format.bits !== 16 || !data || data.length % 2) throw new Error("Expected mono 16 kHz PCM16 WAV");
  const samples = new Float32Array(data.length / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = data.readInt16LE(i * 2) / 32768;
  return samples;
}

async function main() {
  if (!process.argv[2]) throw new Error("Supply a mono 16 kHz PCM16 WAV path");
  if (!process.env.DEEPGRAM_API_KEY) throw new Error("Set DEEPGRAM_API_KEY to run the offscreen speech probe");
  app.setName("Ren");
  // Keep the signed app's encrypted settings and Chromium profile untouched.
  app.setPath("userData", join(homedir(), "Library", "Application Support", "Ren Voice Probe"));
  await app.whenReady();
  app.dock?.hide();
  const { speechAvailable, startSpeech, feedSpeech, finishSpeech, stopSpeech } = await import("../dist-electron/speech.js");
  const samples = pcm16MonoWav(await readFile(process.argv[2]));
  if (!await speechAvailable()) throw new Error("Speech provider is not configured");
  const events = [];
  try {
    if (!await startSpeech(16000, (event) => events.push(event.error ? "error" : "turn"))) throw new Error("Speech stream did not start");
    const started = Date.now();
    for (let i = 0; i < samples.length; i += 2048) {
      const chunk = samples.subarray(i, i + 2048);
      await delay(Math.max(0, started + (i / 16000) * 1000 - Date.now()));
      await feedSpeech(Array.from(chunk));
    }
    await delay(400);
    const transcript = await finishSpeech();
    const wakeConfirmed = /\bhey[\s,.-]+(?:ren|run|ran|ryan|wren)\b/i.test(transcript);
    console.log(JSON.stringify({ seconds: +(samples.length / 16000).toFixed(2), transcriptReceived: Boolean(transcript), wakeConfirmed, events }));
  } finally { await stopSpeech(); app.quit(); }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : "Voice probe failed"); app.exit(1); });
