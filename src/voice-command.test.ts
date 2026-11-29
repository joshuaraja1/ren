import { describe, expect, it } from "vitest";
import { isVoiceStopCommand } from "./voice-command";

describe("spoken stop commands", () => {
  it.each(["stop", "Stop talking!", "that's enough", "that’s enough", "stop the task", "cancel", "goodbye"])("stops on %s", (phrase) => {
    expect(isVoiceStopCommand(phrase)).toBe(true);
  });
  it.each(["stop the video", "tell me how to stop", "what is enough", "stopwatch"])("keeps ordinary questions on %s", (phrase) => {
    expect(isVoiceStopCommand(phrase)).toBe(false);
  });
});
