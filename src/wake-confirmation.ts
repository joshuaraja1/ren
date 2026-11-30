/** A local wake candidate must be present in the first transcript before Ren answers. */
export function confirmedWakeQuestion(transcript: string): string | null {
  // Speech recognition commonly spells the name as "run", "ran", "Ryan", or "wren".
  const match = transcript.match(/\bhey[\s,.-]+(?:ren|run|ran|ryan|wren)\b/i);
  if (!match) return null;
  return transcript.slice((match.index ?? 0) + match[0].length).replace(/^[,.:;!?\s-]+/, "").trim();
}

/** The local detector has already heard Ren; speech recognition can omit the name. */
export function questionAfterLocalWake(transcript: string): string | null {
  const confirmed = confirmedWakeQuestion(transcript);
  if (confirmed !== null) return confirmed;

  // Require a request-shaped utterance so a stray local hit on a TV show does
  // not turn ordinary dialogue into an instruction. The local detector is
  // still the only way into this path.
  const candidate = transcript.trim().replace(/^[,.:;!?\s-]+/, "");
  if (!/^(?:(?:can|could|would|will)\s+you\b|(?:please\s+)?(?:open|close|quit|launch|start|type|write|tell|show|explain|help|find|search|read|summari[sz]e|answer|continue|stop)\b|(?:what|where|when|why|how|who|which|is|are|do|does|did)\b)/i.test(candidate)) return null;
  return candidate;
}
