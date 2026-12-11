# Spec 007 — Playback, MIDI, and tempo-map export

Status: approved on 2026-11-19

## Intent

Sashimi must provide dependable, musical playback without becoming a digital
audio workstation. A new installation should produce sound with minimal setup,
while advanced users may combine sound banks, external MIDI devices, and
external applications. Playback must derive from the same semantic score and
compiled performance plan used by notation, structure, timestamps, and export.

The first release provides multitrack Standard MIDI File export and a separate
tempo-map export. Audio rendering, real-time MIDI recording, and detailed
external-application synchronization remain separate future designs.

## Goals

- Produce sound after ordinary installation on Linux, Windows, and macOS.
- Preserve musical meaning until the final destination-specific rendering step.
- Support several sound banks and output destinations in one composition.
- Render common techniques, dynamics, repeats, pickups, and structural events
  predictably, with explicit fallbacks when a destination cannot.
- Keep normal playback simple while providing selection playback, looping,
  metronome, precount, and a separate practice mode.
- Compensate latency across simultaneous destinations.
- Export the complete unrolled performance as portable multitrack MIDI.
- Export a note-free tempo map suitable for an external linear timeline.
- Report every material export approximation before writing the file.

## Non-goals

- DAW-style recording, mixing, buses, insert effects, mastering, or audio
  automation.
- Audio-file rendering in the first release.
- Real-time MIDI recording or audio transcription.
- Final protocols and adapters for specific external applications.
- Freely drawn tempo curves in the first release.
- Guaranteeing that every third-party sound bank renders every technique.

## Anti-goals

- A silent first-run experience caused by requiring an external synthesizer.
- Reducing notation semantics to MIDI events inside the document model.
- Hiding lost techniques, channel exhaustion, or unsupported routing.
- Adding per-user playback state to musical revision history.
- Making ordinary playback depend on an online service or paid library.

## Approaches considered

### Tightly coupled internal synthesizer

Sashimi translates the composition directly for one internal engine. This is
initially simple but makes mixed banks, external routing, specialized
articulations, loss analysis, and future protocols difficult. Rejected.

### Semantic performance compiler with modular destinations

Sashimi compiles the written composition and active internal working state into a
destination-neutral performance plan. Renderers translate that plan for the
internal synthesizer, MIDI ports, devices, file exporters, and future external
adapters. Chosen because it preserves musical meaning and centralizes timing,
structure, diagnostics, and fallback policy.

### MIDI as the internal performance representation

Sashimi converts early to MIDI and distributes the resulting events. This offers
immediate compatibility but loses the distinction among strings, techniques,
sections, semantic dynamics, and destination capabilities too soon. Rejected.

## Semantic performance plan

The compiler consumes the canonical musical model and produces a performance
plan before any destination-specific event stream is generated. The plan
contains at least:

- unrolled performance occurrences and their written-source identities;
- rational musical positions and derived timestamps;
- notes, voices, strings, articulations, techniques, dynamics, and ties;
- tempo, meter, key, markers, sections, and configuration events;
- track sound intent and published playback profiles;
- selection, loop, and requested playback bounds;
- destination-independent diagnostics and capability requirements.

The plan is not stored as authoritative composition data. It is derived,
cacheable, and invalidated by relevant edits. Internal playback and external
export share it so repeats, tempo, errors, and technique interpretation cannot
silently disagree.

The first release supports global tempo. Interfaces and identifiers must not
make future polytempo impossible.

## Internal synthesis and first-run sound

Sashimi distributes an embeddable cross-platform sample-based synthesis engine.
The exact dependency is an implementation choice subject to license and
packaging validation; public product requirements do not bind the design to a
specific third-party implementation.

During connected installation or first run, Sashimi offers a short curated
catalog of freely distributable sound banks:

- one lightweight General MIDI bank is preselected;
- each entry shows download and installed size, covered instruments, license,
  and an indicative quality level;
- the user may install more than one bank or choose none;
- a separately distributed offline bundle packages the engine and a complete
  default bank so first playback never requires a network connection;
- later management lives under sound settings;
- local `.sf2` and `.sf3` banks may be added manually.

The engine is always available in normal application packages. A normal
connected installation downloads the selected bank; choosing no bank is the
only ordinary setup path that intentionally remains silent. Sound banks are
installed separately from composition files and are never embedded in
`.score`. No paid service, account, or online library is required for playback.

## Sound identity, banks, and fallback

Tracks may use presets from different banks simultaneously. A composition
stores stable bank and preset identities, instrument category, and any
author-published fallback recommendation; it never stores a machine-specific
absolute path.

Resolution uses three layers:

1. Sashimi has a dependable General MIDI emergency mapping.
2. The user has personal default mappings by instrument or instrument family.
3. A composition may publish explicit per-track assignments and a playback
   profile that overrides general defaults.

When a requested bank is absent, Sashimi opens and plays the composition using
the best local fallback. A single discreet toast on the first relevant opening,
plus a persistent non-blocking sound-status indicator, offers details and
download actions. Ignoring the toast never prevents playback. Installing the
bank may activate the requested presets without reopening the file.

Files may identify only entries in Sashimi's curated catalog for automatic
download. A file-provided arbitrary URL is never downloaded. Unknown custom
banks require manual local association. A manual association may be remembered
globally and remains editable or removable.

The sound-status panel lists missing banks, size, affected tracks, current
fallback, proposed mapping, and reason for each recommendation. It can install,
replace, ignore, or suppress a recommendation without altering the author's
stored intent.

## Playback profiles and ownership

A playback profile is separate from musical notation. It may define:

- bank and preset assignments;
- articulation maps;
- semantic dynamic response;
- interpretation of techniques;
- one deterministic humanization amount;
- essential track balance and fallback recommendations.

It does not contain audio effects, buses, mastering, or arbitrary production
automation. Parameters remain semantic where possible: an intent such as
moderate vibrato is translated by each destination rather than encoded as one
bank-specific controller in the document model.

The composition owner may publish the canonical playback profile. Other users
may override it locally without producing musical revisions. An editor may
submit a semantic profile proposal through the existing review system, scoped
to individual tracks and parameters. The owner may accept it in whole or in
part. Unowned or unversioned documents require an explicit action before the
current local setup becomes a published recommendation.

Project-level recommendations may provide defaults inherited by songs; song
assignments take precedence. Personal mappings always remain local.

## Technique rendering and capability fallback

Musical techniques remain semantic in the performance plan. A renderer uses
the best available strategy:

- direct pitch and controller rendering for supported continuous techniques;
- articulation maps for preset changes, key switches, controllers, or other
  bank-specific mechanisms;
- a documented approximation when exact rendering is unavailable;
- a visible capability diagnostic when a material technique is unsupported.

The internal architecture supports independent expression for simultaneous
notes, including a bend on one string of a chord. It should be ready for
high-resolution and per-note protocols while retaining MIDI 1.0 compatibility.

Humanization is deterministic, disabled by default, and controlled by one
amount from zero to one hundred percent. Instrument-aware profiles translate
that amount into bounded timing, duration, and velocity variation without
moving structural boundaries or destroying intended simultaneity. Identical
content and profile produce identical playback. MIDI export applies
humanization only when explicitly requested.

## Essential balance controls

Sashimi exposes only the controls needed to inspect a composition:

- master volume;
- per-track volume and panorama;
- per-track mute and solo;
- sound bank, preset, and playback profile;
- independent metronome level.

Audition changes are local until the owner explicitly publishes them in the
playback profile. The first release has no per-track reverb, chorus, effect
chain, bus, or general mixer.

## Output routing and latency

Each track may target one or more of:

- the internal synthesizer;
- a virtual MIDI port;
- an external MIDI device;
- a future external-application adapter;
- no output.

Multi-destination routing is supported, including internal and external output
from the same track. Sashimi warns about possible doubled sound when an external
audio return and the internal synthesizer are both monitored, but does not
forbid intentional layering.

Every destination has a machine-local latency profile. Sashimi uses driver- or
backend-reported latency when available, supplies an estimated value otherwise,
and permits measurement or manual correction. Faster destinations are delayed
or slower destinations are scheduled in advance so their audible results align
to a common reference. Metronome, playback cursor, and elapsed-time display use
the same compensated reference.

Changing a relevant audio buffer or device invalidates or recalculates the
profile. An uncalibrated destination remains usable but is visibly identified.
Latency values never enter the composition or its revision history.

Legacy discontinued inter-application protocols are not architectural
dependencies. Exact synchronization transports and application adapters are
deferred to their dedicated specification.

## Transport and selection playback

Insertion cursor, selection, and playback cursor remain distinct.

- With a selection, `Space` starts at its beginning and continues through the
  composition.
- `Shift+Space` plays only the selected time interval and stops at its end.
- Without a selection, playback starts at the explicit playback cursor.
- A selection defines time bounds; it never implicitly solos selected tracks.
- Mute and solo remain explicit.
- Pause resumes from the current performance position.
- Stop returns to the launch position; a separate command goes to composition
  start.
- Playback navigation never moves the insertion cursor silently.
- Commands and shortcuts remain remappable.

When written material has several performance occurrences, Sashimi chooses the
first compatible occurrence initially. If playback already establishes a
structural context, it chooses the nearest compatible occurrence in that
context. The pass number is visible and may be changed explicitly; no blocking
question appears for ordinary playback.

Starting in the middle reconstructs tempo, configuration, dynamics,
articulations, controllers, and other preceding state. Any note that began
before the start point but remains active there is reattacked as a new playback
note for its remaining duration. No hidden preroll or simulated earlier attack
is used. This is a fixed product behavior rather than a preference.

## Looping

Loop is explicit and never enabled merely because a selection exists. With a
selection it uses the selected time interval; otherwise it uses the interval
defined in the overview. At the end boundary Sashimi sends the required release,
sustain-off, and controller cleanup, truncates all tails, restores the loop
entry state, and restarts cleanly. Tails never overlap the next cycle.

Structurally divergent experiment switching continues to follow the safe-anchor
rules in Spec 004. Loop compilation must use the same active internal working
state as ordinary playback. External export still uses only the Original.

## Metronome and precount

Metronome and precount are distinct controls.

- The metronome may sound during normal playback or alone.
- It has independent level and sound.
- Accents follow simple, compound, and irregular meter groupings.
- Precount is optional and available for listening, practice, and future
  recording workflows.
- Its length is numeric and may be zero or multiple measures.
- A pickup does not create a false written measure.

A composition may publish a recommended precount. Each user may override and
remember it locally per song. The local value produces no document revision.

## Practice mode

Practice mode is explicitly separate from ordinary playback. It uses a
selection and loop but reveals its own controls:

- initial and maximum tempo multiplier;
- BPM or percentage increment;
- completed repetitions required before each increment;
- optional precount and pause between cycles;
- pause, previous level, and resume controls.

The first release advances after a configured number of completed loops; it
does not claim to assess performance quality. Future MIDI or audio assessment
may add accuracy-based advancement. Practice state and results are local by
default. The owner may explicitly publish a small named routine, but individual
practice history never enters `.score` or version control.

## MIDI input monitoring and step entry

The first release monitors an input controller through the active track's bank,
preset, and profile. Monitoring neither starts transport nor records
durations. It can be disabled to prevent doubling a controller's own sound.
Step entry may consume the same input. Real-time recording remains deferred.

Device disconnects, route changes, and stop operations must send safe note and
controller cleanup. A discoverable panic command terminates stuck notes across
all active destinations. Its exact UI placement is left to the builder within
the compact transport and command system.

## Measure errors and temporal fill

Playback follows the decisions in Specs 001 and 002:

- overfull measures retain visible excess notes but skip them in playback;
- underfull measures add silence until the following measure boundary;
- playback remains available regardless of errors;
- no toast, flash, or repeated playback warning duplicates score diagnostics.

Underfull used voices always display non-musical temporal-fill symbols for the
missing duration. These use reduced opacity and a distinct outline or neutral
style, expose a tooltip explaining the playback silence, and are not ordinary
selectable rests. They disappear as real content fills the duration, do not
print or export, and may be converted to real rests through an explicit
command. Completely unused voices do not display fill symbols.

## Tempo and dynamics

The first release supports instantaneous tempo events and linear ramps only.
Tempo carries an explicit metronomic unit. Internal rendering is continuous;
MIDI export approximates a linear ramp with sufficiently spaced tempo events
while preserving exact endpoints and structural positions. Freehand and other
curve shapes are deferred.

Musical dynamics, continuous expression, and track volume are independent:

- dynamic marks affect note attacks and semantic intensity;
- crescendos and diminuendos generate continuous expression where supported;
- track volume balances the arrangement without changing written dynamics;
- bank profiles adapt response curves while preserving the semantic intent.

## Multitrack MIDI export

The first release exports Standard MIDI File type 1. Export always compiles the
Original, never unconsolidated experiments.

The default result is the complete linear performance:

- every repeat, ending, section occurrence, and linked occurrence is unrolled
  exactly as heard;
- one musical MIDI track is emitted per Sashimi track, subject to additional
  technical channel or port allocation;
- tempo, meter, key, marker, section, instrument, controller, and supported
  technique events appear at their performance positions;
- selected-section or selected-range export is available, but there is no
  mode that silently ignores repeats in a complete-song export;
- the file ends at the complete performance duration.

A selected-range export behaves like bounded playback: a note already active
at the range start is reattacked for its remaining in-range duration, and every
note or controller tail crossing the range end is truncated and cleaned up at
that boundary. This makes the exported clip self-contained.

For a pickup, export inserts the missing leading silence so the first complete
measure aligns to the external bar grid. This affects only the exported linear
timeline, not the written composition. Precount and count-in are not exported
in the first release; a future explicit count-in option may be designed without
changing the pickup-alignment rule.

Single-point markers retain their original names. A range marker exports only
its start as one ordinary marker bearing the original name. Its end is omitted
from generic MIDI rather than represented as a synthetic paired marker. Native
future adapters may preserve a range when the destination supports one.

Section occurrences retain the original section name without automatic numeric
suffixes.

## MIDI 1.0 channels, ports, and expression

MIDI 1.0 rendering uses a bounded allocator rather than assuming unlimited
channels:

- a track receives a primary channel;
- temporary channels are borrowed only when simultaneous per-note expression
  requires isolation;
- released channels return to the pool;
- percussion conventions are preserved under General MIDI profiles;
- additional logical ports provide further channel groups when required;
- destination capability determines whether multi-port output is safe.

If a compatible destination cannot represent the required channels or ports,
Sashimi preserves pitch, onset, duration, and structure first, then applies the
least damaging documented technique approximation. The pre-export report names
each affected scope and loss. It never silently applies a channel-wide bend to
unrelated notes.

High-resolution and per-note protocols may later render the same semantic plan
without these limitations. They do not replace the first-release MIDI 1.0
baseline.

## Tempo-map-only MIDI export

The note-free export is one minimal Standard MIDI File containing:

- instantaneous tempo changes and sampled linear ramps;
- meter changes;
- key changes;
- single markers and range-marker starts;
- section occurrence starts with original names;
- pickup-alignment silence;
- an end-of-track position equal to the complete unrolled duration.

It contains no instrument tracks or sounding notes. Its purpose is to establish
the same bar grid and musical context on an external linear timeline.

## Independent structures and export eligibility

Combined playback and combined export use the same synchronization validity
rules from Spec 001. When participating structure groups disagree at a required
anchor, Sashimi refuses a misleading combined export and identifies the first
incompatibility. It offers separate export of an individually playable group or
compatible group subset. It never truncates silently at the mismatch or places
incompatible groups together in one apparently synchronized file.

## Export analysis and atomic output

Before export, Sashimi compares semantic requirements with the selected format
and destination profile. It reports at least:

- unsupported techniques or controllers;
- channel or port exhaustion and any approximations;
- bank-specific articulation loss;
- humanization inclusion;
- range-marker end loss;
- pickup silence and resulting timeline offset;
- excluded active experiments.

Material losses require confirmation. Informational transformations such as
ordinary repeat expansion do not require repeated confirmation once the export
summary is visible. Output follows the verified temporary-file and atomic
replacement rules in Spec 003.

## Persistence boundary

Versioned composition data may contain:

- published sound intent and playback profile;
- author fallback recommendations;
- recommended precount;
- explicitly published named practice routines;
- musical tempo, dynamics, markers, and routing intent that belong to the song.

Local application data contains:

- installed-bank paths and catalog state;
- personal bank mappings and remembered substitutions;
- device identities, routes, and latency calibration;
- personal balance overrides;
- precount override, practice state, and results;
- temporary monitoring and transport state.

Caches contain compiled plans, downloaded or indexed bank data, previews, and
other reconstructible artifacts. Sound banks, generated audio, UI state, and
practice history never inflate `.score` or its musical revision history.

## Failure behavior

- A missing bank uses a visible fallback and never prevents opening.
- A failed internal audio device leaves editing available and exposes a clear
  diagnostic and recovery action.
- A failed external destination is isolated; other destinations continue when
  safe.
- Disconnect, seek, stop, loop, and recompilation prevent stuck notes.
- A stale performance plan is never used after an invalidating edit.
- Combined playback remains subject to structure-group synchronization rules;
  incompatible groups retain the existing single-group fallback.
- Export failure never replaces a previously valid destination file.

## Accessibility and UI constraints

Transport, routing, sound status, practice mode, and export analysis are fully
keyboard accessible. State is conveyed by text or accessible names as well as
color. Missing-bank and capability notifications remain non-modal unless an
explicit download, destructive replacement, or material export loss requires a
decision.

The ordinary workspace does not expose a DAW mixer. Advanced details live in
the Track panel, sound-status panel, practice panel, or export analysis.

## Builder decisions

The builder may choose, subject to testing and licensing:

- the embedded synthesis library and cross-platform audio backends;
- the initial curated sound banks;
- scheduling thread, buffer, and cache implementation;
- exact deterministic humanization algorithm;
- tempo-ramp sampling density, provided timing error is bounded and tested;
- latency measurement workflow and safe automatic estimate;
- MIDI channel allocation heuristic and multi-port encoding;
- panic-command placement;
- visual treatment of temporal-fill symbols within the approved distinction.

These choices must not change the approved semantics or persistence boundary.

## Remaining design and validation work

- License and package at least one engine and default sound bank on all target
  platforms.
- Test first-run sound, offline installation, missing-bank replacement, and
  malicious file references.
- Prototype common guitar techniques against generic and specialized banks.
- Measure scheduling jitter, seek, loop cleanup, and rapid edit invalidation.
- Validate multi-destination latency compensation and doubled-return warnings.
- Test MIDI type 1 and tempo-map import in prioritized external applications;
  keep exact product results in private research.
- Test multi-port files, channel allocation, pickup alignment, tempo ramps,
  markers, and end-of-track duration across generic importers.
- Prototype temporal-fill readability in dense multivoice notation.
- Define accessible status announcements without notification fatigue.

## Approval

Approved for implementation planning on 2026-11-19. The synthesis and sound-bank
packaging, technique rendering, scheduling, latency compensation, MIDI import
compatibility, temporal-fill presentation, and accessibility validations listed
under Remaining design and validation work must produce evidence before their
production mechanics are fixed.
