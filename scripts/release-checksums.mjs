import { createHash } from "node:crypto";
import { createReadStream, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const directory = resolve(process.argv[3] || "release");
const manifest = join(directory, "SHA256SUMS");
const artifact = /\.(?:AppImage|deb|dmg|exe|zip)$/i;

async function digest(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function main() {
  if (!existsSync(directory)) throw new Error(`Release directory does not exist: ${directory}`);
  const files = readdirSync(directory).filter((name) => artifact.test(name)).sort();
  if (!files.length) throw new Error("No release packages found");
  if (process.argv[2] === "create") {
    const lines = [];
    for (const name of files) lines.push(`${await digest(join(directory, name))}  ${name}`);
    writeFileSync(manifest, `${lines.join("\n")}\n`, { flag: "w" });
    console.log(`Wrote ${manifest} for ${files.length} package(s)`);
    return;
  }
  if (process.argv[2] !== "verify") throw new Error("Usage: node scripts/release-checksums.mjs create|verify [release-directory]");
  if (!existsSync(manifest)) throw new Error("Missing SHA256SUMS");
  const lines = readFileSync(manifest, "utf8").trimEnd().split("\n");
  const entries = new Map();
  for (const line of lines) {
    const match = /^([a-f0-9]{64})  ([^/\\\r\n]+)$/i.exec(line);
    if (!match || !artifact.test(match[2]) || entries.has(match[2])) throw new Error("Invalid SHA256SUMS entry");
    entries.set(match[2], match[1].toLowerCase());
  }
  if (entries.size !== files.length || files.some((name) => !entries.has(name))) throw new Error("Release packages and SHA256SUMS do not match");
  for (const name of files) if (await digest(join(directory, name)) !== entries.get(name)) throw new Error(`Checksum mismatch: ${name}`);
  console.log(`Verified ${files.length} package(s)`);
}

main().catch((error) => { console.error(error instanceof Error ? error.message : "Checksum verification failed"); process.exitCode = 1; });
