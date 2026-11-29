import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

if (process.platform === "darwin") {
  const root = process.cwd();
  const outputDirectory = join(root, "build");
  mkdirSync(outputDirectory, { recursive: true });
  const helper = join(outputDirectory, "ren-input-helper");
  execFileSync("/usr/bin/swiftc", ["-O", join(root, "scripts/ren-input.swift"), "-o", helper], { stdio: "inherit" });
  // Unsigned staging still needs a valid executable signature. Production
  // electron-builder re-signs this listed binary with the Developer ID identity.
  execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", helper], { stdio: "inherit" });
}
