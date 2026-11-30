import type { VisionCredentials } from "./vision-settings.js";
import { wantsCurrentScreen } from "./screen-intent.js";
import type { ComputerAction } from "./computer-operator.js";

type Turn = { role: "user" | "assistant"; content: string };
type Decision = { mode?: unknown; app?: unknown; confidence?: unknown };

/** Implicit lookup may read a newly opened app, but never manipulate its UI. */
export function restrictImplicitComputerAction(action: ComputerAction): ComputerAction {
  if (action.action === "wait" || action.action === "done" || action.action === "blocked") return action;
  return { action: "blocked", reason: "I opened the app, but using its controls needs a direct request from you." };
}

/**
 * Only direct requests for a present result are candidates for implicit app
 * use. Explanations, screen questions, and creation requests retain their
 * existing routes. The model makes the final decision for candidates.
 */
export function mayNeedCurrentInformation(question: string, history: Turn[] = []): boolean {
  const text = question.trim().replace(/^(?:hey|hi)\s+(?:ren|run|ran|ryan)[,.\s]+/i, "");
  if (wantsCurrentScreen(text, history)) return false;
  if (/\b(?:how to|how do|how does|why|explain|teach|walk me through|guide me|step[ -]by[ -]step|make|create|build|write|draw|design)\b/i.test(text)) return false;
  return /^(?:what(?:'s| is| are)|how(?:'s| is| are)|where(?:'s| is)|who(?:'s| is)|when(?:'s| is)|tell me|show me|give me|check|find out|look up|can you (?:tell me|check|find out|look up))\b/i.test(text);
}

function parseDecision(raw: unknown): { app: string } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Decision;
  if (value.mode !== "operate" || typeof value.confidence !== "number" || value.confidence < 0.9 || value.confidence > 1) return null;
  if (typeof value.app !== "string" || !/^[\p{L}\p{N}][\p{L}\p{N} .+-]{1,58}$/u.test(value.app) || value.app.trim() !== value.app) return null;
  if (/\b(?:terminal|shell|console|settings|password|keychain|wallet|bank)\b/i.test(value.app)) return null;
  return { app: value.app };
}

/** Returns a read-only screen task, or lets the ordinary answer path continue. */
export async function planImplicitComputerTask(
  question: string,
  history: Turn[],
  credentials: VisionCredentials | null,
  signal?: AbortSignal,
): Promise<string | null> {
  if (!credentials || !mayNeedCurrentInformation(question, history)) return null;
  const response = await fetch(`${credentials.baseUrl}/chat/completions`, {
    method: "POST",
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8_000)]) : AbortSignal.timeout(8_000),
    headers: { "content-type": "application/json", authorization: `Bearer ${credentials.apiKey}` },
    body: JSON.stringify({
      model: credentials.model,
      max_completion_tokens: 140,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: `You route a spoken request. Return ONLY JSON: {"mode":"answer"|"operate","app":null|string,"confidence":0.0}. Choose operate only when the user directly requests a present, time-sensitive fact that an ordinary answer cannot verify, and opening a familiar local app could provide that fact read-only. The app must be clearly associated with the request; use its ordinary short name. Choose answer for explanations, general knowledge, calculations, screen questions, hypothetical questions, requests about past or future events without a live source, or whenever unsure. Never choose a terminal, system settings, password manager, financial account, or an app that would require writing, sending, purchasing, or changing data. Examples: "What's the weather?" -> {"mode":"operate","app":"Weather","confidence":0.98}; "What is weather?" -> {"mode":"answer","app":null,"confidence":1}; "What is 2+2?" -> {"mode":"answer","app":null,"confidence":1}. No other text.` },
        { role: "user", content: `Question: ${question.slice(0, 1000)}\nRecent conversation: ${JSON.stringify(history.slice(-4)).slice(0, 2000)}` },
      ],
    }),
  });
  if (!response.ok) return null;
  const payload = await response.json() as { choices?: { message?: { content?: string } }[] };
  const content = payload.choices?.[0]?.message?.content;
  if (!content || content.length > 1000) return null;
  let decision: { app: string } | null = null;
  try { decision = parseDecision(JSON.parse(content)); } catch { return null; }
  if (!decision) return null;
  return `Open ${decision.app} and inspect its current visible information to answer this request: ${question.slice(0, 1000)}. Do not click, type, drag, scroll, press keys, change data, or claim facts that are not visible.`;
}
