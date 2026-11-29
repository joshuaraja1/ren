# Release and staging

## Pull-request gate

Every pull request runs type checking, unit/renderer tests, production builds,
a full-dependency high-severity audit, and CodeQL analysis. The compiled web surface is uploaded
for 14 days as `ren-web-preview` for design review.

## Staging

Every merge to `main` packages unsigned macOS, Windows, and Linux artifacts on
native GitHub runners. Artifacts are retained for 14 days and are for internal
testing only. They are not a public release and operating systems may warn about
their missing signature.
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

The manual **Desktop release candidate** workflow runs only from `main` and
builds macOS, Windows, and Linux packages on native runners. It uploads review artifacts named by source commit for 30 days and
does not publish a GitHub Release or update feed. It fails if a required
signature or macOS Gatekeeper check fails. Each runner writes and verifies a
`SHA256SUMS` manifest; GitHub attests the package files with build provenance.
Run this workflow only from the exact source commit proposed for release, then
verify downloaded packages against the manifest and attestation before
installing them on clean test accounts.

Required repository secrets for this candidate workflow:

- macOS: `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`,
  `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID`.
- Windows: `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD`.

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
Test a rollback on a clean account and an account upgraded from the previous
version, including settings and saved-key compatibility. A manual rollback
would reinstall the previous verified package; this has not yet been tested.
Do not advertise automatic updates until an update feed is signed and a
failed-update recovery path has passed an end-to-end test.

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

