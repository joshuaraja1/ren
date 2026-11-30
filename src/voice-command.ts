/** Short spoken commands that end the current voice conversation and cancel its work. */
export function isVoiceStopCommand(transcript: string) {
  const command = transcript.trim().replace(/^(?:hey\s+)?(?:ren|run|ran|ryan|wren)[,.:;!\s-]+/i, "")
    .replace(/[,.:;!\s-]+(?:ren|run|ran|ryan|wren)[.!\s]*$/i, "");
  return /^(?:stop(?:\s+(?:listening|talking|speaking|the\s+(?:answer|response|task|job)))?(?:[.!\s]+that(?:'|’)s\s+enough)?|enough|that(?:'|’)s\s+enough|be\s+quiet|goodbye|bye|cancel)[.!\s]*$/i.test(command.replace(/^hey[,\s]+(?=stop\b)/i, ""));
}
