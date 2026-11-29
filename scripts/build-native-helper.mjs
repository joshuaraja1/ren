import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

if (process.platform === "darwin") {
  const root = process.cwd();
  const outputDirectory = join(root, "build");
  mkdirSync(outputDirectory, { recursive: true });
  execFileSync("/usr/bin/swiftc", ["-O", join(root, "scripts/ren-input.swift"), "-o", join(outputDirectory, "ren-input-helper")], { stdio: "inherit" });
}
