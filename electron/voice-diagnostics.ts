import { app } from "electron";
import { closeSync, fstatSync, ftruncateSync, mkdirSync, openSync, writeSync } from "node:fs";
import { join } from "node:path";

const stages = new Set([
  "wake_detected", "stop_detected", "dictation_started", "transcript_ready", "transcript_empty",
  "transcript_rejected", "request_sent", "answer_ready", "playback_requested",
  "playback_started", "playback_done", "followup_open", "followup_voice_detected",
  "followup_expired", "wake_failed", "dictation_failed", "dictation_feed_failed",
  "dictation_start_failed", "dictation_finish_failed", "request_failed", "playback_failed", "error",
]);

/** Records only stage names and a random request ID, never speech or screen content. */
export function recordVoiceStage(stage: unknown, requestId: unknown) {
  if (typeof stage !== "string" || !stages.has(stage) || typeof requestId !== "string" || !/^[\w-]{8,64}$/.test(requestId)) return false;
  try {
    const directory = app.getPath("userData");
    mkdirSync(directory, { recursive: true });
    const file = join(directory, "voice-events.jsonl");
    const descriptor = openSync(file, "a+");
    try {
      if (fstatSync(descriptor).size > 256_000) ftruncateSync(descriptor, 0);
      writeSync(descriptor, `${JSON.stringify({ at: new Date().toISOString(), requestId, stage })}\n`);
    } finally {
      closeSync(descriptor);
    }
    return true;
  } catch {
    return false;
  }
}
