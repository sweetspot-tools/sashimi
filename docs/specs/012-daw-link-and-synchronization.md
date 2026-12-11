# Spec 012 — DAW link and synchronization

Status: approved on 2026-12-11

## Intent

Sashimi should follow a linked digital audio workstation (DAW) during
rehearsal and recording. The musician can navigate from either application,
find the corresponding written passage, and exchange the tempo map, meter
grid, and section labels through an explicit review. The link is optional.
The score and its ordinary editing and playback workflows remain available on
their own.

## Approaches considered

### A complete adapter for each DAW

One adapter handles both live transport and project data for each supported
DAW. This gives each supported pairing a coherent feature set, with coverage
depending on a dedicated integration for every DAW.

### Standard transport with dedicated project adapters

A standard MIDI synchronization connection offers transport and position to
the extent supported by the endpoint. Dedicated adapters add project-aware
transport where useful and exchange tempo, meter, and section labels. Chosen
because a DAW can support a useful basic link while the first release proves
the complete workflow with a dedicated adapter.

## Connection and capabilities

The musician explicitly connects an open composition to a DAW endpoint. For
a project-aware connection, the musician selects or confirms the target DAW
project before any write. Sashimi displays the available directions for
transport, position, tempo, meter, and section labels. Missing capabilities
leave the supported portions of the link available. Spec 007's file export
remains an independent way to transfer a tempo map.

A connected project-aware session records the linked score and DAW project,
timeline alignment, reference group, supported capabilities, and last
confirmed shared state. The transport shows whether the session is
disconnected, connected, synchronized, or diverged. The musician can disconnect
at any time and continue using local playback. A reopened or reconnected
project pair is compared before any project data is applied.

The design uses an adapter-neutral connection boundary. Target selection,
exact integration mechanisms, compatibility research, and adapter prototypes
are kept in private research. The first release is scoped to the Linux-first
workflow.

## Alignment and reference grid

The first complete measure of the reference grid is the score alignment
point. It maps to bar 1 in an empty DAW project by default. The musician can
choose a different DAW bar at connection, for example bar 5 after four bars
of pre-roll. A pickup occupies the time immediately before the alignment
point. If the destination cannot place it before the candidate bar, Sashimi
offers a later valid bar and shows the alignment before confirmation.

For a composition with Shared structure, that common structure provides the
DAW grid. For independent structures, the musician chooses a reference group
from its tracks when connecting. Its performed measure boundaries and meters
define the DAW bar grid. The reference stays fixed for the link as the
musician changes active tracks. Choosing a different reference group is an
explicit realignment that previews the resulting grid before applying it.

The link uses the global performance plan from Spec 001. Tempo is global and
the selected group contributes only the external meter and measure grid. The
other groups keep their authored measures, meter, repeats, and endings. A
combined link can be synchronized only for a valid compiled performance.
Sashimi identifies the first incompatible anchor when participating groups
cannot share a timeline. A grid, ramp, or exceptional measure the destination
cannot represent is shown as a compatibility difference before writing.

Project-data exchange links the Original, consistent with Specs 004 and 007.
Incoming changes target the Original explicitly. While an experiment is
active, the Original remains available as the linked Performance view.
Following the experiment's written view requires an unambiguous mapping from
the linked performance position to the displayed alternative.

## Live transport and position

In a fully capable connection, moving the playback cursor in either
application moves the peer cursor. Play, pause, and stop follow the linked
transport. When recording starts in the DAW, the score follows the playhead.
Recording is controlled in the DAW. Live position follows the playback
cursor, leaving the insertion cursor under the editor's ordinary controls.

While transport runs, one endpoint supplies the clock. The DAW supplies it
for the project-aware link. The basic link establishes a clock source from
the capabilities of the connected endpoints. Transport commands can still
come from either application where supported.

Sashimi maps DAW position through the confirmed timeline alignment to a
global performance position, then resolves the matching section instance,
measure, beat, and repeat pass for each structure group. The Performance view
from Spec 006 follows the linear timeline. The Written view shows the local
measure and identifies the pass. A seek from written notation uses Spec 007's
existing occurrence selection, including an explicit pass when chosen.

For example, after six quarter-note beats from a common start, the reference
group in 4/4 is at measure two, beat three. A group in 3/4 is at measure
three, beat one. The two positions represent one instant. Updates caused by
a peer are recognized as such to avoid sending seeks back and forth. Where
alignment is uncertain, Sashimi indicates the position is unmapped.

## Section regions

A song-section occurrence becomes one region spanning its complete performed
duration. Internal repeats and alternate endings extend that region. Four
written measures in the reference group performed four times yield one
sixteen-bar region, with all four passes individually addressable for cursor
following. An independently placed section occurrence receives its own
region, even if it uses an existing linked section definition.

Only section labels are exchanged as linked project metadata. Notes,
comments, free markers, and other annotations stay in the application where
they were authored. The adapter tracks which external regions correspond to
which Sashimi occurrences using stable identities where available. Ambiguous
matches require confirmation.

Renaming a linked region or section produces a label change for review in
the other application. When renaming a shared section definition would affect
other linked occurrences, the preview identifies all affected regions.
Moving or resizing a DAW region is a divergence. Sashimi may propose
restoring its derived bounds in the DAW. Structural edits are made explicitly
in the score and can then generate a new set of proposed region bounds.

## Project-data review

The first alignment compares the projects and lets the musician choose the
initial source for the shared map. Later, changes originating from either
application appear as proposals. Sashimi displays the destination, affected
positions or sections, and resulting values before applying tempo, meter, or
section label changes. It compares with the last confirmed state to show when
the same timing fact or label changed on both sides. The musician chooses how
to resolve conflicting changes. Changes outside the confirmed review remain
pending.

A DAW tempo change applies to the shared performance plan. A DAW meter change
applies to the reference group and is checked against the other groups at the
shared anchors before it becomes applicable. Mapping a DAW event back into
written material also uses its performance occurrence. When a change cannot
be represented safely in the linked score, Sashimi identifies the point and
keeps it in review for explicit resolution.

The linked interval spans the aligned performance, including any pickup.
The review shows the intended writes in that interval and any resulting
timing changes to existing DAW clips, automation, and markers, including
consequences beyond the linked interval. A project adapter offers a write
only when it can determine and present those consequences or preserve the
affected objects' positions and durations. Replacing an unlinked DAW region
requires an explicit association in the review.

The link may continue following transport while project data diverges.
Matching musical coordinates can still identify a written location after a
tempo change. With only elapsed time available, Sashimi suspends position
following at the first uncertain point until alignment is confirmed again.
Each apply checks that the destination still matches the reviewed state.
The first release applies map and region updates with transport stopped so
the musician can preview the resulting alignment before resuming playback.

## Audio monitoring

During linked transport, Sashimi follows the score silently by default. The
musician can explicitly enable Sashimi audio as a reference while following
the DAW, including during recording.

## Acceptance scenarios

1. A musician connects to an empty DAW project and confirms the first
   complete Sashimi measure at bar 1. In a project with four pre-roll bars,
   they align that measure to bar 5 and see a pickup placed before it.
2. A section made of four measures repeated four times appears as one
   sixteen-bar region. A seek to its tenth bar highlights the second written
   measure on pass three. Seeking to that written measure and pass moves
   the DAW cursor back to the same point.
3. Chord instruments in 4/4 and drums in 3/4 share a performance timeline.
   The musician chooses the chord instruments as the DAW reference. The
   DAW cursor maps to the correct written position on each group. An imported
   meter change that breaks a shared anchor is displayed as a divergence.
4. The musician renames a linked region and sees the proposed section rename.
   Dragging the region boundary shows a divergence and offers to restore the
   derived bounds. Notes and free markers are absent from the exchange.
5. A tempo change made in one application appears for confirmation in the
   other. If both applications alter that change independently, Sashimi
   shows the original value and both candidates for resolution.
6. A basic endpoint supports live follow and has no project data capability.
   The musician can follow supported transport and position and continue
   editing normally after disconnecting.
7. An active experiment repeats a section differently. The linked Performance
   view follows the Original and an ambiguous position in the alternative
   is shown as unmapped. Incoming project changes target the Original.
8. A proposed meter change affects existing DAW material. Its placement
   effects appear in review before any write. If a separate tempo edit leaves
   only an uncertain clock-time mapping, score following suspends there.
9. A musician starts recording in the DAW. Sashimi follows the playhead
   silently. The musician can explicitly enable Sashimi's reference audio
   while the transport continues to follow the DAW.

## Validation before implementation commitments

- Prove one dedicated adapter can read and write tempo, meter, and linked
  section labels, and can follow positions in both directions.
- Measure seek and follow accuracy. Test paused seeks, disconnects, and
  transport updates reflected by the peer.
- Compare the resulting grids and region spans for pickups, linear tempo
  ramps, repeats with endings, and polymetric groups. Check how a tempo or
  meter write affects existing DAW media and regions.
- Verify available MIDI transport and position directions for the basic link.
