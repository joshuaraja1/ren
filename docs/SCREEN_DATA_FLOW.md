# Screen data flow audit

This describes the current desktop implementation, not a public-release sign-off.

| Action | Data that can leave the device | Destination |
| --- | --- | --- |
| Ask about the screen or request guided steps | Current display images (including a selected crop or short motion samples), question, and bounded conversation history | Configured OpenAI-compatible vision endpoint |
| Ask Ren to operate an app or run a screen-inspection job | Captured display images and task text | Configured OpenAI-compatible vision endpoint |
| Generate a 3D scene from a screen subject | Lesson description and, when available, a crop of the referenced object | Configured OpenAI-compatible vision endpoint |
| Generate an illustration with an OpenAI key | Screen-derived lesson text and, when available, a crop of the referenced object | OpenAI image endpoint; generated image is sent to the configured vision endpoint for part registration |
| Generate an illustration with the Ren hosted image service | A validated, screen-derived lesson manifest; no screen image | Configured Ren image service |
| Speak after wake or microphone activation | Microphone audio for transcription; reply text for speech synthesis | Deepgram |

The local wake detector processes ambient microphone audio on device. Screen
capture occurs for a submitted question or user-triggered task, not as a
continuous background video stream. Captures are held in memory for the active
request and short follow-up paths; they are not saved as a recording by Ren.

Before a macOS screen capture, Ren checks visible window owners on the selected
display. On Windows, a bundled helper enumerates visible top-level windows across
all displays and resolves their process names. Both paths block common password
managers and apps selected in Screen Privacy settings. Ren rechecks before
sending captured context and before later image generation from a saved lesson.
A failed or unavailable window inventory blocks capture. The Windows path still
needs CI execution and physical privacy QA. Linux screen capture currently fails
closed because Ren has no reliable native window inventory there.

This check protects whole app windows. It cannot identify a password, private
browser tab, or sensitive field inside an otherwise allowed app. Browser
extensions and private content inside allowed apps need separate detection or
user controls before a public privacy claim. Packaged macOS builds use a compiled
and signed window helper; its packaged signature and behavior still need CI and
physical QA before release.
