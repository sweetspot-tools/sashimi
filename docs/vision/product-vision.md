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
- Treat partial measures, pickups, and their complementary endings as musical
  structure rather than hidden rests.
- Offer scale and harmony guidance as advice only; never prevent the entry of
  an out-of-scale note.
- Make future AI assistance provider-independent, optional, previewable, and
  explicit about any data sent to cloud services.

This document records direction, not an approved implementation design.
