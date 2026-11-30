// Follows OpenClicky's MacActions pattern: resolve a typed command locally,
// execute it with the OS API, and report its concrete result.
import { mkdir, lstat } from "node:fs/promises";
import { join } from "node:path";

export async function runNativeDesktopAction(
  question: string,
  directoryFor: (location: "desktop" | "documents" | "downloads") => string,
): Promise<string | null> {
  const match = question.trim().match(/^(?:please\s+)?(?:can you\s+)?(?:create|make)\s+(?:a\s+)?(?:new\s+)?folder\s+(?:called|named)\s+(.+?)\s+(?:on|in)\s+(?:my\s+|the\s+)?(desktop|documents|downloads)[.!?]?$/i);
  if (!match) return null;

  const name = match[1].trim().replace(/^["“](.*)["”]$/, "$1");
  if (!name || name === "." || name === ".." || /[/\\:\x00-\x1f]/.test(name)) {
    return "Give the folder a single name without path separators.";
  }
  const location = match[2].toLowerCase() as "desktop" | "documents" | "downloads";
  const target = join(directoryFor(location), name);
  try {
    await mkdir(target);
    return `Created the folder “${name}” in ${match[2]}.`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      const existing = await lstat(target).catch(() => null);
      if (existing?.isDirectory()) return `The folder “${name}” already exists in ${match[2]}.`;
    }
    return `I couldn't create the folder “${name}” in ${match[2]}.`;
  }
}
