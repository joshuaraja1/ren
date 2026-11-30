/** An explicit request for Ren to act in the visible application. */
export function mentionsNamedTarget(question: string): boolean {
  if (/\b(?:in|using)\s+(?:plain|simple|clear|formal|casual)\b/i.test(question)) return false;
  return /\b(?:in|using)\s+(?!(?:a|an|the|my|your|this|that)\b)[a-z][\w.+-]{1,}(?:\s+[\w.+-]+){0,3}/i.test(question);
}

/** An instruction to bring an app forward, including a later clause in a spoken question. */
export function wantsAppLaunch(question: string): boolean {
  const command = question.trim().replace(/^(?:hey|hi)\s+(?:ren|run|ran|ryan)[,.\s]+/i, "").trim();
  return /(?:^|[.!?,;]\s+)(?:(?:please|can|could|would|will)\s+(?:you\s+)?)?(?:go ahead and\s+)?(?:open|launch|bring up|switch to)\s+(?:(?:the|my|your)\s+)?[a-z0-9][\w.+-]*(?:\s+[a-z0-9][\w.+-]*){0,3}/i.test(command)
    || /\b(?:i want|i need|i(?:'d| would) like)\s+(?:you|ren)\s+to\s+(?:open|launch|bring up|switch to)\s+(?:(?:the|my|your)\s+)?[a-z0-9]/i.test(command);
}

/** Spoken requests may start with a conversational lead-in before the command. */
function appQuitSubjects(question: string): string[] | null {
  const command = question.trim()
    .replace(/^(?:hey|hi)\s+(?:ren|run|ran|ryan)[,.\s]+/i, "")
    .replace(/^(?:(?:okay|ok|alright|now|then|and then|and|so|well)[,\s]+){1,3}/i, "")
    .replace(/^(?:hey|hi)\s+(?:ren|run|ran|ryan)[,.\s]+/i, "")
    // Spoken users often restate what "close" means after naming the apps.
    // Keep the named targets; do not let the explanatory tail send the action
    // to the general answer model, which cannot execute it.
    .replace(/[,\s]+(?:fully|completely)?\s*close\s+out\s+of\s+(?:it|them)\b.*$/i, "")
    .trim();
  if (/^(?:how|where|why|what|explain|describe|teach|tell me|show me|walk me through|guide me through)\b/i.test(command)) return null;
  const match = command.match(/^(?:(?:please|can you|could you|would you|will you|i want you to|i need you to)\s+)?(?:(?:go ahead and|just|also|please)\s+)?(?:close(?: out)?|quit|exit|shut down)\s+(.+?)(?:[,\s]+for me)?(?:[,\s]+now)?(?:[,\s]+please)?[?.!]*$/i);
  const subjects = match?.[1]?.trim().split(/\s*,\s*(?:and\s+)?|\s+and\s+/i) ?? [];
  if (!subjects.length || subjects.length > 3) return null;
  if (subjects.some((subject) => !subject
    || /\b(?:file|document|window|tab|page|folder|menu|dialog|account|enough|them|both|apps)\b/i.test(subject)
    || !/^(?:(?:the|my|this|that)\s+)?(?:app|application|program|it|[a-z0-9][\w.+-]*(?:\s+[a-z0-9][\w.+-]*){0,3}(?:\s+(?:app|application|program))?)$/i.test(subject))) return null;
  return subjects;
}

/** A plural close request can refer to apps opened earlier in the conversation. */
export function wantsPluralAppQuit(question: string): boolean {
  const command = question.trim().replace(/^(?:hey|hi)\s+(?:ren|run|ran|ryan)[,.\s]+/i, "").trim();
  if (/^(?:how|where|why|what|explain|describe|teach|tell me|show me|walk me through|guide me through)\b/i.test(command)) return false;
  const close = /\b(?:close(?: out)?|quit|exit|shut down)\s+(?:them|both(?: of them| apps?)?|the (?:two|both) apps?|those apps?)\b/i.exec(command);
  if (!close) return false;
  const lead = command.slice(0, close.index).trim();
  return !lead || /\b(?:can|could|would|will)\s+you\b|\bi\s+(?:want|need)\s+you\s+to\b|\bplease\b/i.test(lead);
}

/** Resolve "close them" only from a recent explicit app launch request. */
export function namedAppsToQuitFromHistory(question: string, history: { role: "user" | "assistant"; content: string }[]): string[] | null {
  const direct = namedAppsToQuit(question);
  if (direct || !wantsPluralAppQuit(question)) return direct;
  for (let index = history.length - 1; index >= 0; index--) {
    const turn = history[index];
    if (turn.role !== "user" || !wantsAppLaunch(turn.content)) continue;
    const asQuitRequest = turn.content.replace(/\b(?:open|launch|bring up)\b/i, "close");
    const names = namedAppsToQuit(asQuitRequest);
    if (names) return names;
  }
  return null;
}

/** A request to quit an application, as opposed to closing a document or tab. */
export function wantsAppQuit(question: string): boolean {
  return appQuitSubjects(question) !== null || wantsPluralAppQuit(question);
}

/** Explicitly named apps; a generic "the app" stays tied to screen context. */
export function namedAppsToQuit(question: string): string[] | null {
  const subjects = appQuitSubjects(question);
  if (!subjects) return null;
  const names = subjects.map((subject) => subject.replace(/^(?:the|my|this|that)\s+/i, "").replace(/\s+(?:app|application|program)$/i, ""));
  return names.some((name) => /^(?:app|application|program|it)$/i.test(name)) ? null : names;
}

export function namedAppToQuit(question: string): string | null {
  const names = namedAppsToQuit(question);
  return names?.length === 1 ? names[0] : null;
}

/** Keep a short action follow-up in the same app or web field as the prior turn. */
export function targetRequestForAction(question: string, history: { role: "user" | "assistant"; content: string }[]): string {
  const namesTarget = (text: string) => mentionsNamedTarget(text)
    || wantsAppLaunch(text)
    || namedAppsToQuit(text) !== null
    || /\b(?:in|into|on)\s+(?:(?:a|an|the|my|your)\s+)?(?:google\s+docs?|notes?|pages?|sheets?|slides?|document)\b/i.test(text)
    || /\b(?:text|search|chat)\s*box\b|\b(?:input|comment)\s*field\b/i.test(text)
    || /\b(?:in|using)\s+(?:the|my)\s+[A-Z][\w.+-]{2,}\b/.test(text);
  if (namesTarget(question)) return question;
  for (let index = history.length - 1; index >= 0; index--) {
    const turn = history[index];
    if (turn.role !== "user") continue;
    if (!wantsComputerExecution(turn.content)) break;
    if (namesTarget(turn.content)) return turn.content;
  }
  return question;
}

export function wantsComputerExecution(question: string, history: { role: "user" | "assistant"; content: string }[] = []): boolean {
  const command = question.trim().replace(/^(?:hey|hi)\s+(?:ren|run|ran|ryan)[,.\s]+/i, "").trim();
  const appLaunch = wantsAppLaunch(command);
  const appQuit = wantsAppQuit(command);
  if (!appLaunch && !appQuit && /^(?:how|where|why|what|(?:(?:can|could|would|will) you\s+)?(?:explain|describe|teach|tell me|show me|walk me through|guide me through|help me understand))\b/i.test(command)) return false;
  // A short second utterance often omits both "for me" and the app name. It
  // must still reach the same screen operator as the first explicit typing task.
  const directTyping = /^(?:(?:please|could you please)\s+)?(?:(?:can|could|would|will)\s+you\s+|i(?:'d| would) like you to\s+)?(?:go ahead and\s+)?(?:type|enter|paste)\b(?!\s+of\b)/i.test(command);
  const writeInField = /\b(?:write|put)\b.{0,120}\b(?:in|into)\b.{0,50}\b(?:text\s*box|input|field|chat|search|comment)\b/i.test(command);
  const writeInDocument = /\b(?:write|draft|compose|add|insert)\b.{0,120}\b(?:in|into|on)\s+(?:(?:a|an|the|my|your)\s+)?(?:google\s+docs?|docs?|notes?|pages?|sheets?|slides?|document)\b/i.test(command);
  const visibleAction = /\b(?:click|type|drag|scroll|select|press|fill out|move the cursor)\b.{0,100}\b(?:this|that|the|for me|on (?:my|the) screen)\b/i.test(question)
    || /\bdraw\b.{0,100}\b(?:on (?:my|the) screen|in (?:this|the|my) (?:app|software|program))\b/i.test(question);
  const actionRequest = /\b(?:do|perform|complete|finish|set up|configure|operate|make|create|build|run)\b/i.test(question);
  const softwareArtifact = /\b(?:model|sketch|chart|table|sheet|slide|presentation|drawing|design|file|document|spreadsheet|simulation|analysis|formula|image|photo|video|clip|project|form|post)\b/i.test(question);
  const inApp = actionRequest && (/\b(?:in (?:this|the|my) (?:\w+ )?(?:app|software|program)|on (?:my|the) screen)\b/i.test(question) || (softwareArtifact && mentionsNamedTarget(question)));
  const anaphoric = /^(?:(?:can|could|will|would) you\s+|please\s+)?(?:do|make|create|build|finish|run)\s+(?:it|that|this|the model|the analysis)\s+(?:for me|yourself)[?.! ]*$/i.test(question.trim());
  const embeddedDelegation = /\b(?:can|could|will|would) you\s+(?:do|make|create|build|finish|run)\s+(?:it|that|this)\s+for me\b/i.test(question);
  const followup = /^(?:(?:can|could|will|would) you\s+|please\s+)?(?:do|make|create|build|finish|run)\s+(?:it|that|this|the model|the analysis)\s+(?:for me|yourself)[?.! ]*$/i.test(question.trim())
    && history.some((turn) => turn.role === "user" && /\b(?:walk me through|guide me through|step[ -]by[ -]step|show me how to)\b/i.test(turn.content));
  return appLaunch || appQuit || directTyping || writeInField || writeInDocument || visibleAction || inApp || anaphoric || embeddedDelegation || followup;
}
