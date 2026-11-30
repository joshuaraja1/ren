import { describe, expect, it } from "vitest";
import { confirmedWakeQuestion, questionAfterLocalWake } from "./wake-confirmation";

describe("wake transcript confirmation", () => {
  it.each([
    ["Hey Ren, what is this?", "what is this?"],
    ["Hey Ran. Explain this diagram", "Explain this diagram"],
    ["Hey Ryan, tell me more", "tell me more"],
    ["Hey Run, continue", "continue"],
    ["Hey, Wren!", ""],
  ])("accepts a spoken-name variant in %s", (transcript, question) => {
    expect(confirmedWakeQuestion(transcript)).toBe(question);
  });

  it.each(["The show is still playing", "Hey there, what is this?", "Hey Brian, tell me more", "Hey Rain, what is this?", "Hey Ron, what is this?", "Hey Friend, look here", "They ran away"])(
    "rejects ordinary speech in %s", (transcript) => {
      expect(confirmedWakeQuestion(transcript)).toBeNull();
    },
  );
});

describe("speech after a local wake detection", () => {
  it.each([
    ["Can you open the Messages app and the Weather app for me?", "Can you open the Messages app and the Weather app for me?"],
    ["Open Weather", "Open Weather"],
    ["Hey Ren, open Weather", "open Weather"],
    ["Hey Ren", ""],
  ])("keeps the request when cloud transcription says %s", (transcript, expected) => {
    expect(questionAfterLocalWake(transcript)).toBe(expected);
  });

  it.each(["The show is still playing", "The weather is changing tonight", "Hey Brian, tell me more", ""])(
    "rejects ambient speech in %s", (transcript) => {
      expect(questionAfterLocalWake(transcript)).toBeNull();
    },
  );
});
