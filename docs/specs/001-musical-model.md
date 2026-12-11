# Spec 001 — Fundamental musical model

Status: approved on 2026-11-13

## Intent

Sashimi needs a musical model that is tablature-first, produces professional
standard notation, supports independently structured groups of tracks, and
still compiles into one deterministic performance timeline. The model must
preserve imperfect imported or in-progress material without silently changing
the musician's work.

This specification defines musical meaning and validation. It does not choose
programming languages, storage schemas, UI widgets, rendering libraries, MIDI
libraries, or file-format implementations.

## Goals

- Treat tablature and standard notation as editable views of the same musical
  meaning.
- Let tracks share a structure by default and detach into independently
  structured groups when required.
- Synchronize independent groups explicitly and diagnose disagreement.
- Represent meter, partial measures, pickups, repeats, alternate endings, and
  reusable linked sections without destructive normalization.
- Compile written structures into a deterministic linear performance plan.
- Preserve invalid intermediate states for editing, autosave, recovery, and
  faithful import.
- Keep edits transactional, undoable, and addressable through stable musical
  identities so later collaboration and revision comparison remain possible.

## Non-goals

- Polytempo, where simultaneous groups follow different tempo maps.
- Audio-track production or DAW-style event editing.
- A final score-file serialization format.
- Engraving, page layout, or concrete user-interface design.
- Detailed import/export mappings for third-party formats.
- Real-time collaboration protocols.

## Anti-goals

- A single global bar grid that fakes independent structures using hidden or
  empty measures.
- An absolute-time event model from which notation is only a secondary
  projection.
- Silent insertion, deletion, movement, quantization, stretching, or truncation
  of authored musical material.
- Treating tablature as a decorative derivative of a notation-first score.

## Approaches considered

### Global measure grid

All tracks share measures, meter, repeats, and flow. This is simple to render
and compatible with many legacy formats, but it cannot express the independent
part structures that distinguish Sashimi. Rejected.

### Structure groups with a shared performance plan

Tracks belong to structure groups. Each group owns its measures, meter,
and repeat graph within each section. The score owns the global arrangement and
song-section definitions. Explicit synchronization anchors connect group
segments. A compiler expands the arrangement and every group segment to produce
one shared performance plan. Chosen.

### Absolute-time event timeline

Notes are canonical events on one timeline and written notation is derived.
This is flexible for production and audio synchronization but makes notation,
repeats, partial measures, and faithful format conversion unnecessarily hard.
Rejected as the primary model.

## Core terminology

### Score

The document-level musical work. It owns tracks, structure groups, the global
tempo map, shared metadata, and the compiled performance plan.

### Track

An instrument or musical part. A track owns instrument configuration and its
musical content, and belongs to exactly one structure group at a time.

### Structure group

A collection of tracks that share written structure: measure boundaries,
meter, repeats, alternate endings, and local structural positions within each
global song section. New tracks join an existing group by default. Detaching
selected tracks creates a new group with an independent copy of the relevant
per-section structural segments.

### Arrangement and song section

The arrangement is the score-level ordered sequence of song-section instances,
such as Intro, Verse, Chorus, or Solo. A song section is global: it represents
one formal part of the composition and contains the corresponding structural
segment for every structure group and the corresponding content for its tracks.
Every group has a segment in every section; a group or track that does not play
there is represented by correctly timed silence or empty content, not by
omission from the arrangement.

Moving, swapping, duplicating, or deleting a song-section instance changes the
global arrangement and therefore applies to all structure groups. A local
phrase belonging to only one track is not a song section.

### Staff and voice

A track may expose one or more staves, each containing one or more voices.
Voices carry rhythmically ordered beats and notes. Staff presentation is not
canonical page layout; it is part of the semantic notation structure.

### Musical time

All notated durations and local positions use exact rational values relative to
a whole note. The model must not depend on a fixed MIDI tick resolution.

The first model must preserve authored rhythmic constructs rather than reducing
them to duration alone. It includes simultaneous notes/chords, tuplets with
their written and performed ratios, grace notes that distinguish notated
placement from performed time, and ties across measure boundaries. Detailed
engraving and expressive playback remain separate concerns.

### Performance plan

The deterministic, finite, linear expansion of structure groups, linked section
instances, repeats, and alternate endings. Playback, MIDI, DAW synchronization,
and position following consume this plan rather than interpreting written flow
independently.

After applying the global tempo map, every performance occurrence has a derived
elapsed clock-time range and the plan has a derived total duration. Clock time
is an output of compilation, never an independently authored source of musical
truth.

## Global tempo and local meter

- Tempo and tempo changes belong to the score's shared performance plan.
- Structure groups own meter and written measure boundaries.
- The shared performance plan has a global rational musical-time axis divided
  into segments by synchronization-anchor occurrences. It is independent of
  every group's measure numbering and meter.
- A tempo event is addressed by a global segment, a rational musical offset
  from that segment's starting anchor occurrence, and its tempo value or
  transition semantics.
- Any group may display or initiate an edit to a tempo event. The edit is
  translated from that group's local position to the global segment coordinate;
  no structure group owns the resulting event.
- A tempo event must fall within the musical duration shared by all synchronized
  groups for that segment. If later structural editing makes the position
  unreachable or ambiguous, the event is preserved and diagnosed rather than
  silently moved.
- A tempo indication may be displayed on any relevant part, but its musical
  effect is global.
- Simultaneous groups cannot define conflicting tempo values.
- Polytempo is deferred, but identifiers and APIs should not assume that a
  single tempo map is the only model that could ever exist.

## Measures and duration validity

Each measure records:

- its nominal duration derived from its time signature;
- the effective content duration of every voice;
- whether it is ordinary, a pickup, a complementary ending, an intentional
  partial measure, or a free/cadenza measure;
- validation diagnostics without destructively repairing content.

An ordinary measure is valid when its voices satisfy its declared duration
according to the voice/rest rules. During editing, imported material, autosave,
and native save, invalid measures remain representable.

### Playback of invalid ordinary measures

- An underfilled measure retains its nominal duration. Playback supplies
  silence until the next measure; this does not insert authored rests.
- An overfilled measure remains visually complete and all excess notes remain
  editable. Events beginning at or beyond the nominal end are diagnosed and
  skipped during playback.
- A note beginning before the boundary but extending beyond it without a valid
  tie is diagnosed and played only until the boundary.
- Invalid content never shifts following measure boundaries.

### Intentional partial measures

An intentional partial measure declares its performed duration explicitly and
is valid when its voices fit that duration. It does not receive automatic
silence up to the nominal meter duration.

A pickup may be paired with a complementary ending. In the conventional case,
their declared durations sum to one nominal measure. Missing or non-complementary
pairing produces a warning by default rather than preventing native save. A
strict validation profile may elevate the warning.

## Pitch and tablature position

For fretted instruments, a note stores both musical pitch and performance
position:

- written pitch and sounding/concert pitch;
- string and fret;
- the instrument context required to interpret them, including tuning, capo,
  transposition, range, and fret count.

Both representations are first-class and must agree when the note is valid.
Instrument transposition maps written pitch to concert pitch. Tuning and capo
map string/fret position directly to concert pitch; a capo therefore changes
the sounding open-string pitch without changing its displayed fret number.
The initiating edit determines intent:

- Editing string or fret recalculates pitch.
- Editing pitch requests a playable fingering. Sashimi may propose alternatives,
  but does not silently choose an impossible position.
- Changing tuning or capo requires an explicit choice between preserving
  concert pitches and preserving string/fret positions, with a preview of
  affected notes.
- A temporarily unplayable or inconsistent note remains representable and is
  diagnosed.

## Global sections and linked instances

A song-section definition has layered content:

- one structural segment per structure group, including measures,
  meter, internal repeats, endings, and internal synchronization anchors;
- per-track content within the appropriate group segment, including notes,
  rests, techniques, chord information, and text;
- section-local names, rehearsal marks, and other markers.

Every section has implicit shared entry and exit anchors. Groups may use
different meters, measure counts, and repeat paths inside the section, but their
expanded rational duration must agree at the section exit.

A linked song-section instance is a node in the global arrangement that refers
to the same section definition. Editing any linked occurrence changes the
shared definition and therefore every occurrence. Each occurrence has a stable
instance path for editing, playback, timestamp calculation, and reverse mapping
while entities in the shared definition retain their shared identities.

Each song-section definition has an explicit editing state: `editable` or
`frozen`. Freezing protects material considered complete from accidental
changes. Because the state belongs to the shared definition, every linked
occurrence presents the same frozen state. While frozen, notes, rests,
techniques, markers, group segments, measures, meter, repeats, endings, and
other section-internal content or structure cannot be changed. Rejected edits
leave the score untouched and report that the section must first be unlocked.

Freezing is an editing safeguard, not an authorization or security boundary.
Freeze and unfreeze changes are saved in the project, attributed in revision
history, atomic, and undoable. They do not prevent score-level arrangement
operations that leave the shared definition unchanged: a frozen occurrence may
still be moved, swapped, linked-duplicated, or removed from the arrangement.

Arrangement operations are explicit and transactional:

- Move changes one instance's position in the global arrangement.
- Swap exchanges two global instances.
- Linked duplicate adds another occurrence of the same definition.
- Duplicate as variation deep-copies the section definition, every group
  segment, and all track content into a new independently named definition and
  adds its first occurrence to the arrangement. The new variation starts
  editable even when its source is frozen; the source remains unchanged.
- A variation retains provenance metadata identifying its source definition and
  source revision for later comparison, but no live propagation link.
- Delete occurrence removes one occurrence without deleting a definition still
  used elsewhere.
- Full detachment copies the definition, every group segment, and all track
  content so the selected occurrence becomes an independent song section. The
  detached copy starts editable while the source retains its state.
- Selective detachment copies content only for selected tracks while leaving
  the global section, group segments, and remaining track content linked.
- Every operation is atomic and fully undoable.

Section-local markers move with the section instance. Markers authored directly
on the global performance axis remain at their global musical position unless
the user explicitly includes or relocates them in a separate operation.

Song-section instances occur only in the score-level arrangement. A section
definition cannot contain another song-section instance in the initial model;
section nesting and recursive section graphs are not supported.

Linked instances differ from written repeats. A linked instance displays the
whole formal section again in the arrangement; a repeat changes the performance
path through material written once inside a section.

A reusable fragment that belongs only to one track is a separate concept from a
song section. Local linked fragments are deferred to a later specification so
they cannot weaken the global semantics of song sections.

## Repeats and structural flow

Structure groups represent flow as a finite directed graph supporting at least:

- ordinary succession;
- repeat start and repeat end with a positive finite count;
- alternate endings;
- expansion of the group's segment inside each global section instance;
- explicit terminal positions.

The compiler expands flow without mutating the written score. Every performance
occurrence retains a reverse mapping to its written measure, linked-section
instance, repeat pass, structure group, track, and local musical position.

Malformed flow, unreachable material, incompatible endings, non-terminating
cycles, and unsupported ambiguity produce diagnostics rather than guessed
playback paths.

## Synchronization anchors

An anchor identifies a point at a measure boundary or another exact rational
position within a structure group. Anchors with the same synchronization
identity across groups state that those performed positions must coincide.

Every group participating in combined playback has implicit score-start and
score-end anchors. Every song section also supplies implicit shared entry and
exit anchors. Material between them is validated section by section; additional
explicit anchors may subdivide a section further.

Anchors contained in a linked section definition retain their synchronization
identity in every expansion and also acquire the expansion's stable instance
path. Repeat passes and linked instances can therefore yield multiple
performance occurrences of one synchronization identity without losing their
written origin.

For each pair of consecutive shared anchors:

- the compiler expands repeats and endings in every group;
- exact rational musical duration must agree before tempo is applied;
- repeated occurrences of the same anchor identity are paired by deterministic
  performance order;
- unequal occurrence counts or an anchor missing from one participating group
  are synchronization mismatches at the first unmatched occurrence;
- disagreement reports which group arrives early or late, by how much, and
  through which expanded path.

Sashimi never time-stretches, compresses, trims, or pads a group automatically to
force synchronization. The musician may repair structure or add an explicit
structural silence or additional anchor.

Structural silence is authored duration-bearing musical content in one
structure group, represented through measures, beats, and rests or an explicit
intentional partial measure. The initial model has no invisible wait that
advances performance time outside the group's notated structure.

Single-group playback remains available when groups disagree. Combined playback
may proceed only up to the first incompatible synchronization point and stops
there with a diagnostic.

## Compilation pipeline

Compilation proceeds conceptually in this order:

1. Validate local entities and exact rational positions.
2. Resolve linked-section layers and detached content.
3. Expand the global arrangement into song-section occurrences.
4. Expand each structure group's segment and local flow inside every occurrence.
5. Match synchronization-anchor occurrences across groups.
6. Validate exact rational musical durations between anchors and establish each
   global segment's musical-time span.
7. Resolve tempo events on the global segment coordinates and apply the tempo
   map to obtain performance time.
8. Assign derived elapsed clock time to every performance occurrence, anchor,
   and expanded marker.
9. Emit a linear plan with reverse mappings to written musical identities.

The compiler must be deterministic: identical musical state and validation
profile produce the same plan and diagnostics.

## Derived clock time and repeated markers

Authored markers and synchronization anchors store musical positions, not
manually maintained timestamps. Compilation derives their elapsed clock times.

When a written marker is inside repeated or linked material, expansion creates
one marker occurrence for every performance pass. Each occurrence has:

- its own elapsed clock time;
- its repeat pass and linked-instance path;
- a reverse reference to the one written marker.

A linear performance view can therefore display every occurrence with its own
time. A written score view can request the time belonging to the currently
selected or playing occurrence. Editing tempo, repeat flow, or structure
invalidates and deterministically recalculates these derived values.

## Diagnostics and preservation

Diagnostics have stable codes, severity, musical location, affected identities,
and suggested repair categories. They do not directly modify the score.

At minimum the model distinguishes:

- valid authored structure;
- intentional exception;
- incomplete provisional content;
- excess provisional content;
- unplayable or inconsistent fingering;
- malformed repeat or linked-section graph;
- synchronization mismatch;
- unsupported imported construct;
- representation that will be lossy in a target format.

Native save preserves all representable states, including invalid provisional
states and diagnostics. A stricter export or validation profile may require
explicit resolution, omission, approximation, or user confirmation.

## Stable identity and operations

Musical entities receive stable identities that survive layout changes and
ordinary edits. Editing commands are semantic operations over those identities,
not mutations at screen coordinates.

Operations that affect multiple linked occurrences or structure groups are
atomic: they succeed as one undoable change or leave the model unchanged. The
operation log must be sufficient for undo/redo and later attribution, comments,
change packages, and musical revision comparison, without making a particular
collaboration transport part of this specification.

## Deferred specifications

- Native project and change-package serialization.
- Local linked fragments within a single track.
- Detailed command semantics for insert, overwrite, ripple, and paste.
- Rendering, engraving, layout, and the vertical score view.
- Searchable commands, configurable toolbars, and contextual measure controls.
- File-format adapters and semantic loss previews.
- MIDI scheduling and sound generation.
- Collaboration transport and real-time merging.
- DAW adapters and remote synchronization.
- Harmonic guidance, transcription, and AI integration.

## Acceptance criteria for this design

A later implementation plan must be able to describe, without changing this
model's meaning, how to represent and test:

- two tracks sharing one structure group;
- detaching one track into a new group;
- different meters and repeat counts between synchronized groups;
- a synchronization mismatch that stops combined playback but not solo playback;
- a pickup and complementary ending;
- underfilled and overfilled ordinary measures with the specified playback;
- linked sections edited through any occurrence;
- moving, swapping, duplicating, and deleting global section occurrences
  without copying disconnected measure content;
- creating an independently editable named variation from an existing section
  while retaining non-propagating provenance metadata;
- selective track detachment from one linked occurrence;
- pitch/fingering edits and tuning changes;
- deterministic expansion and reverse mapping of repeats and alternate endings;
- occurrence-specific marker times and recalculation after a tempo or structure
  change;
- native saving of invalid provisional material without data loss.
