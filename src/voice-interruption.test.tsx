import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import type { AskResponse, RenBridge, VoiceMode } from "./contracts";
import type { AgentJobSnapshot } from "../electron/agent-jobs";

type AudioProcess = (event: { inputBuffer: { getChannelData(index: number): Float32Array } }) => void;

const originalAudioContext = globalThis.AudioContext;
const originalMediaDevices = navigator.mediaDevices;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => { resolve = complete; });
  return { promise, resolve };
}

function response(answer: string): AskResponse {
  return { answer, annotations: [], provider: "vision" };
}

function makeHarness(transcripts: string[], ask: RenBridge["ask"]) {
  let processAudio: AudioProcess | null = null;
  let activateVoice: (() => void) | null = null;
  let voiceModeChanged: ((mode: VoiceMode) => void) | null = null;
  let speechData: ((data: { id: string; chunk?: string; done?: boolean; error?: string }) => void) | null = null;
  let agentJobUpdate: ((snapshot: AgentJobSnapshot) => void) | null = null;
  const stoppedSources: Array<ReturnType<typeof vi.fn>> = [];
  const audioSources: Array<{ onended: (() => void) | null }> = [];
  const audioContexts: Array<{ state: string }> = [];

  class FakeAudioContext {
    constructor() { audioContexts.push(this); }
    sampleRate = 48_000;
    currentTime = 0;
    state = "running";
    destination = {};
    createMediaStreamSource() { return { connect() {} }; }
    createScriptProcessor() {
      return {
        connect() {}, disconnect() {},
        get onaudioprocess() { return processAudio; },
        set onaudioprocess(listener: AudioProcess | null) { processAudio = listener; },
      };
    }
    createBuffer(_channels: number, samples: number, sampleRate: number) {
      return { duration: samples / sampleRate, getChannelData: () => new Float32Array(samples) };
    }
    createBufferSource() {
      const stop = vi.fn();
      stoppedSources.push(stop);
      const source: { buffer: null; onended: (() => void) | null; connect(): void; disconnect(): void; start(): void; stop: typeof stop } =
        { buffer: null, onended: null, connect() {}, disconnect() {}, start() {}, stop };
      audioSources.push(source);
      return source;
    }
    async resume() { this.state = "running"; }
    async suspend() { this.state = "suspended"; }
    async close() {}
  }

  globalThis.AudioContext = FakeAudioContext as unknown as typeof AudioContext;
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
  });

  const speechStart = vi.fn(async () => true);
  const speechFeed = vi.fn(async (_samples: number[]) => true);
  const speechFinish = vi.fn(async () => transcripts.shift() ?? "");
  const wakeFeed = vi.fn(async (_samples: number[]): Promise<boolean | string> => false);
  const wakeStop = vi.fn(async () => {});
  const voiceDiagnostic = vi.fn();
  const speechStop = vi.fn(async () => {});
  const cancelSpeech = vi.fn(async () => true);
  const cancelAsk = vi.fn(async () => true);
  const stopVoiceConversation = vi.fn(async () => {});
  const speak = vi.fn(async (_id: string, _text: string) => true);
  const captureContext = vi.fn(async () => ({ frames: [], pointer: { x: .5, y: .5 }, contextToken: "test-context" }));
  const runningJob: AgentJobSnapshot = {
    id: "job-one", task: "research electric motors", status: "running", stage: "researching",
    completedSteps: 0, totalSteps: 2, scope: "current screen + web",
  };
  const startAgentJob = vi.fn(async () => runningJob);
  const cancelAgentJob = vi.fn(async () => true);

  window.ren = {
    platform: "darwin",
    permissionStatus: async () => ({ ready: true, microphone: "granted", screen: "granted", interaction: "granted" }),
    primarySource: async () => ({ id: "screen", name: "Main display", thumbnail: "" }),
    wakeAvailable: async () => true,
    wakeStart: async () => true,
    wakeStop,
    wakeFeed,
    voiceDiagnostic,
    speechAvailable: async () => true,
    speechStart, speechFeed, speechFinish, speechStop,
    onSpeechData: (listener: typeof speechData) => { speechData = listener; return () => { speechData = null; }; },
    speak, cancelSpeech, cancelAsk, stopVoiceConversation, captureContext, ask, startAgentJob, cancelAgentJob,
    onAgentJobUpdate: (listener: typeof agentJobUpdate) => { agentJobUpdate = listener; return () => { agentJobUpdate = null; }; },
    onFocusSelection: () => () => {},
    onActivateVoice: (listener: () => void) => { activateVoice = listener; return () => { activateVoice = null; }; },
    onVoiceModeChanged: (listener: (mode: VoiceMode) => void) => { voiceModeChanged = listener; return () => { voiceModeChanged = null; }; },
    setExpanded: async () => {}, setCompanionVisible: async () => {},
  } as unknown as RenBridge;

  const frame = (level: number) => ({ inputBuffer: { getChannelData: () => new Float32Array(2048).fill(level) } });
  const feedFrames = (count: number, level = .03) => {
    act(() => { for (let index = 0; index < count; index += 1) processAudio?.(frame(level)); });
  };

  return {
    renderApp: () => render(<App />),
    speechStart, speechFeed, speechStop, speechFinish, wakeFeed, wakeStop, voiceDiagnostic, cancelSpeech, cancelAsk, stopVoiceConversation, speak, captureContext, stoppedSources, audioSources, audioContexts,
    startAgentJob, cancelAgentJob, runningJob,
    get processAudio() { return processAudio; },
    get speechData() { return speechData; },
    activate: () => act(() => { activateVoice?.(); }),
    setVoiceMode: (mode: VoiceMode) => act(() => { voiceModeChanged?.(mode); }),
    emitAgentJob: (snapshot: AgentJobSnapshot) => act(() => { agentJobUpdate?.(snapshot); }),
    feedFrames,
    silence: () => act(() => { processAudio?.(frame(0)); }),
  };
}

async function finishUtterance(harness: ReturnType<typeof makeHarness>, advance: () => void) {
  harness.feedFrames(3);
  advance();
  harness.silence();
}

afterEach(() => {
  window.ren = undefined;
  globalThis.AudioContext = originalAudioContext;
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: originalMediaDevices });
  vi.restoreAllMocks();
});

describe("voice interruption and follow-ups", () => {
  it("clears a failed request from the sliver and keeps voice available", async () => {
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const errorTimeouts: Array<() => void> = [];
    const realSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation((handler, timeout, ...args) => {
      if (timeout === 8_000 && typeof handler === "function") {
        errorTimeouts.push(() => (handler as (...values: unknown[]) => void)(...args));
        return 0 as ReturnType<typeof setTimeout>;
      }
      return realSetTimeout(handler, timeout, ...args);
    });
    const ask = vi.fn(async () => { throw new Error("The app could not be closed."); });
    const harness = makeHarness(["Close the two apps"], ask as RenBridge["ask"]);
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.activate();
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledOnce());
    harness.feedFrames(3);
    now += 2_100;
    harness.silence();
    await waitFor(() => expect(ask).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByRole("button", { name: /start speaking to ren/i })).toHaveTextContent("Needs attention"));
    expect(errorTimeouts).toHaveLength(1);
    act(() => errorTimeouts[0]());
    expect(screen.getByRole("button", { name: /start speaking to ren/i })).toHaveTextContent("Follow up");
    expect(harness.voiceDiagnostic.mock.calls.map(([stage]) => stage)).toContain("request_failed");
  });

  it("stops retrying the wake engine after a native feed failure", async () => {
    const ask = vi.fn(async () => response("unused"));
    const harness = makeHarness([], ask as RenBridge["ask"]);
    harness.wakeFeed.mockRejectedValueOnce(new Error("Native wake engine closed"));
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.feedFrames(1);
    await waitFor(() => expect(harness.wakeStop).toHaveBeenCalled());
    harness.feedFrames(12);
    expect(harness.wakeFeed).toHaveBeenCalledTimes(1);
    expect(ask).not.toHaveBeenCalled();
  });

  it("hears Hey Ren stop while speaking and cancels playback before it finishes", async () => {
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const ask = vi.fn(async () => response("A long explanation that Ren is still speaking."));
    const harness = makeHarness(["Explain this", "Hey Ren, stop"], ask as RenBridge["ask"]);
    harness.wakeFeed.mockResolvedValueOnce(true);
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.activate();
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledOnce());
    harness.feedFrames(3);
    now += 2_100;
    harness.silence();
    await waitFor(() => expect(harness.speak).toHaveBeenCalledOnce());
    // Ren is still playing its first reply. Its own playback suppression must
    // not block a new wake phrase from the user.
    harness.feedFrames(1);
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledTimes(2));
    expect(harness.cancelSpeech).not.toHaveBeenCalled();
    now += 2_100;
    harness.silence();
    await waitFor(() => expect(harness.speechFinish).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(harness.cancelSpeech).toHaveBeenCalled());
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it.each(["HEY_STOP", "STOP_REN", "ENOUGH_REN", "REN_STOP", "STOP", "THATS_ENOUGH"])("cancels playback immediately for local %s", async (keyword) => {
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const ask = vi.fn(async () => response("A long explanation."));
    const harness = makeHarness(["Explain this"], ask as RenBridge["ask"]);
    harness.wakeFeed.mockResolvedValueOnce(keyword).mockResolvedValueOnce("HEY_REN");
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.activate();
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledOnce());
    await finishUtterance(harness, () => { now += 2_100; });
    await waitFor(() => expect(harness.speak).toHaveBeenCalledOnce());
    harness.feedFrames(1);
    await waitFor(() => expect(harness.cancelSpeech).toHaveBeenCalledOnce());
    await waitFor(() => expect(harness.stopVoiceConversation).toHaveBeenCalledOnce());
    expect(screen.getByRole("button", { name: /start speaking to ren/i })).toHaveTextContent("Ready");
    expect(harness.speechStart).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledOnce();
    expect(harness.voiceDiagnostic.mock.calls.map(([stage]) => stage)).toContain("stop_detected");
    harness.feedFrames(1);
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledTimes(2));
  });

  it.each(["STOP", "THATS_ENOUGH"])("ignores local %s while idle", async (keyword) => {
    const ask = vi.fn(async () => response("No request."));
    const harness = makeHarness([], ask as RenBridge["ask"]);
    harness.wakeFeed.mockResolvedValueOnce(keyword);
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.feedFrames(1);
    await waitFor(() => expect(harness.wakeFeed).toHaveBeenCalled());
    expect(harness.speechStart).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
  });

  it("returns to Ready before the backend finishes turning off hands-free mode", async () => {
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const backendStop = deferred<void>();
    const harness = makeHarness(["Explain this"], vi.fn(async () => response("A long explanation.")) as RenBridge["ask"]);
    harness.stopVoiceConversation.mockImplementationOnce(() => backendStop.promise);
    harness.wakeFeed.mockResolvedValueOnce("STOP_REN").mockResolvedValueOnce("HEY_REN");
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.activate();
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledOnce());
    await finishUtterance(harness, () => { now += 2_100; });
    await waitFor(() => expect(harness.speak).toHaveBeenCalledOnce());
    harness.feedFrames(1);
    await waitFor(() => expect(harness.cancelSpeech).toHaveBeenCalledOnce());
    expect(screen.getByRole("button", { name: /start speaking to ren/i })).toHaveTextContent("Ready");
    expect(harness.stopVoiceConversation).toHaveBeenCalledOnce();
    harness.feedFrames(1);
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledTimes(2));
    await act(async () => backendStop.resolve());
  });

  it("bounds the playback pause during sustained background speech and waits for quiet before rearming", async () => {
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    let resumeProbe: (() => void) | undefined;
    let probeCount = 0;
    const realSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation((handler, timeout, ...args) => {
      if (timeout === 1_800 && typeof handler === "function") {
        probeCount += 1;
        resumeProbe = () => (handler as (...values: unknown[]) => void)(...args);
        return 0 as ReturnType<typeof setTimeout>;
      }
      return realSetTimeout(handler, timeout, ...args);
    });
    const ask = vi.fn(async () => response("A long answer."));
    const harness = makeHarness(["Explain this"], ask as RenBridge["ask"]);
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.activate();
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledOnce());
    await finishUtterance(harness, () => { now += 2_100; });
    await waitFor(() => expect(harness.speak).toHaveBeenCalledOnce());
    harness.feedFrames(5);
    expect(harness.audioContexts[1].state).toBe("suspended");
    harness.feedFrames(30);
    expect(probeCount).toBe(1);
    expect(resumeProbe).toBeTypeOf("function");
    act(() => resumeProbe?.());
    expect(harness.audioContexts[1].state).toBe("running");
    harness.feedFrames(30);
    expect(harness.audioContexts[1].state).toBe("running");
    expect(probeCount).toBe(1);
    harness.feedFrames(5, 0);
    harness.feedFrames(5);
    expect(harness.audioContexts[1].state).toBe("suspended");
    expect(probeCount).toBe(2);
    expect(harness.cancelSpeech).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledOnce();
  });

  it("resumes an answer after background audio produces an unconfirmed wake hit", async () => {
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const ask = vi.fn(async () => response("The wheel turns on an axle."));
    const harness = makeHarness(["Explain the wheel", "The show is still playing"], ask as RenBridge["ask"]);
    harness.wakeFeed.mockResolvedValueOnce(true);
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.activate();
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledOnce());
    harness.feedFrames(3);
    now += 2_100;
    harness.silence();
    await waitFor(() => expect(harness.speak).toHaveBeenCalledOnce());
    harness.feedFrames(1);
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledTimes(2));
    expect(harness.cancelSpeech).not.toHaveBeenCalled();
    now += 2_100;
    harness.silence();
    await waitFor(() => expect(harness.speechFinish).toHaveBeenCalledTimes(2));
    expect(harness.cancelSpeech).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledTimes(1);
    const [speechId] = harness.speak.mock.calls[0];
    act(() => { harness.speechData?.({ id: speechId, chunk: btoa("\0".repeat(4096)), done: true }); });
    act(() => { harness.audioSources[0].onended?.(); });
    await waitFor(() => expect(harness.voiceDiagnostic.mock.calls.map(([stage]) => stage)).toContain("playback_done"));
  });

  it("resumes an answer if the wake confirmation speech stream cannot open", async () => {
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const ask = vi.fn(async () => response("This answer should continue."));
    const harness = makeHarness(["Explain this"], ask as RenBridge["ask"]);
    harness.speechStart.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    harness.wakeFeed.mockResolvedValueOnce(true);
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.activate();
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledOnce());
    harness.feedFrames(3);
    now += 2_100;
    harness.silence();
    await waitFor(() => expect(harness.speak).toHaveBeenCalledOnce());
    harness.feedFrames(1);
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledTimes(2));
    expect(harness.cancelSpeech).not.toHaveBeenCalled();
    const [speechId] = harness.speak.mock.calls[0];
    act(() => { harness.speechData?.({ id: speechId, chunk: btoa("\0".repeat(4096)), done: true }); });
    act(() => { harness.audioSources[0].onended?.(); });
    await waitFor(() => expect(harness.voiceDiagnostic.mock.calls.map(([stage]) => stage)).toContain("playback_done"));
  });

  it("ignores a false local wake hit from a show and answers only after Hey Ren is transcribed", async () => {
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const ask = vi.fn(async () => response("The wheel turns on an axle."));
    const harness = makeHarness(["The show is still playing", "Hey Run, explain the wheel"], ask as RenBridge["ask"]);
    harness.wakeFeed.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.feedFrames(1);
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledTimes(1));
    now += 2_100;
    harness.silence();
    await waitFor(() => expect(harness.speechFinish).toHaveBeenCalledTimes(1));
    expect(ask).not.toHaveBeenCalled();
    expect(harness.speak).not.toHaveBeenCalled();

    harness.feedFrames(1);
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledTimes(2));
    now += 2_100;
    harness.silence();
    await waitFor(() => expect(ask).toHaveBeenCalledWith(expect.objectContaining({ question: "explain the wheel" })));
  });

  it("answers after local Hey Ren detection when cloud dictation omits the wake words", async () => {
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const ask = vi.fn(async () => response("Opening both apps."));
    const harness = makeHarness(["Can you open the Messages app and the Weather app for me?"], ask as RenBridge["ask"]);
    harness.wakeFeed.mockResolvedValueOnce("HEY_REN");
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.feedFrames(1);
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledOnce());
    now += 2_100;
    harness.silence();
    await waitFor(() => expect(ask).toHaveBeenCalledWith(expect.objectContaining({ question: "Can you open the Messages app and the Weather app for me?" })));
    expect(harness.voiceDiagnostic.mock.calls.map(([stage]) => stage)).not.toContain("transcript_rejected");
  });

  it("preserves the wake audio when the native detector responds after later microphone frames", async () => {
    const pendingWake = deferred<boolean | string>();
    const ask = vi.fn(async () => response("The answer."));
    const harness = makeHarness(["Hey Ren, explain this"], ask as RenBridge["ask"]);
    harness.wakeFeed.mockImplementationOnce(() => pendingWake.promise);
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.feedFrames(1, .09);
    await waitFor(() => expect(harness.wakeFeed).toHaveBeenCalledOnce());
    // Simulate slow KWS IPC under load. The live microphone ring moves on,
    // but the first batch still contains the user's wake phrase.
    harness.feedFrames(75, .03);
    await act(async () => pendingWake.resolve("HEY_REN"));
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledOnce());
    await waitFor(() => expect(harness.speechFeed).toHaveBeenCalled());
    expect(harness.speechFeed.mock.calls.some(([samples]) => Math.abs(samples[0] - .09) < .001)).toBe(true);
  });

  it("preserves speech between a standalone wake phrase and the next dictation stream", async () => {
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const firstTranscript = deferred<string>();
    const ask = vi.fn(async () => response("The answer."));
    const harness = makeHarness(["How does the engine work?"], ask as RenBridge["ask"]);
    harness.speechFinish.mockImplementationOnce(() => firstTranscript.promise);
    harness.wakeFeed.mockResolvedValueOnce(true);
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.feedFrames(1);
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledOnce());
    now += 2_100;
    harness.silence();
    await waitFor(() => expect(harness.speechFinish).toHaveBeenCalledOnce());

    harness.feedFrames(3);
    await act(async () => firstTranscript.resolve("Hey Ren"));
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(harness.speechFeed.mock.calls.length).toBeGreaterThanOrEqual(3));
    expect(harness.speechFeed.mock.calls.filter(([samples]) => Math.abs(samples[0] - .03) < .001)).toHaveLength(4);
    now += 2_100;
    harness.silence();
    await waitFor(() => expect(ask).toHaveBeenCalledWith(expect.objectContaining({ question: "How does the engine work?" })));
  });

  it("keeps consecutive wake audio while the detector is processing", async () => {
    const first = deferred<boolean>();
    const harness = makeHarness([], vi.fn(async () => response("unused")) as RenBridge["ask"]);
    harness.wakeFeed.mockImplementationOnce(() => first.promise);
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.feedFrames(1);
    await waitFor(() => expect(harness.wakeFeed).toHaveBeenCalledTimes(1));
    harness.feedFrames(4);
    expect(harness.wakeFeed).toHaveBeenCalledTimes(1);
    await act(async () => first.resolve(false));
    await waitFor(() => expect(harness.wakeFeed).toHaveBeenCalledTimes(2));
    expect(harness.wakeFeed.mock.calls[1][0]).toHaveLength(8192);
  });

  it("accepts a contextual follow-up after Hey Ren, then returns to wake-only after silence", async () => {
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const sessionTimeouts: Array<() => void> = [];
    const realSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation((handler, timeout, ...args) => {
      if (timeout === 15_000 && typeof handler === "function") {
        sessionTimeouts.push(() => (handler as (...values: unknown[]) => void)(...args));
        return 0 as ReturnType<typeof setTimeout>;
      }
      return realSetTimeout(handler, timeout, ...args);
    });
    const ask = vi.fn(async ({ question }: { question: string }) => ({
      ...response(question.toLowerCase() === "explain the engine" ? "The engine drives the fan." : "It moves air downward."),
      followUps: ["What does the fan do?"],
    }));
    const harness = makeHarness(["Hey Ren, explain the engine", "And the fan?"], ask as RenBridge["ask"]);
    harness.wakeFeed.mockResolvedValueOnce(true);
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.feedFrames(1);
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledOnce());
    now += 2_100;
    harness.silence();
    await waitFor(() => expect(harness.speak).toHaveBeenCalledOnce());
    // A long spoken answer must not consume the follow-up window.
    now += 20_000;
    const [firstSpeechID] = harness.speak.mock.calls[0];
    act(() => { harness.speechData?.({ id: firstSpeechID, chunk: btoa("\0".repeat(4096)), done: true }); });
    act(() => { harness.audioSources[0].onended?.(); });
    await waitFor(() => expect(sessionTimeouts).toHaveLength(1));
    expect(harness.voiceDiagnostic.mock.calls.map(([stage]) => stage)).toEqual(expect.arrayContaining([
      "wake_detected", "dictation_started", "transcript_ready", "request_sent",
      "answer_ready", "playback_requested", "playback_started", "playback_done", "followup_open",
    ]));
    expect(screen.getByRole("button", { name: /start speaking to ren/i })).toHaveTextContent("Follow up");
    now += 350;
    harness.feedFrames(5);
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledTimes(2));
    const followUpStages = harness.voiceDiagnostic.mock.calls;
    const detected = followUpStages.find(([stage]) => stage === "followup_voice_detected");
    expect(detected).toBeDefined();
    expect(followUpStages.filter(([stage, requestId]) => stage === "dictation_started" && requestId === detected?.[1])).toHaveLength(1);
    expect(harness.wakeFeed).toHaveBeenCalledOnce();
    now += 2_100;
    harness.silence();
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({
      question: "And the fan?",
      inputMode: "voice",
      history: expect.arrayContaining([expect.objectContaining({ role: "assistant", content: "The engine drives the fan." })]),
    }));
    await waitFor(() => expect(harness.speak).toHaveBeenCalledTimes(2));
    const [secondSpeechID] = harness.speak.mock.calls[1];
    act(() => { harness.speechData?.({ id: secondSpeechID, chunk: btoa("\0".repeat(4096)), done: true }); });
    act(() => { harness.audioSources[1].onended?.(); });
    await waitFor(() => expect(sessionTimeouts).toHaveLength(2));
    act(() => { sessionTimeouts[1](); });
    expect(harness.voiceDiagnostic.mock.calls.map(([stage]) => stage)).toContain("followup_expired");
    expect(screen.getByRole("button", { name: /start speaking to ren/i })).toHaveTextContent("Ready");
    harness.feedFrames(5);
    expect(harness.speechStart).toHaveBeenCalledTimes(2);
  });

  it("turns off hands-free listening and cancels active dictation on the second toggle", async () => {
    const ask = vi.fn(async () => response("unused"));
    const harness = makeHarness(["A line from the show"], ask as RenBridge["ask"]);
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.setVoiceMode({ paused: false, alwaysOn: true });
    harness.feedFrames(5);
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledOnce());
    harness.setVoiceMode({ paused: false, alwaysOn: false });
    await waitFor(() => expect(harness.speechStop).toHaveBeenCalled());
    harness.feedFrames(6);
    expect(ask).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /start speaking to ren/i })).toBeVisible();
  });

  it("uses a second voice shortcut press to finish dictation without enabling Always On", async () => {
    const harness = makeHarness([""], vi.fn(async () => response("unused")) as RenBridge["ask"]);
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.activate();
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledOnce());
    harness.activate();
    await waitFor(() => expect(harness.speechFinish).toHaveBeenCalledOnce());
    expect(harness.speechStart).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: /start speaking to ren/i }), { shiftKey: true });
    expect(await screen.findByText(/hey ren only/i)).toBeVisible();
  });

  it("leaves Speaking and exposes an error if Deepgram never sends audio", async () => {
    let now = 8_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const idleCallbacks: Array<() => void> = [];
    const realSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation((handler, timeout, ...args) => {
      if (timeout === 20_000 && typeof handler === "function") {
        idleCallbacks.push(() => (handler as (...values: unknown[]) => void)(...args));
        return 0 as ReturnType<typeof setTimeout>;
      }
      return realSetTimeout(handler, timeout, ...args);
    });
    const harness = makeHarness(["Explain bicycles"], vi.fn(async () => response("The pedals turn a chain.")) as RenBridge["ask"]);
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.activate();
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledOnce());
    await finishUtterance(harness, () => { now += 2_100; });
    await waitFor(() => expect(harness.speak).toHaveBeenCalledOnce());
    const [speechID] = harness.speak.mock.calls[0];
    expect(idleCallbacks.length).toBeGreaterThan(0);
    act(() => idleCallbacks.at(-1)?.());
    await waitFor(() => expect(harness.cancelSpeech).toHaveBeenCalledWith(speechID));
    expect(screen.getByRole("alert")).toHaveTextContent("voice stopped responding");
  });

  it("keeps a newly started recording when the initial voice-mode status arrives", async () => {
    const status = deferred<VoiceMode>();
    const harness = makeHarness([], vi.fn(async () => response("unused")) as RenBridge["ask"]);
    window.ren!.voiceModeStatus = () => status.promise;
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.activate();
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledOnce());
    await act(async () => { status.resolve({ paused: false, alwaysOn: false }); });
    expect(harness.speechStop).not.toHaveBeenCalled();
  });

  it("cuts off narration when the user speaks, then sends the follow-up with prior answer history", async () => {
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const ask = vi.fn(async ({ question }: { question: string }) => response(
      question === "Explain the engine" ? "The engine drives the fan." : "The fan moves air downward.",
    ));
    const harness = makeHarness(["Explain the engine", "What about the fan?"], ask as RenBridge["ask"]);
    window.ren!.voiceModeStatus = async () => ({ paused: false, alwaysOn: true });
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.activate();
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledTimes(1));
    await finishUtterance(harness, () => { now += 2_100; });
    await waitFor(() => expect(harness.speak).toHaveBeenCalledTimes(1));

    const [firstSpeechID] = harness.speak.mock.calls[0];
    const heldAudio = btoa("\0".repeat(4096));
    act(() => { harness.speechData?.({ id: firstSpeechID, chunk: heldAudio, done: true }); });
    expect(harness.stoppedSources).toHaveLength(1);
    expect(harness.stoppedSources[0]).not.toHaveBeenCalled();

    harness.feedFrames(5);
    await waitFor(() => expect(harness.cancelSpeech).toHaveBeenCalledWith(firstSpeechID));
    expect(harness.stoppedSources[0]).toHaveBeenCalledOnce();
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledTimes(2));
    expect(harness.cancelAsk).not.toHaveBeenCalled();

    now += 2_100;
    harness.silence();
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({
      question: "What about the fan?",
      history: expect.arrayContaining([
        expect.objectContaining({ role: "user", content: "Explain the engine" }),
        expect.objectContaining({ role: "assistant", content: "The engine drives the fan." }),
      ]),
    }));
    await waitFor(() => expect(harness.speak).toHaveBeenCalledTimes(2));
  });

  it("cancels an in-flight answer and ignores its late completion after a new utterance", async () => {
    let now = 20_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const firstAnswer = deferred<AskResponse>();
    const ask = vi.fn(({ question }: { question: string }) => question === "First question"
      ? firstAnswer.promise
      : Promise.resolve(response("The new answer.")));
    const harness = makeHarness(["First question", "New question"], ask as RenBridge["ask"]);
    window.ren!.voiceModeStatus = async () => ({ paused: false, alwaysOn: true });
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.activate();
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledTimes(1));
    await finishUtterance(harness, () => { now += 2_100; });
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));

    harness.feedFrames(5);
    await waitFor(() => expect(harness.cancelAsk).toHaveBeenCalledExactlyOnceWith(expect.any(String)));
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledTimes(2));
    await act(async () => { firstAnswer.resolve(response("A stale answer that must never speak.")); });
    expect(harness.speak).not.toHaveBeenCalled();

    now += 2_100;
    harness.silence();
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(harness.speak).toHaveBeenCalledTimes(1));
    expect(harness.speak).toHaveBeenCalledWith(expect.any(String), "The new answer.");
    expect(harness.speak).not.toHaveBeenCalledWith(expect.any(String), "A stale answer that must never speak.");
  });

  it("stops a running agent job on speech and ignores its late update while answering the new request", async () => {
    let now = 30_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const ask = vi.fn(async () => response("Here is the new answer."));
    const harness = makeHarness(["Start a job to research electric motors", "Explain the diagram instead"], ask as RenBridge["ask"]);
    window.ren!.voiceModeStatus = async () => ({ paused: false, alwaysOn: true });
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.activate();
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledTimes(1));
    await finishUtterance(harness, () => { now += 2_100; });
    await waitFor(() => expect(harness.startAgentJob).toHaveBeenCalledWith({
      task: "research electric motors", contextToken: "test-context",
    }));
    harness.emitAgentJob(harness.runningJob);

    harness.feedFrames(5);
    await waitFor(() => expect(harness.cancelAgentJob).toHaveBeenCalledWith("job-one"));
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledTimes(2));
    harness.emitAgentJob({ ...harness.runningJob, status: "completed", answer: "The old job finished too late." });
    expect(harness.speak).not.toHaveBeenCalledWith(expect.any(String), "The old job finished too late.");

    now += 2_100;
    harness.silence();
    await waitFor(() => expect(ask).toHaveBeenCalledWith(expect.objectContaining({ question: "Explain the diagram instead" })));
    await waitFor(() => expect(harness.speak).toHaveBeenCalledWith(expect.any(String), "Here is the new answer."));
    expect(harness.speak).not.toHaveBeenCalledWith(expect.any(String), "The old job finished too late.");
  });

  it("hears Hey Ren stop during a running job in wake-only mode", async () => {
    let now = 30_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const ask = vi.fn(async () => response("unused"));
    const harness = makeHarness(["Start a job to research electric motors", "Hey Ren, that's enough"], ask as RenBridge["ask"]);
    harness.wakeFeed.mockResolvedValueOnce(true);
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.activate();
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledTimes(1));
    await finishUtterance(harness, () => { now += 2_100; });
    await waitFor(() => expect(harness.startAgentJob).toHaveBeenCalled());
    harness.emitAgentJob(harness.runningJob);
    harness.feedFrames(1);
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledTimes(2));
    expect(harness.cancelAgentJob).not.toHaveBeenCalled();
    now += 2_100;
    harness.silence();
    await waitFor(() => expect(harness.speechFinish).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(harness.cancelAgentJob).toHaveBeenCalledWith("job-one"));
    expect(ask).not.toHaveBeenCalled();
  });

  it("cancels an active agent job for a local Enough Ren keyword", async () => {
    let now = 30_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const ask = vi.fn(async () => response("unused"));
    const harness = makeHarness(["Start a job to research electric motors"], ask as RenBridge["ask"]);
    harness.wakeFeed.mockResolvedValueOnce("ENOUGH_REN");
    harness.renderApp();
    await waitFor(() => expect(harness.processAudio).toBeTypeOf("function"));
    harness.activate();
    await waitFor(() => expect(harness.speechStart).toHaveBeenCalledOnce());
    await finishUtterance(harness, () => { now += 2_100; });
    await waitFor(() => expect(harness.startAgentJob).toHaveBeenCalledOnce());
    harness.emitAgentJob(harness.runningJob);
    harness.feedFrames(1);
    await waitFor(() => expect(harness.cancelAgentJob).toHaveBeenCalledWith("job-one"));
    expect(harness.speechStart).toHaveBeenCalledTimes(1);
    expect(harness.voiceDiagnostic.mock.calls.map(([stage]) => stage)).toContain("stop_detected");
  });
});
