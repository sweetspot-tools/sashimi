# Product vision

Score aims to become a professional Linux-first environment for musical
notation and tablature. It should combine precise engraving, direct editing,
reliable MIDI playback, broad file compatibility, and composition assistance
without constraining the musician.

## Initial direction

- Begin with a polished vertical score view.
- Model notation and tablature as first-class representations of the same music.
- Open supported files directly and save to a chosen compatible format.
- Preview semantic and representational losses before saving to a less capable
  format.
- Support independently structured parts while retaining a coherent shared
  playback timeline.
- Prioritize dependable MIDI playback; instrument and amplifier simulation is
  not an initial requirement.
- Remain a music-writing application rather than becoming a digital audio
  workstation: multitrack audio production, effect chains, mixing, and audio
  mastering are outside the product's purpose.
- Consider purpose-built audio capture for transcription as a future input
  method. Recorded material should be converted into editable notation and
  tablature rather than becoming an audio-production track. Source audio is
  temporary working material and is discarded once the transcription is
  confirmed.
- Treat partial measures, pickups, and their complementary endings as musical
  structure rather than hidden rests.
- Offer scale and harmony guidance as advice only; never prevent the entry of
  an out-of-scale note.
- Make future AI assistance provider-independent, optional, previewable, and
  explicit about any data sent to cloud services.
- Launch AI capabilities through connectors for established external
  assistants, while keeping the architecture open to other cloud and local
  providers.
- Keep the complete notation, tablature, editing, file-handling, and playback
  experience usable offline without paid services, online libraries, accounts,
  or proprietary content subscriptions.

This document records direction, not an approved implementation design.
