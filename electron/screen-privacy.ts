import { app } from "electron";
import { execFile } from "node:child_process";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Bounds } from "./display-geometry.js";

const execFileAsync = promisify(execFile);
const settingsPath = () => join(app.getPath("userData"), "screen-privacy.json");
const validBundle = (value: unknown): value is string => typeof value === "string" && /^[\w.-]{3,160}$/.test(value);
const defaultBundles = new Set([
  "com.1password.1password", "com.agilebits.onepassword7", "com.agilebits.onepassword-osx",
  "com.bitwarden.desktop", "org.keepassxc.keepassxc", "com.apple.Passwords",
]);
const defaultNames = /^(?:1password|bitwarden|dashlane|enpass|keeper|keeperpasswordmanager|keepassxc|lastpass|nordpass|passwords|protonpass|roboform)$/i;
const normalizedAppName = (name: string) => name.trim().replace(/\.exe$/i, "").replace(/[\s_-]+/g, "");

export type PrivacyApp = { bundle: string; name: string };
export type ScreenPrivacySettings = { excludedApps: string[] };

export function parseExcludedApps(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 50 || value.some((item) => !validBundle(item))) throw new Error("Choose up to 50 valid app identifiers.");
  return [...new Set(value)].sort();
}

/** Unknown window ownership is unsafe because the full display may contain private content. */
export function blockedCaptureApp(windows: PrivacyApp[], userExcluded: string[]): PrivacyApp | null {
  if (!Array.isArray(windows)) throw new Error("Ren could not inspect visible windows safely.");
  const excluded = new Set(userExcluded);
  for (const item of windows) {
    if (!item || typeof item.name !== "string" || !validBundle(item.bundle)) throw new Error("Ren could not identify a visible window. Screen capture was stopped.");
    if (defaultBundles.has(item.bundle) || defaultNames.test(normalizedAppName(item.name)) || excluded.has(item.bundle)) return item;
  }
  return null;
}

export async function screenPrivacySettings(): Promise<ScreenPrivacySettings> {
  try {
    const saved = JSON.parse(await readFile(settingsPath(), "utf8")) as { excludedApps?: unknown };
    return { excludedApps: parseExcludedApps(saved.excludedApps) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { excludedApps: [] };
    throw new Error("Ren could not read screen privacy settings. Screen capture was stopped.");
  }
}

export async function saveScreenPrivacySettings(value: unknown): Promise<ScreenPrivacySettings> {
  const excludedApps = parseExcludedApps(value);
  const temporary = `${settingsPath()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify({ excludedApps }), { encoding: "utf8", mode: 0o600 });
    await rename(temporary, settingsPath());
  } catch { throw new Error("Ren could not save screen privacy settings."); }
  return { excludedApps };
}

export function parsePrivacyInventory(stdout: string): PrivacyApp[] {
  const line = stdout.split("\n").find((item) => item.startsWith("REN_PRIVACY_INVENTORY:"));
  if (!line) throw new Error("Ren could not inspect visible windows safely.");
  try {
    const value = JSON.parse(line.slice("REN_PRIVACY_INVENTORY:".length)) as unknown;
    if (!Array.isArray(value)) throw new Error("Invalid inventory");
    if (value.some((item) => !item || typeof item !== "object" || !validBundle((item as PrivacyApp).bundle) || typeof (item as PrivacyApp).name !== "string")) throw new Error("Invalid window");
    return value as PrivacyApp[];
  } catch { throw new Error("Ren could not identify a visible window. Screen capture was stopped."); }
}

export function privacyInventoryInvocation(path: string, bounds: Bounds): { command: string; args: string[] } {
  const request = JSON.stringify({ action: "privacy-inventory", screenBounds: bounds });
  if (path.endsWith(".ps1")) return { command: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path] };
  return path.endsWith(".swift")
    ? { command: "/usr/bin/swift", args: [path, request] }
    : { command: path, args: [request] };
}

export async function visiblePrivacyApps(scriptPath: string, bounds: Bounds): Promise<PrivacyApp[]> {
  if (process.platform !== "darwin" && process.platform !== "win32") throw new Error("Screen privacy checks are not yet supported on this platform.");
  try {
    const { command, args } = privacyInventoryInvocation(scriptPath, bounds);
    const { stdout } = await execFileAsync(command, args, { timeout: 15_000, maxBuffer: 100_000 });
    return parsePrivacyInventory(stdout);
  } catch (error) {
    if (error instanceof Error && /could not (inspect|identify)/i.test(error.message)) throw error;
    throw new Error("Ren could not inspect visible windows safely. Screen capture was stopped.");
  }
}

export async function assertScreenPrivacy(scriptPath: string, bounds: Bounds): Promise<void> {
  const [settings, windows] = await Promise.all([screenPrivacySettings(), visiblePrivacyApps(scriptPath, bounds)]);
  const blocked = blockedCaptureApp(windows, settings.excludedApps);
  if (blocked) throw new Error(`${blocked.name} is protected from Ren screen capture. Close or hide its window, or ask without screen context.`);
}
