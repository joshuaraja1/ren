import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { createReadStream, lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const packagePattern = /\.(?:AppImage|deb|dmg|exe|zip)$/i;
const hex64 = /^[a-f0-9]{64}$/;
const commitPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const packagePlatforms = { darwin: "mac", win32: "win", linux: "linux" };

function validPackageName(name, version, platform, arch) {
  const stem = `Ren-${version}-${packagePlatforms[platform]}-${arch}`;
  if (platform === "darwin") return name === `${stem}.dmg` || name === `${stem}.zip`;
  if (platform === "win32") return name === `${stem}-setup.exe` || name === `${stem}-portable.exe`;
  return name === `${stem}.AppImage` || name === `${stem}.deb`;
}

function checkPackageNames(names, version, platform, arch) {
  if (names.some((name) => !validPackageName(name, version, platform, arch))) {
    throw new Error(`Release packages do not match ${platform}/${arch} ${version}`);
  }
}

function packageNames(directory) {
  const names = readdirSync(directory).filter((name) => packagePattern.test(name)).sort();
  if (!names.length) throw new Error(`No packages in ${directory}`);
  for (const name of names) {
    if (basename(name) !== name || !lstatSync(join(directory, name)).isFile()) throw new Error(`Unsafe package: ${name}`);
  }
  return names;
}

async function sha256(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function trustedPublicKey(path, expectedDigest) {
  if (!hex64.test(expectedDigest || "")) throw new Error("A trusted public key SHA-256 fingerprint is required");
  const pem = readFileSync(path);
  if (createHash("sha256").update(pem).digest("hex") !== expectedDigest) throw new Error("Public key fingerprint mismatch");
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Release key must be Ed25519");
  return key;
}

async function check(directory, publicKey, fingerprint) {
  const bytes = readFileSync(join(directory, "release-index.json"));
  const signature = readFileSync(join(directory, "release-index.sig"), "utf8").trim();
  if (!/^[a-f0-9]{128}$/.test(signature) || !verify(null, bytes, trustedPublicKey(publicKey, fingerprint), Buffer.from(signature, "hex"))) {
    throw new Error("Release index signature is invalid");
  }
  const index = JSON.parse(bytes.toString("utf8"));
  if (index.schema !== 1 || !versionPattern.test(index.version) || !["darwin", "win32", "linux"].includes(index.platform)
      || !["arm64", "x64"].includes(index.arch) || !commitPattern.test(index.sourceCommit)
      || !Array.isArray(index.packages) || !index.packages.length) throw new Error("Invalid release index fields");
  const actual = packageNames(directory);
  checkPackageNames(actual, index.version, index.platform, index.arch);
  if (index.packages.length !== actual.length) throw new Error("Release package set does not match signed index");
  for (let i = 0; i < actual.length; i++) {
    const entry = index.packages[i];
    if (entry?.name !== actual[i] || !hex64.test(entry.sha256)) throw new Error("Invalid signed package entry");
    if (await sha256(join(directory, actual[i])) !== entry.sha256) throw new Error(`Package digest mismatch: ${actual[i]}`);
  }
  return index;
}

function compareVersions(a, b) {
  const left = a.split(".").map(BigInt), right = b.split(".").map(BigInt);
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
  return 0;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "sign") {
    const [directoryArg, version, platform, arch, sourceCommit, privateKeyPath] = args;
    if (!directoryArg || !versionPattern.test(version || "") || !["darwin", "win32", "linux"].includes(platform)
        || !["arm64", "x64"].includes(arch) || !commitPattern.test(sourceCommit || "") || !privateKeyPath) {
      throw new Error("Usage: sign <directory> <version> <darwin|win32|linux> <arm64|x64> <40-or-64-char-commit> <private-key-path>");
    }
    const directory = resolve(directoryArg);
    const key = createPrivateKey(readFileSync(privateKeyPath));
    if (key.asymmetricKeyType !== "ed25519") throw new Error("Release key must be Ed25519");
    const packages = [];
    const names = packageNames(directory);
    checkPackageNames(names, version, platform, arch);
    for (const name of names) packages.push({ name, sha256: await sha256(join(directory, name)) });
    const bytes = Buffer.from(`${JSON.stringify({ schema: 1, version, platform, arch, sourceCommit, packages }, null, 2)}\n`);
    writeFileSync(join(directory, "release-index.json"), bytes);
    writeFileSync(join(directory, "release-index.sig"), `${sign(null, bytes, key).toString("hex")}\n`);
    console.log(`Signed ${packages.length} package(s) for ${platform}/${arch} ${version}`);
    return;
  }
  if (command === "verify") {
    const [directory, publicKey, fingerprint] = args;
    if (!directory || !publicKey) throw new Error("Usage: verify <directory> <public-key-path> <trusted-public-key-sha256>");
    const index = await check(resolve(directory), publicKey, fingerprint);
    console.log(`Verified ${index.platform}/${index.arch} ${index.version} (${index.packages.length} package(s))`);
    return;
  }
  if (command === "rollback" || command === "update") {
    const [currentDirectory, targetDirectory, publicKey, fingerprint] = args;
    if (!currentDirectory || !targetDirectory || !publicKey) throw new Error(`Usage: ${command} <current-directory> <target-directory> <public-key-path> <trusted-public-key-sha256>`);
    const current = await check(resolve(currentDirectory), publicKey, fingerprint);
    const target = await check(resolve(targetDirectory), publicKey, fingerprint);
    const order = compareVersions(target.version, current.version);
    if (current.platform !== target.platform || current.arch !== target.arch || (command === "rollback" ? order >= 0 : order <= 0)) {
      throw new Error(`${command} requires a verified ${command === "rollback" ? "older" : "newer"} release for the same platform and architecture`);
    }
    console.log(JSON.stringify({ from: current.version, to: target.version, verifiedPackages: target.packages.map((entry) => join(resolve(targetDirectory), entry.name)) }, null, 2));
    return;
  }
  throw new Error("Usage: node scripts/release-index.mjs sign|verify|update|rollback ...");
}

main().catch((error) => { console.error(error instanceof Error ? error.message : "Release index failed"); process.exitCode = 1; });
