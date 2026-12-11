# Product vision

Sashimi aims to become a professional Linux-first environment for musical
notation and tablature. It should combine precise engraving, direct editing,
reliable MIDI playback, broad file compatibility, and composition assistance
without constraining the musician.

Sashimi is tablature-first in its primary editing workflow while treating
standard notation as a first-class, synchronized, professional representation.
It is not a general scorewriter with tablature added as a secondary display.

Sashimi should present a familiar musical surface while progressively revealing
workflows that break existing limitations. It should innovate through what a
musician can accomplish, not through arbitrary terminology or placement.
Linux is the primary platform and must receive native-quality rendering,
performance, MIDI, desktop integration, scaling, and installation.

## Initial direction

- Begin with a polished vertical score view.
- Model notation and tablature as first-class representations of the same music.
- Open supported files directly and save to a chosen compatible format.
- Preview semantic and representational losses before saving to a less capable
  format.
- Support independently structured parts while retaining a coherent shared
  playback timeline.
- Let tracks share an arrangement structure by default, then allow selected
  tracks to detach into independent structure groups connected by explicit
  synchronization points.
- Prioritize dependable MIDI playback; instrument and amplifier simulation is
  not an initial requirement.
- Remain a music-writing application rather than becoming a digital audio
  workstation: multitrack audio production, effect chains, mixing, and audio
  mastering are outside the product's purpose.
- Link and synchronize with major digital audio workstations without becoming
  one. While the external timeline plays or records, the score follows it.
  Position changes work in both directions and the applications exchange the
  timing information needed to keep their projects aligned. Exact product
  priorities belong in private comparative research.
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
- Support collaborative composition and review through musical revision
  history, authorship, and comments that remain meaningful offline and do not
  require a proprietary hosting service.
- Keep the complete notation, tablature, editing, file-handling, and playback
  experience usable offline without paid services, online libraries, accounts,
  or proprietary content subscriptions.

This document records direction, not an approved implementation design.
