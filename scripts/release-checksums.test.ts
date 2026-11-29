// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const directories: string[] = [];
const run = (action: string, directory: string) => spawnSync(process.execPath, ["scripts/release-checksums.mjs", action, directory], { encoding: "utf8" });

afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });

describe("release checksum manifest", () => {
  it("verifies exact package bytes and rejects tampering or an added package", () => {
    const directory = mkdtempSync(join(tmpdir(), "ren-release-check-"));
    directories.push(directory);
    const packagePath = join(directory, "Ren-0.1.0-linux-x64.AppImage");
    writeFileSync(packagePath, "original package");
    expect(run("create", directory).status).toBe(0);
    expect(readFileSync(join(directory, "SHA256SUMS"), "utf8")).toMatch(/  Ren-0\.1\.0-linux-x64\.AppImage\n$/);
    expect(run("verify", directory).status).toBe(0);
    writeFileSync(packagePath, "tampered package");
    expect(run("verify", directory).stderr).toMatch(/Checksum mismatch/);
    writeFileSync(packagePath, "original package");
    writeFileSync(join(directory, "Ren-0.1.0-linux-arm64.deb"), "new package");
    expect(run("verify", directory).stderr).toMatch(/do not match/);
  });
});
