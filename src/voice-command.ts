/** Short spoken commands that end the current voice conversation and cancel its work. */
export function isVoiceStopCommand(transcript: string) {
  return /^(?:stop(?:\s+(?:listening|talking|speaking|the\s+(?:answer|response|task|job)))?|enough|that(?:'|’)s\s+enough|be\s+quiet|goodbye|bye(?:\s+ren)?|cancel)[.!\s]*$/i.test(transcript.trim());
}
