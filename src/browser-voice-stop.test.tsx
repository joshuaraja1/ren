import { act, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import type { RenBridge } from "./contracts";

type RecognitionResult = { 0: { transcript: string }; isFinal: boolean };

describe("local browser recognition fallback", () => {
  const originalRecognition = (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;

  afterEach(() => {
    window.ren = undefined;
    (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = originalRecognition;
  });

  it.each(["stop", "that's enough", "Hey Ren, stop", "Enough Ren"])("ends a conversation when the user says %s", async (transcript) => {
    let recognition: FakeRecognition | undefined;
    class FakeRecognition {
      continuous = false;
      interimResults = false;
      lang = "";
      processLocally = false;
      onresult: ((event: { results: RecognitionResult[] }) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      start() { recognition = this; }
      stop() {}
    }
    (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = FakeRecognition;
    const stopVoiceConversation = vi.fn(async () => {});
    const ask = vi.fn(async () => ({ answer: "Should not answer", annotations: [], provider: "demo" as const }));
    window.ren = {
      platform: "darwin",
      permissionStatus: async () => ({ ready: true, microphone: "granted", screen: "granted", interaction: "granted" }),
      speechAvailable: async () => false,
      voiceModeStatus: async () => ({ paused: false, alwaysOn: true }),
      stopVoiceConversation,
      speechStop: async () => {},
      setExpanded: async () => {},
      setCompanionVisible: async () => {},
      onFocusSelection: () => () => {},
      ask,
    } as unknown as RenBridge;

    render(<App />);
    await waitFor(() => expect(recognition).toBeDefined());
    await waitFor(() => expect(recognition?.processLocally).toBe(true));
    act(() => recognition?.onresult?.({ results: [{ 0: { transcript }, isFinal: true }] }));
    await waitFor(() => expect(stopVoiceConversation).toHaveBeenCalledOnce());
    expect(ask).not.toHaveBeenCalled();
  });
});
