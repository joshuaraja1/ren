import { FormEvent, useEffect, useRef, useState } from "react";
import type { AmbientStatus, AskResponse, ConversationTurn, DeepgramStatus, HostedImageStatus, ScreenContext, VisionStatus, VisiblePrivacyApp, VoiceMode } from "./contracts";
import { PcmStreamPlayer } from "./pcm-player";
import { interactiveSceneFor } from "../electron/interactive-scene";
import { wantsVisualCreation } from "../electron/visual-intent";
import { confirmedWakeQuestion, questionAfterLocalWake } from "./wake-confirmation";
import { isVoiceStopCommand } from "./voice-command";
import { detectAgentJobIntent } from "../electron/agent-job-intent";
import { continuesGuidedWorkflow, guidedHistory, wantsGuidedWorkflow, wantsToDelegateCurrentTask } from "../electron/guided-workflow";
import type { AgentJobSnapshot } from "../electron/agent-jobs";

type VoiceState = "idle" | "listening" | "processing" | "responding";
type PanelTab = "home" | "agents" | "connections";
type PromptMode = "ask" | "agent" | "chat";
type Message = ConversationTurn & { id: string; provider?: AskResponse["provider"]; followUps?: string[]; sources?: { title: string; url: string }[] };
type RecognitionResult = { 0: { transcript: string }; isFinal: boolean };
type SpeechRecognitionLike = {
  continuous: boolean; interimResults: boolean; lang: string;
  processLocally?: boolean;
  start(): void; stop(): void;
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
};

const readyStatus: AmbientStatus = { ready: true, microphone: "preview", screen: "preview" };
const demoVision: VisionStatus = { mode: "demo", model: "", host: "", baseUrl: "https://api.openai.com/v1" };
const demoHosted: HostedImageStatus = { mode: "demo", baseUrl: "", host: "" };
const voiceLabels: Record<VoiceState, { title: string; detail: string }> = {
  idle: { title: "Ready", detail: "Say “Hey Ren”" },
  listening: { title: "Listening", detail: "Follow up without saying Hey Ren" },
  processing: { title: "Thinking", detail: "Working on your request" },
  responding: { title: "Speaking", detail: "Working it through" },
};
export function friendlyAskError(reason: unknown): string {
  const raw = (reason instanceof Error ? reason.message : String(reason ?? ""))
    .replace(/^Error invoking remote method '[^']+': Error: /, "");
  if (/visible app changed|active app changed/i.test(raw)) return "The visible app changed while Ren was working. Please try again.";
  if (/Accessibility permission|Enable Accessibility/i.test(raw)) return "Enable Accessibility for Ren in macOS Settings, then try again.";
  if (/\bfetch failed\b/i.test(raw)) return "The AI request could not be sent. Please try again.";
  if (/Error invoking remote method|Command failed|ren-input\.swift|\/usr\/bin\/swift|\/Users\//i.test(raw)) return "Ren couldn't complete that action. Please try again.";
  return raw.replace(/\s+/g, " ").slice(0, 240) || "Ren couldn’t answer. Please try again.";
}
const Spark = () => <svg aria-hidden="true" viewBox="0 0 32 32" className="spark"><path d="M16 2c.8 8.6 5.4 13.2 14 14-8.6.8-13.2 5.4-14 14-.8-8.6-5.4-13.2-14-14 8.6-.8 13.2-5.4 14-14Z" /></svg>;
const VoiceMeter = ({ active = false }: { active?: boolean }) => <span className={`voice-meter${active ? " is-active" : ""}`} aria-hidden="true"><i /><i /><i /><i /></span>;

export function App() {
  const [permission, setPermission] = useState<AmbientStatus | null>(null);
  const [expanded, setExpandedState] = useState(false);
  const [voiceState, setVoiceState] = useState<VoiceState>("idle");
  const [dictationActive, setDictationActive] = useState(false);
  const voiceStateRef = useRef<VoiceState>("idle");
  const [messages, setMessages] = useState<Message[]>([]);
  const [homePrompt, setHomePrompt] = useState("");
  const [panelTab, setPanelTab] = useState<PanelTab>("home");
  const [promptMode, setPromptMode] = useState<PromptMode>("ask");
  const [error, setError] = useState("");
  const [vision, setVision] = useState<VisionStatus>(demoVision);
  const [deepgram, setDeepgram] = useState<DeepgramStatus>({ mode: "demo" });
  const [microphoneRevision, setMicrophoneRevision] = useState(0);
  const [deepgramInput, setDeepgramInput] = useState("");
  const [visionOpen, setVisionOpen] = useState(false);
  const [visionKey, setVisionKey] = useState("");
  const [visionModel, setVisionModel] = useState("gpt-6-sol");
  const [visionBase, setVisionBase] = useState(demoVision.baseUrl);
  const [hosted, setHosted] = useState<HostedImageStatus>(demoHosted);
  const [hostedUrl, setHostedUrl] = useState("");
  const [hostedToken, setHostedToken] = useState("");
  const [excludedApps, setExcludedApps] = useState<string[]>([]);
  const [visiblePrivacyApps, setVisiblePrivacyApps] = useState<VisiblePrivacyApp[]>([]);
  const [privacyError, setPrivacyError] = useState("");
  const [imageAvailable, setImageAvailable] = useState(false);
  const [imageRendering, setImageRendering] = useState(false);
  const [voiceShortcutAvailable, setVoiceShortcutAvailable] = useState(false);
  const [voiceMode, setVoiceMode] = useState<VoiceMode>({ paused: false, alwaysOn: false });
  const [wakeSessionOpen, setWakeSessionOpen] = useState(false);
  const [agentJob, setAgentJob] = useState<AgentJobSnapshot | null>(null);
  const agentJobIdRef = useRef<string | null>(null);
  const ignoredAgentJobIdsRef = useRef(new Set<string>());
  const voicePausedRef = useRef(false);
  const alwaysOnRef = useRef(false);
  const imageRenderingRef = useRef(false);
  const queuedIllustrationRef = useRef(false);
  const speechCancelRef = useRef<(() => void) | null>(null);
  const speechHoldRef = useRef<{ pause(): void; resume(): void } | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const wakeEnabledRef = useRef(false);
  const awakeUntilRef = useRef(0);
  const suppressSpeechUntilRef = useRef(0);
  const collapseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const messagesRef = useRef<Message[]>([]);
  const guidedTaskRef = useRef<string | null>(null);
  const nativeWakeRef = useRef(false);
  const nativeSpeechRef = useRef(false);
  const microphoneContextRef = useRef<AudioContext | null>(null);
  const sampleRateRef = useRef(16_000);
  const dictationActiveRef = useRef(false);
  const dictationReadyRef = useRef(false);
  const dictationStartedAtRef = useRef(0);
  const lastVoiceAtRef = useRef(0);
  const voicedFramesRef = useRef(0);
  const feedChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const queuedFeedsRef = useRef(0);
  const dictationSessionRef = useRef(0);
  const automaticDictationRef = useRef(false);
  const wakeCandidateRef = useRef(false);
  const wakeHandoffRef = useRef(false);
  const wakeHandoffAudioRef = useRef<number[][]>([]);
  const conversationOpenRef = useRef(false);
  const awaitingFollowUpRef = useRef(false);
  const wakeSessionActiveRef = useRef(false);
  const wakeSessionUntilRef = useRef(0);
  const wakeSessionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceTraceIdRef = useRef<string | null>(null);
  const pendingAudioRef = useRef<number[][]>([]);
  const expandedRef = useRef(false);
  const askingRef = useRef(false);
  const askGenerationRef = useRef(0);
  const activeAskTokenRef = useRef<string | null>(null);
  const captureInFlightRef = useRef<Promise<ScreenContext> | null>(null);
  const visionOpenRef = useRef(false);

  useEffect(() => { messagesRef.current = messages; }, [messages]);
  useEffect(() => { voiceStateRef.current = voiceState; }, [voiceState]);
  useEffect(() => () => { recognitionRef.current?.stop(); }, []);
  useEffect(() => {
    void window.ren?.visionStatus?.().then((status) => {
      setVision(status);
      setVisionModel(status.model);
      setVisionBase(status.baseUrl);
    }).catch(() => setError("Ren could not read the vision provider settings."));
  }, []);
  useEffect(() => { void window.ren?.deepgramStatus?.().then(setDeepgram).catch(() => setError("Could not read Deepgram settings.")); }, []);
  useEffect(() => { void window.ren?.voiceShortcutAvailable?.().then(setVoiceShortcutAvailable).catch(() => {}); }, []);
  useEffect(() => {
    void window.ren?.voiceModeStatus?.().then(applyVoiceMode).catch(() => {});
    return window.ren?.onVoiceModeChanged?.(applyVoiceMode);
  }, []);
  useEffect(() => {
    void window.ren?.hostedImageStatus?.().then((status) => {
      setHosted(status);
      setHostedUrl(status.baseUrl);
    }).catch(() => setError("Ren could not read the hosted image service settings."));
  }, []);
  useEffect(() => { void window.ren?.screenPrivacyStatus?.().then((status) => setExcludedApps(status.excludedApps)).catch(() => setPrivacyError("Screen privacy settings could not be loaded. Capture is blocked until this is fixed.")); }, []);
  useEffect(() => window.ren?.onFocusSelection(() => {
    visionOpenRef.current = false;
    setVisionOpen(false);
    setVisionKey("");
    if (nativeSpeechRef.current) void startNativeDictation();
    else showVoiceError("Voice is unavailable. Check microphone and Deepgram settings, then circle again.");
  }), []);
  useEffect(() => window.ren?.onActivateVoice?.(() => {
    if (voicePausedRef.current) return;
    if (nativeSpeechRef.current) {
      if (dictationActiveRef.current) void finishNativeDictation();
      else void startNativeDictation();
    }
    else showVoiceError("Voice is unavailable. Check the microphone and Deepgram settings.");
  }), []);
  useEffect(() => window.ren?.onOpenPanel?.(() => { openVisionSettings(); }), []);
  useEffect(() => window.ren?.onOpenHome?.(() => {
    visionOpenRef.current = false;
    setVisionOpen(false);
    setPanelTab("home");
    setPromptMode("ask");
    void setExpanded(true);
  }), []);
  useEffect(() => window.ren?.onAgentJobUpdate?.(handleAgentJobUpdate), []);
  useEffect(() => window.ren?.onSpeechInput?.((input) => {
    if (!dictationActiveRef.current) return;
    if (input.error) {
      traceVoice("dictation_failed");
      const wakeCandidate = wakeCandidateRef.current;
      stopNativeDictation();
      if (wakeCandidate) { restoreAfterRejectedWake(); setError(input.error); }
      else {
        closeWakeSession();
        conversationOpenRef.current = false;
        awaitingFollowUpRef.current = false;
        showVoiceError(input.error);
      }
    } else if (input.transcript?.trim()) void finishNativeDictation(input.transcript);
  }), []);

  useEffect(() => {
    void (async () => {
      const status = window.ren ? await window.ren.permissionStatus() : readyStatus;
      setPermission(status);
    })();
  }, []);

  useEffect(() => {
    if (!window.ren || (permission?.ready && permission.interaction === "granted" && permission.microphone === "granted")) return;
    const refresh = () => { void window.ren?.permissionStatus().then(setPermission).catch(() => {}); };
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 2500);
    return () => { window.removeEventListener("focus", refresh); window.clearInterval(timer); };
  }, [permission?.ready, permission?.interaction, permission?.microphone]);

  useEffect(() => {
    if (!permission || voiceMode.paused || (window.ren ? permission.microphone !== "granted" : !permission.ready)) return;
    let disposed = false;
    let media: MediaStream | null = null;
    let context: AudioContext | null = null;
    let processor: ScriptProcessorNode | null = null;
    let releaseInterruptProbe: (resume: boolean) => void = () => {};
    void (async () => {
      const wakeAvailable = await window.ren?.wakeAvailable?.().catch(() => false);
      const speechAvailable = await window.ren?.speechAvailable?.().catch(() => { setError("Ren could not unlock Deepgram. Reconnect the key in settings."); return false; });
      if (window.ren && speechAvailable) {
        try {
          media = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
          if (disposed) { media.getTracks().forEach((track) => track.stop()); return; }
          context = new AudioContext();
          microphoneContextRef.current = context;
          sampleRateRef.current = context.sampleRate;
          nativeWakeRef.current = Boolean(wakeAvailable && await window.ren.wakeStart(context.sampleRate).catch(() => false));
          if (!nativeWakeRef.current) setError("Hey Ren wake detection could not start. Click the sliver to talk, or reopen Ren.");
          const source = context.createMediaStreamSource(media);
          processor = context.createScriptProcessor(2048, 1, 1);
          const recentAudio: number[][] = [];
          const wakeQueue: number[][] = [];
          let drainingWake = false;
          let interruptProbeFrames = 0;
          let interruptProbeTimer: ReturnType<typeof setTimeout> | null = null;
          let interruptProbeHold: { pause(): void; resume(): void } | null = null;
          let interruptProbeNeedsQuiet = false;
          let interruptProbeQuietFrames = 0;
          releaseInterruptProbe = (resume: boolean) => {
            if (interruptProbeTimer !== null) clearTimeout(interruptProbeTimer);
            interruptProbeTimer = null;
            interruptProbeFrames = 0;
            if (resume && interruptProbeHold && speechHoldRef.current === interruptProbeHold) {
              interruptProbeHold.resume();
              // Continuous background speech must not pause the answer again.
              // A new probe requires a quiet gap followed by a new voice onset.
              interruptProbeNeedsQuiet = true;
            }
            if (!resume) interruptProbeNeedsQuiet = false;
            interruptProbeHold = null;
          };
          const armInterruptProbe = () => {
            if (!interruptProbeHold || interruptProbeTimer !== null) return;
            // This is a hard maximum pause, independent of continued room audio.
            interruptProbeTimer = setTimeout(() => releaseInterruptProbe(true), 1_800);
          };
          const wakePreRollFrames = Math.min(112, Math.max(12, Math.floor(context.sampleRate * 4.5 / 2048)));
          const wakeBeforeFrames = Math.floor(context.sampleRate * 2.5 / 2048);
          // Native KWS runs asynchronously. Keep enough history to anchor the
          // cloud pre-roll to the batch that actually triggered the keyword,
          // even if later microphone frames arrive while its IPC is pending.
          const wakeHistoryFrames = Math.max(wakePreRollFrames, Math.floor(context.sampleRate * 7 / 2048));
          const drainWakeQueue = async () => {
            if (drainingWake) return;
            drainingWake = true;
            try {
              while (wakeQueue.length && !disposed && !voicePausedRef.current && !dictationActiveRef.current && !alwaysOnRef.current) {
                // Preserve consecutive audio while the native detector works.
                // Batching four frames also avoids one IPC round trip per frame.
                const batchFrames = wakeQueue.splice(0, 4);
                const keyword = await window.ren!.wakeFeed(batchFrames.flat());
                if (keyword) {
                  releaseInterruptProbe(false);
                  voiceTraceIdRef.current = crypto.randomUUID();
                  // A two-word local stop keyword only cancels active work.
                  // No room audio is sent to the cloud for this command.
                  if ((keyword === "HEY_STOP" || keyword === "STOP_REN" || keyword === "ENOUGH_REN" || keyword === "REN_STOP" || keyword === "STOP" || keyword === "THATS_ENOUGH")
                    && (speechCancelRef.current || askingRef.current || agentJobIdRef.current)) {
                    wakeQueue.length = 0;
                    void endVoiceConversation();
                    break;
                  }
                  if (keyword === "HEY_STOP" || keyword === "STOP_REN" || keyword === "ENOUGH_REN" || keyword === "REN_STOP" || keyword === "STOP" || keyword === "THATS_ENOUGH") continue;
                  traceVoice("wake_detected");
                  const batchIndex = recentAudio.lastIndexOf(batchFrames[batchFrames.length - 1]);
                  const wakeStartIndex = Math.max(0, batchIndex - wakeBeforeFrames);
                  // Include the wake phrase plus a question spoken during a
                  // delayed detector response. Bound the burst for the live
                  // speech provider's realtime audio allowance.
                  const wakeAudio = batchIndex < 0
                    ? recentAudio.slice(-wakePreRollFrames)
                    : recentAudio.slice(wakeStartIndex, wakeStartIndex + wakePreRollFrames);
                  wakeQueue.length = 0;
                  if (nativeSpeechRef.current) void startNativeDictation(wakeAudio, false, true);
                  else handleAmbientTranscript("Hey Ren");
                  break;
                }
              }
            } catch {
              // A failed native/IPC wake engine must not retry on every audio
              // callback. That can flood the renderer while the mic is live.
              wakeQueue.length = 0;
              nativeWakeRef.current = false;
              traceVoice("wake_failed");
              releaseInterruptProbe(true);
              void window.ren?.wakeStop();
              setError("Local wake engine stopped. Click Ren to ask.");
            }
            finally { drainingWake = false; }
          };
          let wasAwaitingFollowUp = false;
          let followUpVoiceFrames = 0;
          processor.onaudioprocess = (event) => {
            if (disposed || voicePausedRef.current || (visionOpenRef.current && !dictationActiveRef.current)) return;
            const samples = Array.from(event.inputBuffer.getChannelData(0));
            if (wakeHandoffRef.current && !dictationActiveRef.current) {
              // Preserve a question spoken while the first stream is finishing
              // a standalone "Hey Ren" and the next stream is opening.
              wakeHandoffAudioRef.current.push(samples);
              if (wakeHandoffAudioRef.current.length > 64) wakeHandoffAudioRef.current.shift();
              return;
            }
            if (dictationActiveRef.current) {
              wakeQueue.length = 0;
              wasAwaitingFollowUp = false;
              followUpVoiceFrames = 0;
              const now = Date.now();
              const level = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
              if (level > 0.012) {
                voicedFramesRef.current += 1;
                lastVoiceAtRef.current = now;
              }
              if (!dictationReadyRef.current) {
                // Keep the question spoken while the cloud socket connects.
                // The socket can take a moment to open. Keep enough pre-roll
                // for the beginning of the question without sending a long
                // burst that exceeds the realtime stream's audio budget.
                if (pendingAudioRef.current.length >= 64) pendingAudioRef.current.shift();
                pendingAudioRef.current.push(samples);
                return;
              }
              if (queuedFeedsRef.current >= 24) {
                conversationOpenRef.current = false;
                awaitingFollowUpRef.current = false;
                stopNativeDictation();
                showVoiceError("Deepgram audio stream could not keep up. Try again.");
                return;
              }
              const session = dictationSessionRef.current;
              queuedFeedsRef.current += 1;
              feedChainRef.current = feedChainRef.current.then(async () => {
                if (session !== dictationSessionRef.current) return;
                if (!await window.ren!.speechFeed(samples)) throw new Error("Ren lost the microphone audio stream. Please try again.");
              }).catch((reason) => {
                if (session !== dictationSessionRef.current) return;
                traceVoice("dictation_feed_failed");
                conversationOpenRef.current = false;
                awaitingFollowUpRef.current = false;
                stopNativeDictation();
                closeWakeSession();
                showVoiceError(reason instanceof Error ? reason.message : "Ren lost the microphone audio stream. Please try again.");
              }).finally(() => { if (session === dictationSessionRef.current) queuedFeedsRef.current -= 1; });
              if ((voicedFramesRef.current >= 2 && now - lastVoiceAtRef.current > 2000) || now - dictationStartedAtRef.current > (voicedFramesRef.current ? 30_000 : 10_000)) void finishNativeDictation();
              return;
            }
            if (wakeSessionActiveRef.current && awaitingFollowUpRef.current && Date.now() >= wakeSessionUntilRef.current) {
              traceVoice("followup_expired");
              closeWakeSession();
            }
            // Keep a wake path available while Ren is answering or running a
            // task, even though ordinary follow-up audio is suppressed then.
            // The cloud transcript must confirm the wake phrase before Ren
            // treats the recording as a command.
            if (!alwaysOnRef.current && nativeWakeRef.current && (speechCancelRef.current || askingRef.current || agentJobIdRef.current)) {
              // Echo-cancelled microphone speech can begin while Ren's own
              // answer masks the local wake phrase. Briefly duck playback so
              // the on-device wake engine can hear the rest of the phrase.
              // No audio is sent to dictation until the local wake hits.
              if (speechCancelRef.current && speechHoldRef.current) {
                const level = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
                if (level > 0.025) {
                  interruptProbeQuietFrames = 0;
                  if (!interruptProbeNeedsQuiet) interruptProbeFrames += 1;
                } else {
                  interruptProbeFrames = 0;
                  if (interruptProbeNeedsQuiet && ++interruptProbeQuietFrames >= 5) {
                    interruptProbeNeedsQuiet = false;
                    interruptProbeQuietFrames = 0;
                  }
                }
                if (interruptProbeFrames >= 5 && !interruptProbeHold && !interruptProbeNeedsQuiet) {
                  interruptProbeHold = speechHoldRef.current;
                  interruptProbeHold.pause();
                  armInterruptProbe();
                }
              } else releaseInterruptProbe(false);
              recentAudio.push(samples);
              if (recentAudio.length > wakeHistoryFrames) recentAudio.shift();
              wakeQueue.push(samples);
              if (wakeQueue.length > wakePreRollFrames) wakeQueue.shift();
              void drainWakeQueue();
              return;
            }
            if (conversationOpenRef.current && (alwaysOnRef.current || wakeSessionActiveRef.current)) {
              wakeQueue.length = 0;
              // Wake-only conversations listen for a follow-up after Ren finishes
              // speaking. Always-on mode can also interrupt an answer.
              const interruptible = alwaysOnRef.current && (Boolean(speechCancelRef.current) || askingRef.current);
              if ((!awaitingFollowUpRef.current && !interruptible) || (!interruptible && Date.now() < suppressSpeechUntilRef.current)) {
                wasAwaitingFollowUp = false;
                followUpVoiceFrames = 0;
                return;
              }
              if (!wasAwaitingFollowUp) { recentAudio.length = 0; wasAwaitingFollowUp = true; }
              recentAudio.push(samples);
              if (recentAudio.length > 24) recentAudio.shift();
              const level = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
              followUpVoiceFrames = level > 0.012 ? followUpVoiceFrames + 1 : 0;
              if (followUpVoiceFrames >= 5) {
                followUpVoiceFrames = 0;
                awaitingFollowUpRef.current = false;
                voiceTraceIdRef.current = crypto.randomUUID();
                traceVoice("followup_voice_detected");
                void startNativeDictation(recentAudio.slice(), true);
              }
              return;
            }
            wasAwaitingFollowUp = false;
            if (!nativeWakeRef.current || Date.now() < suppressSpeechUntilRef.current) { wakeQueue.length = 0; return; }
            recentAudio.push(samples);
            if (recentAudio.length > wakeHistoryFrames) recentAudio.shift();
            wakeQueue.push(samples);
            if (wakeQueue.length > wakePreRollFrames) wakeQueue.shift();
            void drainWakeQueue();
          };
          source.connect(processor);
          processor.connect(context.destination);
          nativeSpeechRef.current = true;
          return;
        } catch {
          nativeSpeechRef.current = false;
          nativeWakeRef.current = false;
          if (microphoneContextRef.current === context) microphoneContextRef.current = null;
          setError("Microphone input could not start. Check Ren's macOS Microphone permission and reopen the app.");
          media?.getTracks().forEach((track) => track.stop());
          void context?.close();
          await window.ren.wakeStop();
        }
      }
      if (disposed) return;
    const browserWindow = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
    const Recognition = browserWindow.SpeechRecognition || browserWindow.webkitSpeechRecognition;
    if (!Recognition) { setError("Wake phrase is unavailable on this system. Open Ren to check voice settings."); return; }
    const recognition = new Recognition();
    if (!("processLocally" in recognition)) {
      setError("Local wake-word recognition is unavailable here. Click Ren to talk; room audio will not be sent to a cloud wake service.");
      return;
    }
    recognition.processLocally = true;
    wakeEnabledRef.current = true;
    recognition.continuous = true; recognition.interimResults = false; recognition.lang = navigator.language;
    recognition.onresult = (event) => {
      const finals = Array.from(event.results).filter((result) => result.isFinal).map((result) => result[0].transcript.trim()).filter(Boolean);
      const transcript = finals.at(-1);
      if (!transcript || disposed || voicePausedRef.current) return;
      if (isVoiceStopCommand(transcript) && (speechCancelRef.current || askingRef.current || agentJobIdRef.current || conversationOpenRef.current)) {
        void endVoiceConversation();
        return;
      }
      if (Date.now() < suppressSpeechUntilRef.current) return;
      if (alwaysOnRef.current || (wakeSessionActiveRef.current && Date.now() < wakeSessionUntilRef.current)) {
        void askQuestion(transcript, true);
      }
      else handleAmbientTranscript(transcript);
    };
    recognition.onend = () => {
      if (wakeEnabledRef.current) window.setTimeout(() => { try { recognition.start(); } catch { /* already running */ } }, 250);
    };
    recognition.onerror = () => setVoiceState("idle");
    recognitionRef.current = recognition;
    try { recognition.start(); } catch { /* permission flow will retry on remount */ }
    })();
    return () => {
      disposed = true;
      nativeWakeRef.current = false;
      nativeSpeechRef.current = false;
      microphoneContextRef.current = null;
      dictationActiveRef.current = false;
      dictationReadyRef.current = false;
      conversationOpenRef.current = alwaysOnRef.current && !voicePausedRef.current;
      awaitingFollowUpRef.current = conversationOpenRef.current;
      closeWakeSession();
      pendingAudioRef.current = [];
      wakeEnabledRef.current = false;
      recognitionRef.current?.stop();
      processor?.disconnect();
      releaseInterruptProbe(false);
      media?.getTracks().forEach((track) => track.stop());
      void context?.close();
      void window.ren?.wakeStop();
      void window.ren?.speechStop();
    };
  }, [permission?.ready, permission?.microphone, voiceMode.paused, deepgram.mode, microphoneRevision]);

  function applyVoiceMode(mode: VoiceMode) {
    if (!mode || typeof mode.paused !== "boolean" || typeof mode.alwaysOn !== "boolean") return;
    const wasAlwaysOn = alwaysOnRef.current;
    const wasPaused = voicePausedRef.current;
    voicePausedRef.current = mode.paused;
    alwaysOnRef.current = mode.alwaysOn;
    setVoiceMode(mode);
    if (mode.paused || (wasAlwaysOn && !mode.alwaysOn)) {
      closeWakeSession();
      conversationOpenRef.current = false;
      awaitingFollowUpRef.current = false;
      if (dictationActiveRef.current) stopNativeDictation();
      if (mode.paused || (wasAlwaysOn && !mode.alwaysOn)) interruptCurrentResponse();
      setVoiceState("idle");
      if (!expandedRef.current) void window.ren?.setCompanionVisible?.(false);
    } else if (mode.alwaysOn && (!wasAlwaysOn || wasPaused)) {
      conversationOpenRef.current = true;
      awaitingFollowUpRef.current = true;
      setVoiceState("idle");
      showCompanion();
      hideCompanionSoon();
    }
  }

  function closeWakeSession() {
    if (wakeSessionTimerRef.current) clearTimeout(wakeSessionTimerRef.current);
    wakeSessionTimerRef.current = null;
    wakeSessionActiveRef.current = false;
    setWakeSessionOpen(false);
    wakeSessionUntilRef.current = 0;
    conversationOpenRef.current = alwaysOnRef.current && !voicePausedRef.current;
    awaitingFollowUpRef.current = conversationOpenRef.current;
  }

  function traceVoice(stage: string) {
    const requestId = voiceTraceIdRef.current;
    if (requestId) window.ren?.voiceDiagnostic?.(stage, requestId);
  }

  function beginWakeSession() {
    if (voicePausedRef.current || alwaysOnRef.current) return;
    if (wakeSessionTimerRef.current) clearTimeout(wakeSessionTimerRef.current);
    wakeSessionTimerRef.current = null;
    wakeSessionActiveRef.current = true;
    setWakeSessionOpen(true);
    wakeSessionUntilRef.current = Date.now() + 15_000;
  }

  function returnToWakeMode(refreshWindow = true) {
    if (wakeSessionTimerRef.current) clearTimeout(wakeSessionTimerRef.current);
    wakeSessionTimerRef.current = null;
    if (wakeSessionActiveRef.current && refreshWindow) wakeSessionUntilRef.current = Date.now() + 15_000;
    if (wakeSessionActiveRef.current && Date.now() >= wakeSessionUntilRef.current) closeWakeSession();
    conversationOpenRef.current = (alwaysOnRef.current || wakeSessionActiveRef.current) && !voicePausedRef.current;
    awaitingFollowUpRef.current = conversationOpenRef.current;
    setVoiceState("idle");
    if (wakeSessionActiveRef.current) {
      traceVoice("followup_open");
      wakeSessionTimerRef.current = setTimeout(() => {
        traceVoice("followup_expired");
        closeWakeSession();
        setVoiceState("idle");
      }, Math.max(0, wakeSessionUntilRef.current - Date.now()));
    }
    hideCompanionSoon();
  }

  function restoreAfterRejectedWake() {
    if (speechHoldRef.current) {
      speechHoldRef.current.resume();
      setVoiceState("responding");
    } else if (askingRef.current || agentJobIdRef.current) {
      setVoiceState("processing");
    } else {
      closeWakeSession();
      returnToWakeMode();
    }
  }

  async function endVoiceConversation() {
    traceVoice("stop_detected");
    interruptCurrentResponse();
    stopNativeDictation();
    closeWakeSession();
    conversationOpenRef.current = false;
    awaitingFollowUpRef.current = false;
    alwaysOnRef.current = false;
    // Cancelling speech deliberately skips its onEnd callback, so the voice
    // state must be cleared here before any async bridge call can delay it.
    voiceStateRef.current = "idle";
    setVoiceState("idle");
    const stopMode = window.ren?.stopVoiceConversation?.().catch(() => {
      setError("Ren could not turn off hands-free mode. Try again.");
    });
    await setExpanded(false);
    await stopMode;
  }

  function handleAgentJobUpdate(job: AgentJobSnapshot) {
    if (!job || typeof job.id !== "string") return;
    if (ignoredAgentJobIdsRef.current.has(job.id)) return;
    if (agentJobIdRef.current && agentJobIdRef.current !== job.id) return;
    setAgentJob(job);
    if (job.status === "running") {
      agentJobIdRef.current = job.id;
      conversationOpenRef.current = nativeSpeechRef.current;
      awaitingFollowUpRef.current = nativeSpeechRef.current;
      setVoiceState("processing");
      return;
    }
    if (agentJobIdRef.current !== job.id) return;
    agentJobIdRef.current = null;
    const answer = job.answer || job.error || (job.status === "cancelled" ? "I stopped that job." : "The job ended without a result.");
    setMessages((current) => [...current, { id: crypto.randomUUID(), role: "assistant", content: answer, sources: job.sources }]);
    if (voicePausedRef.current) { setVoiceState("idle"); return; }
    setVoiceState("responding");
    void speak(answer, returnToWakeMode);
  }

  async function setExpanded(value: boolean) {
    expandedRef.current = value;
    setExpandedState(value);
    if (!value) {
      visionOpenRef.current = false; setVisionOpen(false); setVisionKey("");
    }
    await window.ren?.setExpanded(value, value);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    const active = dictationActiveRef.current || askingRef.current || imageRenderingRef.current || voiceStateRef.current === "processing" || voiceStateRef.current === "responding";
    await window.ren?.setCompanionVisible?.(value || active);
    if (!value && !active) hideCompanionSoon();
  }

  function showCompanion() {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    void window.ren?.setCompanionVisible?.(true);
  }

  function hideCompanionSoon() {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      if (!expandedRef.current && !alwaysOnRef.current && !dictationActiveRef.current && !askingRef.current && !imageRenderingRef.current && voiceStateRef.current !== "responding" && voiceStateRef.current !== "processing") {
        void window.ren?.setCompanionVisible?.(false);
      }
    }, 1_800);
  }

  function stopNativeDictation() {
    dictationSessionRef.current += 1;
    dictationActiveRef.current = false;
    setDictationActive(false);
    dictationReadyRef.current = false;
    automaticDictationRef.current = false;
    wakeCandidateRef.current = false;
    wakeHandoffRef.current = false;
    wakeHandoffAudioRef.current = [];
    pendingAudioRef.current = [];
    void window.ren?.speechStop();
  }

  function showVoiceError(message: string) {
    setVoiceState("idle");
    setError(message);
    visionOpenRef.current = false;
    setVisionOpen(false);
    setPanelTab("home");
    if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current);
    collapseTimerRef.current = null;
    showCompanion();
  }

  function interruptCurrentResponse() {
    const wasAsking = askingRef.current;
    const oldAskToken = activeAskTokenRef.current;
    const currentJob = agentJobIdRef.current;
    askGenerationRef.current += 1;
    askingRef.current = false;
    activeAskTokenRef.current = null;
    if (wasAsking && oldAskToken) void window.ren?.cancelAsk?.(oldAskToken);
    if (currentJob) {
      agentJobIdRef.current = null;
      ignoredAgentJobIdsRef.current.add(currentJob);
      setAgentJob(null);
      void window.ren?.cancelAgentJob?.(currentJob);
    }
    speechCancelRef.current?.();
    suppressSpeechUntilRef.current = 0;
  }

  async function startNativeDictation(preRoll: number[][] = [], automatic = false, wakeCandidate = false) {
    if (!window.ren || !nativeSpeechRef.current || dictationActiveRef.current) return;
    wakeHandoffRef.current = false;
    wakeHandoffAudioRef.current = [];
    if ((!wakeCandidate && !automatic) || !voiceTraceIdRef.current) voiceTraceIdRef.current = crypto.randomUUID();
    const inputContext = microphoneContextRef.current;
    if (!inputContext || inputContext.state === "closed") { showVoiceError("Microphone input is not ready. Reopen Ren and try again."); return; }
    if (wakeCandidate) speechHoldRef.current?.pause();
    else interruptCurrentResponse();
    if (wakeSessionTimerRef.current) clearTimeout(wakeSessionTimerRef.current);
    wakeSessionTimerRef.current = null;
    conversationOpenRef.current = true;
    awaitingFollowUpRef.current = false;
    showCompanion();
    setError("");
    dictationActiveRef.current = true;
    setDictationActive(true);
    if (expandedRef.current && !visionOpenRef.current) void setExpanded(false);
    automaticDictationRef.current = automatic;
    wakeCandidateRef.current = wakeCandidate;
    const session = ++dictationSessionRef.current;
    dictationReadyRef.current = false;
    dictationStartedAtRef.current = Date.now();
    lastVoiceAtRef.current = preRoll.length ? Date.now() : 0;
    voicedFramesRef.current = preRoll.length ? 3 : 0;
    feedChainRef.current = Promise.resolve();
    queuedFeedsRef.current = 0;
    pendingAudioRef.current = preRoll;
    if (session !== dictationSessionRef.current) return;
    setVoiceState("listening"); keepAwake();
    try {
      if (inputContext.state === "suspended") await inputContext.resume();
      if (!await window.ren.speechStart(sampleRateRef.current)) throw new Error("Deepgram dictation could not start");
      traceVoice("dictation_started");
      if (session !== dictationSessionRef.current) return;
      // Opening the speech stream can overlap a visibility update from the
      // previous answer. Keep the notch visible once this session is ready.
      showCompanion();
      dictationStartedAtRef.current = Date.now();
      for (const samples of pendingAudioRef.current.splice(0)) {
        feedChainRef.current = feedChainRef.current.then(async () => {
          if (session !== dictationSessionRef.current) return;
          if (!await window.ren!.speechFeed(samples)) throw new Error("Ren lost the microphone audio stream. Please try again.");
        });
      }
      dictationReadyRef.current = true;
    } catch (reason) {
      if (session !== dictationSessionRef.current) return;
      traceVoice("dictation_start_failed");
      traceVoice("error");
      stopNativeDictation();
      if (wakeCandidate) {
        restoreAfterRejectedWake();
        setError(reason instanceof Error ? reason.message : "Deepgram is unavailable. Check your key and network in AI settings.");
      } else {
        closeWakeSession();
        conversationOpenRef.current = false;
        showVoiceError(reason instanceof Error ? reason.message : "Deepgram is unavailable. Check your key and network in AI settings.");
      }
    }
  }

  async function finishNativeDictation(providerTranscript?: string) {
    if (!dictationActiveRef.current || !window.ren) return;
    const session = dictationSessionRef.current;
    const automatic = automaticDictationRef.current;
    const wakeCandidate = wakeCandidateRef.current;
    automaticDictationRef.current = false;
    wakeCandidateRef.current = false;
    dictationActiveRef.current = false;
    wakeHandoffRef.current = wakeCandidate;
    wakeHandoffAudioRef.current = [];
    setDictationActive(false);
    dictationReadyRef.current = false;
    setVoiceState("processing");
    try {
      await feedChainRef.current;
      if (session !== dictationSessionRef.current) return;
      // Flux can send EndOfTurn and then close its socket before the renderer's
      // finish IPC arrives. Keep the final transcript delivered with the event.
      let finishedTranscript = "";
      try { finishedTranscript = (await window.ren.speechFinish()).trim(); }
      catch (reason) { if (!providerTranscript?.trim()) throw reason; }
      const rawTranscript = finishedTranscript || providerTranscript?.trim() || "";
      if (session !== dictationSessionRef.current) return;
      traceVoice(rawTranscript ? "transcript_ready" : "transcript_empty");
      const confirmedQuestion = wakeCandidate ? questionAfterLocalWake(rawTranscript) : null;
      if (wakeCandidate && confirmedQuestion === null) { wakeHandoffRef.current = false; wakeHandoffAudioRef.current = []; traceVoice("transcript_rejected"); restoreAfterRejectedWake(); return; }
      if (wakeCandidate && !confirmedQuestion) {
        const handoffAudio = wakeHandoffAudioRef.current.splice(0);
        wakeHandoffRef.current = false;
        beginWakeSession();
        void startNativeDictation(handoffAudio);
        return;
      }
      wakeHandoffRef.current = false;
      wakeHandoffAudioRef.current = [];
      const transcript = wakeCandidate ? confirmedQuestion! : confirmedWakeQuestion(rawTranscript) ?? rawTranscript.replace(/^(?:hey\s+)?(?:ren|run|ran|ryan|wren)\b[.,:;\s-]*/i, "").trim();
      if (isVoiceStopCommand(transcript)) { await endVoiceConversation(); return; }
      if (transcript) { beginWakeSession(); await askQuestion(transcript, true); }
      else {
        returnToWakeMode(false);
        if (!automatic || voicedFramesRef.current >= 2) setError("I didn't catch that. Tap the microphone and try again.");
      }
    } catch (reason) {
      if (session !== dictationSessionRef.current) return;
      traceVoice("dictation_finish_failed");
      traceVoice("error");
      stopNativeDictation();
      if (wakeCandidate) {
        restoreAfterRejectedWake();
        setError(reason instanceof Error ? reason.message : "Deepgram could not finish dictation. Try again.");
      } else {
        conversationOpenRef.current = false;
        awaitingFollowUpRef.current = false;
        closeWakeSession();
        showVoiceError(reason instanceof Error ? reason.message : "Deepgram could not finish dictation. Try again.");
      }
    }
  }

  async function requestOneTimePermissions() {
    setError("");
    try {
      const status = window.ren ? await window.ren.requestPermissions() : readyStatus;
      setPermission(status);
      if (status.ready) greet(status.microphone === "granted" ? "All set. From now on, just say “Hey Ren.”" : "Screen access is ready. Enable the microphone to begin.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Permissions could not be completed."); }
  }

  async function openPermissionSettings() {
    if (!window.ren) return;
    try {
      // A capture attempt registers Ren with macOS before opening the list.
      const status = await window.ren.requestPermissions();
      setPermission(status);
      if (status.ready) greet(status.microphone === "granted" ? "All set. From now on, just say “Hey Ren.”" : "Screen access is ready. Enable the microphone to begin.");
      else await window.ren.openPermissionSettings();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Ren couldn’t request screen access."); }
  }

  async function enableMicrophone() {
    if (!window.ren) return;
    setError("");
    try {
      // Request the device from the focused renderer. On macOS this presents
      // the TCC prompt for the signed app and also exercises the media path
      // that the wake listener will use after permission is granted.
      if (navigator.mediaDevices?.getUserMedia) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          stream.getTracks().forEach((track) => track.stop());
        } catch {
          // A previous denial is handled by the native status below.
        }
      }
      let status = await window.ren.permissionStatus();
      if (status.microphone === "not-determined") status = await window.ren.requestPermissions();
      setPermission(status);
      if (status.microphone !== "granted") {
        await window.ren.openPermissionSettings("microphone");
        setError("After enabling Ren in Microphone settings, quit and reopen Ren so macOS applies the grant.");
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Ren couldn’t request microphone access."); }
  }

  async function enableCircle() {
    const bridge = window.ren;
    if (!bridge) return;
    const status = await bridge.enableCircleInput();
    setPermission(status);
    if (status.interaction !== "granted") setError(bridge.platform === "darwin"
      ? "Allow Ren in Accessibility in System Settings, then return to Ren. If it is already on, remove the old Ren entry and add this signed Ren app."
      : "The global circle shortcut is unavailable on this desktop. You can still point and ask Ren.");
    else setError("");
  }

  function openVisionSettings() {
    conversationOpenRef.current = false;
    awaitingFollowUpRef.current = false;
    stopNativeDictation();
    setVoiceState("idle");
    visionOpenRef.current = true;
    setVisionOpen(true);
    setError("");
    void setExpanded(true);
    void refreshPrivacyApps();
  }

  async function refreshPrivacyApps() {
    if (!window.ren?.visiblePrivacyApps) return;
    try {
      setVisiblePrivacyApps(await window.ren.visiblePrivacyApps());
      setPrivacyError("");
    } catch (reason) { setPrivacyError(reason instanceof Error ? reason.message : "Visible apps could not be listed."); }
  }

  async function togglePrivacyApp(bundle: string) {
    if (!window.ren?.saveScreenPrivacySettings) return;
    const next = excludedApps.includes(bundle) ? excludedApps.filter((item) => item !== bundle) : [...excludedApps, bundle];
    try {
      const saved = await window.ren.saveScreenPrivacySettings(next);
      setExcludedApps(saved.excludedApps);
      setPrivacyError("");
    } catch (reason) { setPrivacyError(reason instanceof Error ? reason.message : "Could not save protected apps."); }
  }

  async function saveVision(event: FormEvent) {
    event.preventDefault();
    if (!window.ren) return;
    try {
      const status = await window.ren.saveVisionSettings({ apiKey: visionKey, model: visionModel, baseUrl: visionBase });
      setVision(status);
      setVisionKey("");
      nativeSpeechRef.current = await window.ren.speechAvailable();
      visionOpenRef.current = false;
      setVisionOpen(false);
      setError("");
      await setExpanded(false);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save the vision provider."); }
  }

  async function saveDeepgram() {
    if (!window.ren) return;
    try {
      setDeepgram(await window.ren.saveDeepgramKey(deepgramInput));
      setDeepgramInput("");
      setMicrophoneRevision((current) => current + 1);
      setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save the Deepgram key."); }
  }

  async function clearDeepgram() {
    if (!window.ren) return;
    try {
      setDeepgram(await window.ren.clearDeepgramKey());
      setMicrophoneRevision((current) => current + 1);
      setDeepgramInput("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not remove the Deepgram key."); }
  }

  async function speak(text: string, onEnd: () => void) {
    if (!window.ren?.onSpeechData || typeof AudioContext === "undefined") {
      setError("Speech playback is unavailable on this system.");
      onEnd(); return;
    }
    speechCancelRef.current?.();
    suppressSpeechUntilRef.current = Date.now() + 120_000;
    const id = crypto.randomUUID();
    const context = new AudioContext();
    let finished = false;
    let unsubscribe = () => {};
    let startTimer: ReturnType<typeof setTimeout> | null = null;
    let progressTimer: ReturnType<typeof setTimeout> | null = null;
    let player: PcmStreamPlayer | null = null;
    let receivedChunk = false;
    let held = false;
    let speechHold: { pause(): void; resume(): void } | null = null;
    traceVoice("playback_requested");
    const finish = (reason?: string, notify = true) => {
      if (finished) return;
      finished = true;
      if (startTimer) clearTimeout(startTimer);
      if (progressTimer) clearTimeout(progressTimer);
      unsubscribe();
      player?.dispose();
      speechCancelRef.current = null;
      if (speechHoldRef.current === speechHold) speechHoldRef.current = null;
      if (reason) { traceVoice("playback_failed"); setError(reason); showCompanion(); }
      traceVoice(reason ? "error" : "playback_done");
      suppressSpeechUntilRef.current = Date.now() + 300;
      if (notify) onEnd();
    };
    const expectProgressWithin = (ms: number) => {
      if (progressTimer) clearTimeout(progressTimer);
      if (held) return;
      progressTimer = setTimeout(() => {
        void window.ren?.cancelSpeech?.(id);
        finish("Ren's voice stopped responding. Please try again.");
      }, ms);
    };
    speechHold = {
      pause: () => {
        if (finished || held) return;
        held = true;
        if (startTimer) clearTimeout(startTimer);
        if (progressTimer) clearTimeout(progressTimer);
        void context.suspend().catch(() => finish("Ren could not pause speech for the wake check."));
      },
      resume: () => {
        if (finished || !held) return;
        held = false;
        expectProgressWithin(20_000 + (player?.remainingPlaybackMs ?? 0));
        void context.resume().catch(() => finish("Ren could not resume speech after the wake check."));
      },
    };
    speechHoldRef.current = speechHold;
    // A model response may finish while a tentative wake phrase is being
    // transcribed. Keep that new speech silent until the wake is confirmed.
    if (wakeCandidateRef.current || wakeHandoffRef.current) speechHold.pause();
    player = new PcmStreamPlayer(context, () => finish());
    unsubscribe = window.ren.onSpeechData((data) => {
      if (data.id !== id || finished) return;
      if (data.error) { finish(data.error); return; }
      try {
        if (data.chunk) {
          if (!receivedChunk) { receivedChunk = true; traceVoice("playback_started"); }
          player?.push(Uint8Array.from(atob(data.chunk), (character) => character.charCodeAt(0)));
          expectProgressWithin(20_000);
        }
        if (data.done) {
          player?.complete();
          if (!finished) expectProgressWithin(10_000 + (player?.remainingPlaybackMs ?? 0));
        }
      } catch (reason) { finish(reason instanceof Error ? reason.message : "Deepgram speech could not play."); }
    });
    speechCancelRef.current = () => {
      void window.ren?.cancelSpeech?.(id);
      finish(undefined, false);
    };
    if (!held) {
      startTimer = setTimeout(() => {
        if (context.state !== "running") finish("Audio playback did not start. Click Ren’s microphone button and try again.");
      }, 10_000);
      expectProgressWithin(20_000);
      void context.resume().catch(() => finish("Audio playback could not start."));
    }
    try {
      await window.ren.speak(id, text);
    } catch (reason) {
      finish(reason instanceof Error ? reason.message : "Deepgram speech is unavailable.");
    }
  }

  async function saveHosted() {
    if (!window.ren) return;
    try {
      const status = await window.ren.saveHostedImageSettings({ baseUrl: hostedUrl, accessToken: hostedToken });
      setHosted(status);
      setHostedToken("");
      setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save the Ren image service."); }
  }

  async function clearHosted() {
    if (!window.ren) return;
    try {
      const status = await window.ren.clearHostedImageSettings();
      setHosted(status);
      setHostedUrl(status.baseUrl);
      setHostedToken("");
      setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not disconnect the Ren image service."); }
  }

  async function clearVision() {
    if (!window.ren) return;
    try {
      const status = await window.ren.clearVisionSettings();
      setVision(status);
      setVisionModel(status.model);
      setVisionBase(status.baseUrl);
      setVisionKey("");
      setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not remove the vision provider."); }
  }

  function keepAwake() {
    awakeUntilRef.current = Date.now() + 20_000;
    if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current);
    collapseTimerRef.current = setTimeout(() => { if (voiceStateRef.current === "idle" && !dictationActiveRef.current && !visionOpenRef.current) void setExpanded(false); }, 20_000);
  }

  function greet(text = "Hey—what’s up? How can I help?") {
    setMessages((current) => [...current, { id: crypto.randomUUID(), role: "assistant", content: text }]);
    setVoiceState("responding"); keepAwake();
    suppressSpeechUntilRef.current = Date.now() + 2_500;
    void speak(text, returnToWakeMode);
  }

  function handleAmbientTranscript(transcript: string) {
    const remainder = confirmedWakeQuestion(transcript);
    if (remainder === null) return;
    beginWakeSession();
    showCompanion();
    keepAwake(); setVoiceState("listening");
    if (remainder) void askQuestion(remainder, true);
    else if (nativeWakeRef.current && nativeSpeechRef.current) void startNativeDictation();
    else greet(nativeWakeRef.current ? "Hey, I'm here. Ask me about what you're pointing at." : undefined);
  }

  async function captureBurst(question: string) {
    if (!window.ren) return { frames: [], pointer: { x: .5, y: .5 }, contextToken: undefined } satisfies ScreenContext;
    // A spoken interruption can arrive while the prior screenshot is still in
    // flight. Let it finish before issuing the replacement capture.
    if (captureInFlightRef.current) await captureInFlightRef.current.catch(() => {});
    const capture = window.ren.captureContext(!wantsVisualCreation(question), question);
    captureInFlightRef.current = capture;
    try { return await capture; }
    finally { if (captureInFlightRef.current === capture) captureInFlightRef.current = null; }
  }

  async function askQuestion(rawQuestion: string, fromVoice = false) {
    const clean = rawQuestion.trim(); if (!clean) return;
    if (requestErrorTimerRef.current) clearTimeout(requestErrorTimerRef.current);
    requestErrorTimerRef.current = null;
    if (/^(?:cancel|stop) (?:the |my )?(?:agent )?job[.!?]*$/i.test(clean) && agentJobIdRef.current && window.ren?.cancelAgentJob) {
      interruptCurrentResponse();
      setMessages((current) => [...current,
        { id: crypto.randomUUID(), role: "user", content: clean },
        { id: crypto.randomUUID(), role: "assistant", content: "I stopped that job." },
      ]);
      awaitingFollowUpRef.current = conversationOpenRef.current;
      setVoiceState("idle");
      hideCompanionSoon();
      return;
    }
    interruptCurrentResponse();
    if (!fromVoice) voiceTraceIdRef.current = null;
    const generation = ++askGenerationRef.current;
    if (wantsGuidedWorkflow(clean)) guidedTaskRef.current = clean;
    else if (!continuesGuidedWorkflow(clean) && !wantsToDelegateCurrentTask(clean) && !/^(?:why|how|what about|and|can you explain|tell me more)\b/i.test(clean)) guidedTaskRef.current = null;
    const history = guidedHistory(clean, messagesRef.current.slice(-8).map(({ role, content }) => ({ role, content })), guidedTaskRef.current);
    queuedIllustrationRef.current = false;
    askingRef.current = true;
    // Room audio may be playing while the user types. Only an active voice
    // conversation can use voice activity to interrupt an in-flight answer.
    if (!fromVoice) closeWakeSession();
    else if (wakeSessionTimerRef.current) {
      clearTimeout(wakeSessionTimerRef.current);
      wakeSessionTimerRef.current = null;
    }
    conversationOpenRef.current = fromVoice && (alwaysOnRef.current || wakeSessionActiveRef.current) && nativeSpeechRef.current && !voicePausedRef.current;
    showCompanion();
    if (expandedRef.current && !visionOpenRef.current && promptMode !== "chat") void setExpanded(false);
    awaitingFollowUpRef.current = false;
    stopNativeDictation();
    setError(""); setVoiceState("processing"); keepAwake();
    setMessages((current) => [...current, { id: crypto.randomUUID(), role: "user", content: clean }]);
    try {
      const jobTask = detectAgentJobIntent(clean);
      if (jobTask && window.ren?.startAgentJob) {
        const context = await captureBurst(clean);
        if (generation !== askGenerationRef.current) return;
        if (!context.contextToken) throw new Error("Ren could not capture the screen for this job.");
        if (fromVoice) traceVoice("request_sent");
        const started = await window.ren.startAgentJob({ task: jobTask, contextToken: context.contextToken });
        agentJobIdRef.current = started.id;
        setAgentJob(started);
        setVoiceState("processing");
        return;
      }
      const response = window.ren ? await (async () => {
        // Every question gets a fresh view of the current display. The user
        // should not need to phrase a question in a particular way for Ren to
        // understand what is visible now.
        const context = await captureBurst(clean).catch(() => null);
        if (generation !== askGenerationRef.current) return null;
        if (!context) {
          const contextToken = crypto.randomUUID();
          activeAskTokenRef.current = contextToken;
          if (fromVoice) traceVoice("request_sent");
          return window.ren!.ask({ question: clean, frames: [], contextToken, history, inputMode: fromVoice ? "voice" : "text" });
        }
        activeAskTokenRef.current = context.contextToken ?? null;
        if (fromVoice) traceVoice("request_sent");
        return window.ren!.ask({ question: clean, ...context, history, inputMode: fromVoice ? "voice" : "text" });
      })() : { answer: "I can see the interaction working in preview mode. The packaged desktop app will use your current screen and cursor as context.", annotations: [], provider: "demo" as const };
      if (!response || generation !== askGenerationRef.current) return;
      if (fromVoice) traceVoice("answer_ready");
      if (!response.reusedVisual) setImageAvailable(!!response.visualLesson && !interactiveSceneFor(response.visualLesson));
      setMessages((current) => [...current, { id: crypto.randomUUID(), role: "assistant", content: response.answer, provider: response.provider, followUps: response.followUps }]);
      setVoiceState("responding"); suppressSpeechUntilRef.current = Date.now() + Math.min(12_000, response.answer.length * 45);
      void speak(response.answer, () => {
        if (generation !== askGenerationRef.current) return;
        returnToWakeMode();
      });
      if (response.autoIllustrate && generation === askGenerationRef.current) void illustrate(true);
    } catch (reason) {
      if (generation !== askGenerationRef.current) return;
      if (fromVoice) traceVoice("request_failed");
      if (fromVoice) traceVoice("error");
      const message = friendlyAskError(reason);
      setError(message);
      returnToWakeMode();
      // A failed request must not leave the minimal sliver saying "Needs
      // attention" forever. Show the error briefly, then return to Ready.
      showCompanion();
      requestErrorTimerRef.current = setTimeout(() => {
        requestErrorTimerRef.current = null;
        setError((current) => current === message ? "" : current);
        hideCompanionSoon();
      }, 8_000);
    }
    finally { if (generation === askGenerationRef.current) { askingRef.current = false; activeAskTokenRef.current = null; } }
  }

  async function illustrate(automatic = false) {
    if (!window.ren) return;
    if (imageRenderingRef.current) { if (automatic) queuedIllustrationRef.current = true; return; }
    imageRenderingRef.current = true;
    setImageRendering(true); setError("");
    showCompanion();
    if (expandedRef.current && !visionOpenRef.current) void setExpanded(false);
    setImageAvailable(false);
    try { if (!await window.ren.generateIllustration(automatic)) setImageAvailable(true); }
    catch (reason) { setImageAvailable(true); setError(reason instanceof Error ? reason.message : "Could not render an illustration."); }
    finally {
      imageRenderingRef.current = false;
      setImageRendering(false);
      if (queuedIllustrationRef.current) {
        queuedIllustrationRef.current = false;
        void illustrate(true);
      } else hideCompanionSoon();
    }
  }

  function toggleListening() {
    if (nativeSpeechRef.current) {
      if (dictationActiveRef.current) void finishNativeDictation();
      else void startNativeDictation();
      return;
    }
    if (!recognitionRef.current) { showVoiceError("Connect Deepgram in AI settings to use voice."); return; }
    keepAwake();
    try { recognitionRef.current.start(); setVoiceState("listening"); }
    catch { showVoiceError("Speech recognition could not start. Check Deepgram settings."); }
  }

  const stripStatus = voiceMode.paused ? "Paused"
    : error ? "Needs attention"
    : agentJob?.status === "running" ? "Running job"
    : imageRendering ? "Drawing"
    : dictationActive ? "Listening"
    : voiceMode.alwaysOn && voiceState === "idle" ? "Hands-free on"
    : wakeSessionOpen && voiceState === "idle" ? "Follow up"
    : permission?.microphone !== "granted" ? "Mic off"
    : voiceLabels[voiceState].title;

  if (!expanded) return <button className={`ren-pebble state-${voiceState}`} onClick={(event) => { if (event.shiftKey) { setPanelTab("home"); setPromptMode("ask"); void setExpanded(true); } else toggleListening(); }} onContextMenu={(event) => { event.preventDefault(); openVisionSettings(); }} aria-label={dictationActive ? "Finish speaking to Ren" : "Start speaking to Ren"} title={error || "Click to talk. Shift-click for the full panel; right-click for settings."}><span className="pebble-mark"><span className="clicky-triangle" /></span><span className="pebble-copy"><strong>{stripStatus}</strong></span><VoiceMeter active={dictationActive || voiceState === "processing" || voiceState === "responding" || imageRendering} />{error && <span className="screen-reader-only" role="alert">{error}</span>}</button>;

  const needsSetup = !window.ren && !permission?.ready;
  return <main className="ambient-panel">
    <header className="ambient-header"><span className="panel-grip" aria-hidden="true">⋮⋮</span><button className={`panel-tab ${!visionOpen && panelTab === "home" ? "selected" : ""}`} onClick={() => { setVisionOpen(false); visionOpenRef.current = false; setPanelTab("home"); }}>⌂ <span>Home</span></button><button className={`panel-tab ${!visionOpen && panelTab === "agents" ? "selected" : ""}`} onClick={() => { setVisionOpen(false); visionOpenRef.current = false; setPanelTab("agents"); }}>◈ <span>Agents</span></button><button className={`panel-tab ${!visionOpen && panelTab === "connections" ? "selected" : ""}`} onClick={() => { setVisionOpen(false); visionOpenRef.current = false; setPanelTab("connections"); }}>⌁ <span>Connect</span></button><button className={`panel-chrome ${visionOpen ? "selected" : ""}`} onClick={openVisionSettings} aria-label="Open Ren settings">⚙</button><button className="panel-chrome" onClick={() => void setExpanded(false)} aria-label="Collapse Ren">×</button></header>

    {needsSetup ? <section className="onboarding-card"><span className="step-kicker">ONE-TIME SETUP</span><h2>Give Ren permission once.</h2><p>Allow microphone, screen recording, and pointer access now. After that, Ren starts quietly with your computer and only captures the screen when you ask a question.</p><div className="permission-row"><span>Microphone</span><b>{permission?.microphone ?? "checking"}</b></div><div className="permission-row"><span>Screen recording</span><b>{permission?.screen ?? "checking"}</b></div><div className="permission-row"><span>Circle shortcut</span><b>{permission?.interaction ?? "checking"}</b></div>{permission?.ready && permission.microphone !== "granted" ? <button className="allow-button" onClick={() => void enableMicrophone()}>Enable microphone</button> : <button className="allow-button" onClick={() => void requestOneTimePermissions()}>Allow and continue</button>}{permission && !permission.ready && <button className="settings-link" onClick={() => void openPermissionSettings()}>Request access and open system settings</button>}</section> : <>
      {!visionOpen && panelTab === "home" && <section className="panel-home">
        {permission && permission.microphone !== "granted" && <button type="button" className="panel-setup" onClick={() => void enableMicrophone()}>Microphone off · Enable voice</button>}
        {permission && permission.screen !== "granted" && <button type="button" className="panel-setup" onClick={() => void openPermissionSettings()}>Screen access off · Enable context</button>}
        <div className="panel-hero"><div className="hero-heading"><span className="hero-kicker">{promptMode === "agent" ? "AGENT WORK" : promptMode === "chat" ? "CHAT WITH REN" : "ASK REN"}</span><span className="hero-symbol" aria-hidden="true">✦</span></div><h1>{promptMode === "agent" ? "Task an agent" : promptMode === "chat" ? "Chat inside Ren" : "Ask Ren"}</h1><p>{promptMode === "agent" ? "Write a task and let Ren work on it in the background." : promptMode === "chat" ? "Continue the conversation in this panel." : "Ask with your voice, or type a quick question."}</p>
          {promptMode === "chat" ? <div className="panel-conversation" aria-label="Ren conversation">{messages.length ? messages.slice(-8).map((message) => <article key={message.id} className={message.role}><b>{message.role === "user" ? "YOU" : "REN"}</b><p>{message.content}</p>{message.role === "assistant" && message.followUps?.length ? <div className="panel-followups">{message.followUps.slice(0, 2).map((followUp) => <button key={followUp} onClick={() => void askQuestion(followUp)}>{followUp} ↗</button>)}</div> : null}</article>) : <p className="chat-empty">Your conversation will appear here.</p>}</div> : <div className="home-actions">{promptMode === "ask" && <button className="voice-guide" onClick={toggleListening}><span className="voice-guide-icon" aria-hidden="true">⌃</span><span><strong>Talk to Ren</strong><small>Click to speak. Three Control taps toggle hands-free mode on or off.</small></span><span aria-hidden="true">↗</span></button>}<div className="panel-suggestions"><span>✦ &nbsp; SUGGESTIONS</span><div className="suggestion-grid"><button onClick={() => { setPromptMode("ask"); setHomePrompt("Summarise what’s on my screen"); }}>▣ &nbsp; Summarise screen</button><button onClick={() => { setPromptMode("agent"); setHomePrompt("Look at my screen and help with the current task"); }}>◈ &nbsp; Start an agent</button><button onClick={openVisionSettings}>⚙ &nbsp; Open settings</button></div></div></div>}
          <div className="home-prompt-dock"><form className="panel-prompt" onSubmit={(event) => { event.preventDefault(); const text = homePrompt.trim(); if (!text) return; setHomePrompt(""); void askQuestion(promptMode === "agent" ? `spawn agent to ${text}` : text); }}><span className="prompt-symbol" aria-hidden="true">{promptMode === "agent" ? "◈" : promptMode === "chat" ? "▤" : "✦"}</span><input aria-label="Ask Ren" value={homePrompt} onChange={(event) => setHomePrompt(event.target.value)} placeholder={promptMode === "agent" ? "Task an agent…" : promptMode === "chat" ? "Chat with Ren…" : "Ask Ren…"} /><button type="button" className="prompt-mic" aria-label={dictationActive ? "Finish speaking to Ren" : "Start speaking to Ren"} onClick={toggleListening}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21m-4 0h8" /></svg></button><button type="submit" aria-label="Send Ren prompt" disabled={!homePrompt.trim()}>➤</button></form>
          <div className="prompt-modes"><button type="button" className={promptMode === "ask" ? "active" : ""} aria-pressed={promptMode === "ask"} onClick={() => setPromptMode("ask")}>✦ Ask</button><button type="button" className={promptMode === "agent" ? "active" : ""} aria-pressed={promptMode === "agent"} onClick={() => setPromptMode("agent")}>◈ Agent</button><button type="button" className={promptMode === "chat" ? "active" : ""} aria-pressed={promptMode === "chat"} onClick={() => setPromptMode("chat")}>▤ Chat</button></div>
          </div>
        </div>
        <div className="panel-status"><span>◈ {agentJob?.status === "running" ? "1 running" : "Agents ready"}</span><span>◇ {voiceMode.alwaysOn ? "Always on" : "Hey Ren only"}</span><span>◉ {stripStatus}</span></div>
        {error && <p className="panel-error" role="alert">{error}</p>}
      </section>}
      {!visionOpen && panelTab === "agents" && <section className="panel-list"><div className="list-heading"><span className="hero-kicker">AGENT WORK</span><h1>Agents</h1><p>Longer tasks appear here while Ren works.</p></div>{agentJob ? <article className="agent-summary"><span className="agent-status">{agentJob.status}</span><h2>{agentJob.task || "Current task"}</h2><p>{agentJob.answer || agentJob.error || "Ren is working on this task."}</p>{agentJob.status === "running" && <button onClick={() => { if (agentJobIdRef.current) void window.ren?.cancelAgentJob?.(agentJobIdRef.current); }}>Stop task</button>}</article> : <div className="panel-empty"><span>◈</span><strong>No agent tasks yet</strong><p>Ask Ren to research, build, or work on a larger task.</p></div>}</section>}
      {!visionOpen && panelTab === "connections" && <section className="panel-list"><div className="list-heading"><span className="hero-kicker">LOCAL CONNECTIONS</span><h1>Connections</h1><p>Connect the services Ren uses for voice and screen-aware answers.</p></div><button className="connection-row" onClick={openVisionSettings}><span>◉</span><span><strong>Deepgram voice</strong><small>{deepgram.mode === "connected" ? "Connected" : "Connect to use voice"}</small></span><b>↗</b></button><button className="connection-row" onClick={openVisionSettings}><span>✦</span><span><strong>OpenAI vision</strong><small>{vision.mode === "connected" ? "Connected" : "Connect for screen-aware answers"}</small></span><b>↗</b></button></section>}
      {visionOpen ? <form className="vision-settings" onSubmit={(event) => void saveVision(event)}><span className="step-kicker">CLOUD VOICE</span><h2>Connect Deepgram</h2><p>Ren keeps the small “Hey Ren” detector on your Mac. After it wakes, Ren streams your spoken question to Deepgram for transcription and sends reply text to Deepgram for speech. Ask a follow-up within 15 seconds after Ren finishes speaking without repeating “Hey Ren”. After the pause, say “Hey Ren” to start again. Always-on mode stays open until you turn it off. Deepgram may charge for usage.</p><label>Deepgram API key<input aria-label="Deepgram API key" type="password" value={deepgramInput} onChange={(event) => setDeepgramInput(event.target.value)} placeholder={deepgram.mode === "demo" ? "Enter your Deepgram key" : "Deepgram key saved"} autoComplete="off" /></label><div className="vision-actions"><button type="button" className="allow-button" onClick={() => void saveDeepgram()}>Save Deepgram key</button>{deepgram.mode === "connected" && <button type="button" onClick={() => void clearDeepgram()}>Remove Deepgram key</button>}</div><span className="step-kicker">SCREEN-AWARE ANSWERS</span><h2>Connect OpenAI</h2><p>Ren takes a fresh screen snapshot for every question and sends it with your question to OpenAI. OpenAI may charge for requests.</p><label>Model<input aria-label="Vision model" value={visionModel} onChange={(event) => setVisionModel(event.target.value)} spellCheck={false} /></label><label>OpenAI API key<input aria-label="OpenAI API key" type="password" value={visionKey} onChange={(event) => setVisionKey(event.target.value)} placeholder={vision.mode === "connected" ? "Leave blank to keep saved key" : "Enter your OpenAI key"} autoComplete="off" /></label><div className="vision-actions"><button type="submit" className="allow-button">Save OpenAI key</button><button type="button" onClick={() => { setDeepgramInput(""); setError(""); void setExpanded(false); }}>Back to Ren</button>{vision.mode === "connected" && <button type="button" onClick={() => void clearVision()}>Remove OpenAI key</button>}</div><div className="hosted-settings"><span className="step-kicker">REALISTIC ON-SCREEN IMAGES</span><h2>Ren image service</h2><p>{hosted.mode === "demo" ? "Connect the Ren hosted image service once. Your validated lesson part names and connections go to this service when you approve an illustration; no screen screenshot is sent. The service uses your Ren illustration allowance." : `Connected to ${hosted.host}. Illustration requests use your Ren allowance; no screen screenshot is sent.`}</p><label>Ren image service URL<input aria-label="Ren image service URL" value={hostedUrl} onChange={(event) => setHostedUrl(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void saveHosted(); } }} placeholder="https://images.ren.example/v1" spellCheck={false} /></label><label>Ren access token<input aria-label="Ren access token" type="password" value={hostedToken} onChange={(event) => setHostedToken(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void saveHosted(); } }} placeholder={hosted.mode === "connected" ? "Leave blank to keep saved token" : "Enter your Ren access token"} autoComplete="off" /></label><div className="vision-actions"><button type="button" className="allow-button" onClick={() => void saveHosted()}>Save image service</button>{hosted.mode === "connected" && <button type="button" onClick={() => void clearHosted()}>Disconnect service</button>}</div></div></form>
      : null}
      {visionOpen && <section className="shortcut-settings" aria-label="Screen privacy settings"><span className="step-kicker">SCREEN PRIVACY</span><h2>Protected apps</h2><p>Ren blocks screen capture when a protected app has a window on the display. Common password managers are protected automatically. Choose other visible apps to protect too.</p><div className="vision-actions"><button type="button" onClick={() => void refreshPrivacyApps()}>Refresh visible apps</button></div>{privacyError && <p role="alert">{privacyError}</p>}{visiblePrivacyApps.filter((app, index, apps) => app.bundle && app.bundle !== "ai.ren.teacher" && apps.findIndex((item) => item.bundle === app.bundle) === index).map((app) => <label key={app.bundle} className="permission-row"><span>{app.name}{app.protectedByDefault ? " · Protected automatically" : ""}</span><input type="checkbox" aria-label={`Protect ${app.name}`} checked={app.protectedByDefault || excludedApps.includes(app.bundle)} disabled={app.protectedByDefault} onChange={() => void togglePrivacyApp(app.bundle)} /></label>)}{excludedApps.filter((bundle) => !visiblePrivacyApps.some((app) => app.bundle === bundle)).map((bundle) => <div className="permission-row" key={bundle}><span>{bundle}</span><button type="button" onClick={() => void togglePrivacyApp(bundle)}>Remove protection</button></div>)}</section>}
      {visionOpen && <section className="shortcut-settings"><span className="step-kicker">MAC SHORTCUTS</span><h2>Voice and screen access</h2><div className="permission-row"><span>Microphone · voice</span><b>{permission?.microphone ?? "checking"}</b></div><div className="permission-row"><span>Accessibility · triple Control and circle</span><b>{permission?.interaction ?? "checking"}</b></div><div className="permission-row"><span>Screen Recording · on-demand context</span><b>{permission?.screen ?? "checking"}</b></div><div className="vision-actions">{permission?.microphone !== "granted" && <button type="button" className="allow-button" onClick={() => void enableMicrophone()}>Enable microphone</button>}{permission?.interaction !== "granted" && <button type="button" className="allow-button" onClick={() => void enableCircle()}>Enable keyboard shortcut</button>}{permission?.screen !== "granted" && <button type="button" onClick={() => void openPermissionSettings()}>Enable screen context</button>}</div></section>}
    </>}
  </main>;
}
