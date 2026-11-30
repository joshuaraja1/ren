# Release and staging

## Pull-request gate

Every pull request runs type checking, unit/renderer tests, production builds,
a full-dependency high-severity audit, and CodeQL analysis. The compiled web surface is uploaded
for 14 days as `ren-web-preview` for design review.

## Staging

Every merge to `main` packages unsigned macOS arm64 and x64, Windows x64, and Linux x64 artifacts on
native GitHub runners. Artifacts are retained for 14 days and are for internal
testing only. They are not a public release and operating systems may warn about
their missing signature. macOS staging also checks that the bundled native
input helper exists, is executable, and has a valid code signature.
On macOS, unsigned rebuilds do not have a stable identity for Screen Recording
and Keychain permission testing. Use a locally signed `npm run pack` build with
a Developer ID certificate for those checks. Verify that `codesign -dv
release/mac-arm64/Ren.app` reports `Identifier=ai.ren.teacher` and the expected
Developer ID authority before testing permission onboarding. See
[Apple's code signing identity guidance](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements)
and [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage).
The signed app and renderer helper must carry
`com.apple.security.device.audio-input`; check both with
`codesign -d --entitlements - <app-or-helper>` when microphone prompts do not
appear. The `NSMicrophoneUsageDescription` string alone is insufficient under
the macOS Hardened Runtime.
If macOS shows Accessibility or Microphone enabled while Ren still reports it
missing after switching from an unsigned build, remove the old Ren entry in
System Settings → Privacy & Security, launch the signed build, and grant its
fresh request. Ren checks Accessibility again and starts the circle listener
when macOS grants it. If Microphone was previously denied, quit and relaunch
Ren after enabling it in System Settings so macOS applies the new grant.

Local smoke package (signs automatically when a Developer ID certificate is
available):

```bash
npm run pack
```

Local unsigned distributable for the current operating system:

```bash
npm run dist:staging
```

## Nonpublishing release candidate

The manual **Desktop release candidate** workflow runs only from `main`. Choose
`all` to build macOS arm64 and x64, Windows x64, and Linux x64 on native runners.
Choose `macos` to validate Apple signing and notarization before a Windows
signing certificate is available; that choice is a macOS QA candidate, **not**
a full cross-platform release candidate. The workflow uploads review artifacts
named by source commit and macOS architecture for 30 days and
does not publish a GitHub Release or update feed. It fails if a required
signature, bundled macOS input-helper signature, or macOS Gatekeeper check fails. Each runner writes and verifies a
`SHA256SUMS` manifest; GitHub attests the package files with build provenance.
Run this workflow only from the exact source commit proposed for release, then
verify downloaded packages against the manifest and attestation before
installing them on clean test accounts.

Required repository secrets for this candidate workflow:

- macOS: `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`,
  `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID`.
- Windows: `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD`.

### Providing Apple credentials privately

Do not send a certificate, private key, password, or app-specific password in a
chat, issue, PR, or commit. The Apple Account password and two-factor code are
never used by this workflow. An Apple Developer login alone is not a code-signing
identity: the workflow needs a **Developer ID Application** certificate **with
its private key** exported as a password-protected `.p12` file. The certificate
must be for the same team used for notarization. If Keychain Access cannot
export a `.p12`, check whether the private key is present in **My Certificates**
on the Mac that originally created the certificate. See [Apple's Developer ID
guide](https://developer.apple.com/help/account/certificates/create-developer-id-certificates)
and [Keychain export instructions](https://support.apple.com/guide/keychain-access/import-and-export-keychain-items-kyca35961/mac).

The repository owner can add the following encrypted **repository Actions
secrets** at [Ren → Settings → Secrets and variables → Actions](https://github.com/joshuaraja1/ren/settings/secrets/actions)
using **New repository secret** ([GitHub instructions](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets)):

| Secret | Value |
| --- | --- |
| `MAC_CSC_LINK` | Standard base64 encoding of the exported `.p12` file, on one line, without quotes. |
| `MAC_CSC_KEY_PASSWORD` | Password chosen when exporting that `.p12`. |
| `APPLE_ID` | Apple Account email used for notarization. |
| `APPLE_APP_SPECIFIC_PASSWORD` | A newly generated app-specific password for notarization, **not** the Apple Account password. |
| `APPLE_TEAM_ID` | The 10-character Team ID under Apple Developer **Membership details**. |

Export the `.p12` to a private folder outside the repository (folder mode
`0700`, file mode `0600`), and remove the extra exported copy after the secret
is configured; keep the original signing identity and an approved secure backup.
To set the certificate secret without printing the private key or its encoded
form to the terminal, an owner with authenticated GitHub CLI access can run on
the Mac holding the exported file (replace the path only):

```bash
base64 -i /absolute/path/to/DeveloperIDApplication.p12 | gh secret set MAC_CSC_LINK -R joshuaraja1/ren
```

Enter the other four values directly in the GitHub secret form. Generate the
app-specific password under Apple Account → Sign-In and Security → App-Specific
Passwords ([Apple instructions](https://support.apple.com/en-us/102654)); find
the Team ID under Apple Developer Membership details
([Apple instructions](https://developer.apple.com/help/glossary/team-id)). Once GitHub shows all
five secret **names**, tell the maintainer they are configured; no value needs
to be shared. The maintainer can then run **Actions → Desktop release candidate
→ Run workflow → `main` → `macos`** and review signature, notarization,
Gatekeeper, and artifact checks. This workflow never publishes the app.

The Windows certificate is a separate later requirement for a Windows public
release. Its absence does not block the `macos` QA candidate, but `all` will
fail until both Windows secrets are configured.

The certificate links must point to signing certificates suitable for public
distribution. Do not place credentials in source files or workflow logs. A
candidate that cannot access those secrets must fail rather than silently
upload an unsigned package. The workflow does not replace clean-account
permission, voice, multi-monitor, accessibility, or installer QA.

For a downloaded candidate, verify the checksum manifest with
`node scripts/release-checksums.mjs verify <directory>` and verify the GitHub
attestation with `gh attestation verify <package> --repo joshuaraja1/ren`.
The checksum manifest itself is not signed; the package attestation binds each
package to its build workflow and source commit.

These candidate artifacts expire and are **not** a rollback archive. Before a
public release, retain both the new and previous signed installers, their
checksums, and their attestations in a durable versioned release location.

### Offline signed release index and rollback check

`scripts/release-index.mjs` supports an offline signing and verification dry
run. Its Ed25519 signature covers the release version, platform, architecture,
source commit, complete package set, and SHA-256 of each package. Use a separate
release metadata key; keep its **private** key outside this repository and CI
logs. Distribute and pin the **public** key's SHA-256 fingerprint through a
trusted channel before relying on any downloaded index. The verifier requires
that trusted fingerprint and rejects package changes, extra or missing files,
wrong signatures, and a rollback target that is not older or is for another
platform or architecture. Package filenames must also match the signed
version, platform, architecture, and installer format.

```bash
node scripts/release-index.mjs sign <version-directory> <version> <darwin|win32|linux> <arm64|x64> <source-commit> <private-key-path>
node scripts/release-index.mjs verify <version-directory> <public-key-path> <trusted-public-key-sha256>
node scripts/release-index.mjs update <current-version-directory> <next-version-directory> <public-key-path> <trusted-public-key-sha256>
node scripts/release-index.mjs rollback <current-version-directory> <previous-version-directory> <public-key-path> <trusted-public-key-sha256>
```

The update and rollback commands print verified paths for manual review. They do **not**
install, downgrade, modify user data, fetch updates, or trust a key merely
because the downloaded archive supplies it. The test suite uses temporary keys
and fake packages to exercise the mechanism without publishing or using
production credentials. A real rollback still needs both signed installer
versions in durable storage, an independently trusted metadata key, and clean
and upgraded account tests of installer behavior, settings, and saved keys.
There is no production update feed or automatic updater yet. Do not advertise
automatic updates until signed feed delivery and failed-update recovery pass an
end-to-end test.

## Production release gate

A public release must not be promoted from staging until all of these are true:

- Apple Developer ID signing and notarization pass on macOS.
- Authenticode signing passes on Windows.
- Linux artifacts have checksums and provenance attestations.
- Screen, microphone, speech, auto-start, multi-monitor, and reduced-motion
  flows pass on clean operating-system accounts.
- The on-device wake provider is verified for each advertised platform. A
  remote ambient-audio fallback is not acceptable.
- Update manifests are signed and rollback is tested.
- The security support matrix in `SECURITY.md` is updated.

There is currently no production update feed or tested rollback path. The
candidate workflow deliberately stops before public publication until that
gate and the physical QA above are completed.

