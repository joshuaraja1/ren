// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ directory: "" }));
vi.mock("electron", () => ({ app: { getPath: () => state.directory } }));
import { blockedCaptureApp, parseExcludedApps, parsePrivacyInventory, saveScreenPrivacySettings, screenPrivacySettings } from "./screen-privacy.js";

afterEach(async () => {
  if (state.directory) await rm(state.directory, { recursive: true, force: true });
  state.directory = "";
});

describe("screen capture privacy", () => {
  it("blocks a password manager anywhere on the captured display", () => {
    expect(blockedCaptureApp([
      { bundle: "com.apple.Safari", name: "Safari" },
      { bundle: "com.1password.1password", name: "1Password" },
    ], [])).toEqual({ bundle: "com.1password.1password", name: "1Password" });
    expect(blockedCaptureApp([{ bundle: "com.unknown.vault", name: "Bitwarden" }], [])).not.toBeNull();
  });

  it("blocks user-protected apps and refuses unknown ownership", () => {
    expect(blockedCaptureApp([{ bundle: "com.example.editor", name: "Editor" }], ["com.example.editor"])).not.toBeNull();
    expect(blockedCaptureApp([{ bundle: "com.example.editor", name: "Editor" }], [])).toBeNull();
    expect(() => blockedCaptureApp([{ bundle: "", name: "Unknown" }], [])).toThrow(/identify a visible window/);
  });

  it("validates persisted exclusions and fails closed on corrupt settings", async () => {
    state.directory = await mkdtemp(join(tmpdir(), "ren-privacy-"));
    expect(await screenPrivacySettings()).toEqual({ excludedApps: [] });
    expect(await saveScreenPrivacySettings(["com.example.editor", "com.example.editor"])).toEqual({ excludedApps: ["com.example.editor"] });
    expect(await screenPrivacySettings()).toEqual({ excludedApps: ["com.example.editor"] });
    expect(() => parseExcludedApps(["com.example.editor", "invalid bundle id"])).toThrow(/valid app identifiers/);
    await writeFile(join(state.directory, "screen-privacy.json"), "{bad-json");
    await expect(screenPrivacySettings()).rejects.toThrow(/capture was stopped/);
  });

  it("rejects missing or malformed native window inventory", () => {
    expect(parsePrivacyInventory('REN_PRIVACY_INVENTORY:[{"bundle":"com.apple.Safari","name":"Safari"}]\n')).toEqual([{ bundle: "com.apple.Safari", name: "Safari" }]);
    expect(() => parsePrivacyInventory("" )).toThrow(/inspect visible windows/);
    expect(() => parsePrivacyInventory('REN_PRIVACY_INVENTORY:[{"bundle":"","name":"Unknown"}]')).toThrow(/identify a visible window/);
  });
});
