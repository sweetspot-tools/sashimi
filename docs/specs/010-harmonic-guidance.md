# Spec 010 — Harmonic guidance

Status: approved on 2026-12-04

## Intent

Sashimi should help musicians understand and explore the tonal material around
the writing cursor without judging the composition, blocking chromatic notes,
or covering the score with permanent analysis. Harmonic guidance is an
optional writing instrument: it exposes scale and chord context through a
closable floating fretboard or keyboard view and can insert or audition notes
without advancing the cursor.

The first implementation is deterministic, explainable, available offline,
and independent of artificial-intelligence providers. It distinguishes
authored harmonic facts from derived proposals. Only the author can turn a
proposal into a key, scale, or chord declaration stored in the composition.

## Goals

- Keep notation and tablature visually quiet when guidance is closed.
- Show a useful scale context while preserving access to every chromatic note.
- Analyze synchronized pitched tracks together using sounding pitch.
- Handle transposing instruments without confusing written and sounding keys.
- Detect possible keys, scales, chords, and tonal boundaries without silently
  authoring them.
- Respect sections, repeats, alternate endings, experiments, and explicit
  selections when choosing analysis context.
- Let the floating instrument insert and audition notes and chords.
- Preserve pitch when changing key signatures or enharmonic spelling.
- Remain reproducible, testable, keyboard-accessible, and fully offline.

## Non-goals

- Preventing entry of a note outside the current scale.
- Marking every chromatic note directly in the score by default.
- Automatically writing detected chord symbols or key changes.
- Evaluating whether a composition is aesthetically or theoretically correct.
- Generating melodies, harmonies, arrangements, or continuations.
- Polytonal analysis or simultaneous per-track tonal centers in the first
  release.
- A user-defined scale editor in the first release.
- Cloud, local-model, or external-assistant integration; that belongs to a
  separate AI specification.

## Anti-goals

- Guidance must not become a compulsory workflow or an error system.
- A suggestion must never be visually indistinguishable from authored music.
- Playback controls such as mute, solo, and volume must not unpredictably
  change harmonic analysis.
- Repetition count must not inflate confidence merely by counting identical
  written material many times.
- Changing the displayed key must not alter sounding pitches.
- A statistical or learned model must not become a hidden dependency of basic
  scale guidance.

## Approaches considered

### Pitch-class counting in a fixed window

This compares nearby pitch frequencies with a catalog of scales. It is fast and
simple but gives weak results for passing notes, incomplete harmony, inversions,
alternate endings, structural boundaries, and modulations. Rejected as the
complete design; pitch-class evidence remains one input to the chosen analyzer.

### Layered symbolic analyzer

This normalizes pitched events to sounding pitch, builds simultaneous and
metrical evidence, evaluates chord candidates, evaluates tonal candidates, and
then segments possible tonal regions. It produces ranked candidates with
confidence and inspectable reasons and recomputes only affected regions.
Chosen because it can honor Sashimi's structural model while remaining
deterministic and testable.

### Learned local analyzer

A trained model might improve some ambiguous classifications, but introduces
distribution size, opaque behavior, model-version drift, and training-domain
bias. Rejected as the foundation. A later optional assistant may consume the
same symbolic context without becoming authoritative.

## Authored facts and derived proposals

Harmonic guidance distinguishes three classes of information:

1. **Authored declarations** are stored musical facts, such as a key signature,
   an assistant scale declaration, or a written chord symbol.
2. **Derived proposals** are deterministic interpretations of existing notes
   and structure. They are never musical content and never enter print or
   export as declarations.
3. **Personal presentation state** includes whether the guidance panel is open,
   its position and size, its active instrument view, and whether the chord
   overlay is visible.

An authored declaration always takes precedence over a derived proposal in its
scope. Sashimi may report a discrepancy, uncertainty, or possible change, but it
does not replace or edit the declaration.

Derived results may be cached for responsiveness. A cache is disposable,
identified by analyzer and catalog version, and never treated as authored
truth. Reopening or collaborating on a composition must not require the cache.

## Global tonal context

The first release has one global tonal context at a given synchronized
performance position. Sashimi does not expose independent per-track keys or
polytonal contexts.

All synchronized pitched tracks contribute in parallel. Analysis uses sounding
pitch after applying instrument transposition, tuning, and capo semantics from
Spec 001. Parts for transposing instruments may display different written key
signatures while contributing the same concert-pitch harmonic evidence.

Unpitched percussion, noise events, and events without meaningful pitch are
excluded. Mute, solo, playback gain, sound-bank choice, and MIDI routing do not
change the analysis. An explicit track or event selection may intentionally
restrict an analysis command.

When independent structure groups cannot be mapped to a reliable shared
performance interval, Sashimi does not invent a global result. It reports the
synchronization limitation and may provide clearly labeled isolated analysis
for the selected group.

## Key signature and assistant scale

The graphical key signature and the scale used by the assistant are related
but distinct authored values:

- the key signature controls written notation and accidental context;
- the assistant scale identifies a tonic and a scale pattern used for guidance.

Normal key selection sets compatible values together. The user may change one
without forcing the other. This supports modal, pentatonic, and blues guidance
without requiring a misleading or nonstandard key signature.

An authored key or scale event is global and applies from its musical position
until the next corresponding authored event. Analysis never moves or deletes
one silently.

The first release uses a versioned built-in catalog containing at least:

- major;
- natural, harmonic, and melodic minor;
- the principal diatonic modes;
- major and minor pentatonic scales;
- common blues scales.

Every catalog entry has a stable identifier, interval definition, names, and
compatible spelling policy. User-defined scales are deferred.

## Harmonic analysis pipeline

The chosen analyzer operates in deterministic layers.

### Normalized event layer

The analyzer derives sounding pitches, performed start and end positions,
metrical weight, duration, voice, track, instrument role where declared, and
structural provenance. It preserves the distinction between authored chord
symbols and pitches inferred from notes.

### Local sonority layer

At relevant performed positions, the analyzer groups simultaneous and sustained
notes and evaluates chord candidates. Evidence includes:

- pitch content and missing chord members;
- bass note and inversion;
- duration and metrical accent;
- sustained tones, passing tones, and neighboring tones;
- repeated sonorities and voice-leading continuity;
- authored chord symbols, which remain authoritative.

The result may contain multiple candidates. A label such as “probable” or an
uncertainty indicator is required when the evidence does not justify one
unambiguous name.

The first-release chord vocabulary supports at least:

- major, minor, diminished, and augmented triads;
- suspended second and fourth chords;
- added tones and sixth chords;
- dominant, major, minor, diminished, and half-diminished sevenths;
- ninth, eleventh, and thirteenth extensions;
- common altered fifths, ninths, elevenths, and thirteenths;
- inversions and an explicitly authored bass note.

Rootless pitch collections may produce a clearly uncertain candidate when the
context supports one or more missing-root interpretations. Sashimi never invents
and confirms a rootless interpretation as an authored chord automatically.
Chord objects remain semantic rather than storing only rendered symbol text,
so notation, transposition, analysis, comparison, and adapters can operate on
their meaning.

### Tonal candidate layer

The analyzer evaluates catalog scales using local sonorities, pitch duration,
metrical weight, bass motion, cadential evidence, tonic emphasis, accidentals,
and continuity with adjacent material. Relative keys, modes, and other
ambiguous interpretations remain separate candidates rather than being merged
into false certainty.

### Region segmentation layer

The analyzer compares adjacent evidence and proposes tonal boundaries only
when a sustained change is more plausible than local chromaticism. It reports
the proposed boundary and affected range. A boundary is never written until
the user confirms it.

Each proposal retains concise machine-readable reasons so the interface can
explain important evidence without exposing raw scoring internals.

## Choosing the analysis range

Scope follows musical structure before raw measure count.

1. An explicit event, measure, or track selection has priority for a manual
   analysis command.
2. An existing authored key or scale boundary is never crossed implicitly.
3. The current section or repeat region is preferred when it contains enough
   evidence.
4. If no useful boundary exists or the region is too small, the analyzer
   expands progressively to neighboring written measures.
5. Immediate guidance stops at a configurable maximum, initially eight
   measures. Whole-composition analysis is a separate command.

The window may include already written measures after the cursor. Therefore a
derived proposal may become more precise as later material is written. An
authored declaration never changes as a consequence.

### Repeats and alternate endings

Repeated written material is analyzed once for pitch evidence rather than once
per playback repetition. Playback order still informs entry and exit context.

For a repeat with alternate endings, analysis considers the common body and
all endings together while preserving ending identity. Evidence unique to one
ending is not silently generalized to every ending. A manual selection may
analyze one path in isolation.

### Sections and linked material

Linked section occurrences retain their authored musical identity. Analysis
may reuse an unchanged result for linked content but must evaluate different
entry and exit contexts where they affect the interpretation. Moving or
reordering a section invalidates only the affected contextual analysis.

### Experiments

The active experiment combination is the default musical view for analysis.
Switching the active alternative updates affected proposals automatically.
Original and inactive alternatives remain independently analyzable without
consolidation. Derived analysis never changes which experiment is active and
is excluded from musical export under Spec 004.

## Floating guidance instrument

Harmonic guidance opens as a movable, resizable, closable panel. Closing it
restores a completely ordinary score view with no required harmonic lane,
chromatic-note badge, or permanent annotation.

The panel provides representations appropriate to the active track:

- a fretboard for a fretted-string instrument, honoring string count, tuning,
  capo, transposition, fret range, and playable positions;
- a piano-keyboard or pitch-grid representation for pitched instruments that
  do not use string and fret positions.

The user may switch representations when meaningful. Panel position, size,
open state, representation, and overlays are personal application state, not
shared musical content.

### Default scale display

The default view identifies:

- the tonic;
- every note in the active assistant scale;
- the active pitch or positions already present at the writing cursor.

Every other chromatic note remains visible, reachable, and insertable in a
neutral presentation. The panel never labels it as forbidden.

When no authored scale exists, the panel may show the highest-confidence
derived scale, explicitly marked as a proposal. If confidence is insufficient,
it shows that no reliable scale was found rather than choosing arbitrarily.

### Optional chord overlay

The chord overlay is off by default. When enabled, it distinguishes members of
the authored chord in force or, when none exists, members of the selected
derived chord candidate. It never hides the rest of the scale.

An authored chord symbol has precedence until the next authored chord symbol.
The analyzer may explain omissions, inversions, extensions, melodic non-chord
tones, or a material mismatch, but it does not replace the authored symbol.

## Inserting notes from the panel

In Insert mode, activating a pitch writes at the current musical cursor and
does not advance it.

For a fretboard:

- activating a fret specifies exact string and fret intent;
- another fret on the same string replaces that string's note at the current
  beat;
- a fret on another string adds a simultaneous note;
- activating the already active fret removes that note;
- impossible or inconsistent positions remain subject to Spec 001 diagnostics.

For a keyboard or pitch grid:

- activating a key specifies pitch;
- on a fretted active track, Sashimi chooses a valid fingering according to the
  existing pitch-to-position policy and exposes alternatives when material;
- multiple activations at the same cursor build a chord;
- activating an already active pitch removes it.

Every operation uses the semantic command and undo system from Spec 002. Mouse,
touch, and keyboard invocation have identical musical semantics.

## Audition without insertion

The panel includes an explicit Audition mode and a discoverable temporary
modifier for expert use. In Audition mode, pitches and chords sound through the
active playback profile but do not modify the document, selection, cursor, or
history.

Activating a pitch in Audition mode toggles it in a temporary audition set.
Every change briefly sounds the complete selected set, permitting chord
exploration without sustaining notes indefinitely. Activating a selected pitch
removes it and auditions the remaining set. A Release command stops every
audition voice immediately.

The audition set is personal transient state and is cleared when the panel
closes, Insert mode is selected, the active document or track changes, audio
output becomes unavailable, or panic/safe-note-termination handling runs. No
audition note may remain sounding after focus or device failure.

In Insert mode, an inserted pitch may sound as ordinary input feedback. Neither
mode starts transport. Audition obeys the active instrument, sound mapping,
latency handling, and safe note termination defined by Spec 007.

## Detected keys, scales, and chords

Detection results remain proposals. They may update after relevant editing,
experiment switching, or structural changes, but never create revisions by
themselves.

### Confirming a key or scale proposal

Confirmation is an explicit semantic edit. Sashimi shows:

- the proposed tonic, scale, and compatible key signature;
- confidence and meaningful alternatives;
- the proposed start boundary and affected range;
- existing declarations that would be replaced or split;
- the effect on written accidentals and enharmonic spelling.

The proposed boundary is editable. Confirmation inserts the authored event at
that boundary, not automatically at the current cursor.

By default, confirming a compatible tonal proposal creates both the graphical
key-signature event and the assistant-scale event in one atomic edit. The
preview exposes both choices independently. The user may confirm only the key
signature or only the assistant scale. Confirming only the scale performs no
graphical respelling. Confirming only the key signature leaves the prior
assistant scale in force until explicitly changed or removed.

### Enharmonic respelling

Changing a key signature over existing music always preserves sounding pitch.
Sashimi previews optional respelling of accidentals and enharmonic note names.
“Adapt accidentals and spelling” is selected by default, but the user may turn
it off or adjust individual choices before confirmation.

After confirmation, accepted spellings are actually written into the score;
they are not merely a display preview. The complete operation is atomic and
undoable. Ties, chord symbols, tablature positions, transposing parts, and
linked occurrences must remain semantically consistent or the operation is
refused with diagnostics.

### Confirming a chord proposal

A derived chord name is never printed or exported as a chord symbol. The user
may explicitly confirm one at a chosen musical position. Confirmation creates
an ordinary authored chord symbol through the normal editing command.

Deleting or changing an authored chord returns subsequent guidance to the next
applicable authored chord or to derived candidates. Automatic analysis never
silently restores a deleted symbol.

## Possible tonal-change indication

When written material materially conflicts with an authored key or scale, the
closed score view remains unchanged. The open guidance panel may discreetly
state that a possible tonal change was detected and offer inspection.

Inspection shows the proposed boundary, range, competing interpretations, and
the evidence sufficient to understand the suggestion. Dismissing a proposal
does not alter the music. Sashimi may suppress the same unchanged proposal until
relevant content changes, avoiding repeated interruptions.

## Whole-composition analysis review

Whole-composition analysis presents its results inside the optional guidance
panel as a navigable list of proposed tonal regions and boundaries. It does not
add a permanent lane or annotate the score merely because analysis ran.

Each list item identifies the proposed range, primary interpretation,
confidence state, and whether an authored declaration already governs the
region. Activating an item moves the score view and cursor context to its
boundary without changing music. From there the user may inspect evidence,
compare alternatives, dismiss the unchanged proposal, or start the ordinary
confirmation preview.

Previous and next proposal commands provide the same navigation without a
mouse. Confirming or dismissing one item updates the list but never applies a
bulk set of tonal changes silently. A later bulk-review command may stage
multiple choices, but every resulting authored boundary must remain visible in
one final semantic preview before application.

## Collaboration and history

Authored key signatures, assistant-scale declarations, chord symbols, and
accepted respellings are shared musical content. They participate in semantic
history, comments, comparison, review, change packages, and conflict handling.

Derived proposals, confidence, cached analysis, panel geometry, active panel
view, chord-overlay visibility, and dismissed-proposal presentation state are
not musical revisions. They remain local and may differ after an analyzer
update without rewriting the document.

A collaborator cannot make a proposal authoritative merely by viewing it.
Confirming a proposal requires ordinary edit permission and is attributed like
any other musical edit.

## Format and export behavior

Authored key signatures and chord symbols pass through the adapter capability
and loss-analysis system from Spec 008. An assistant-scale declaration that a
target format cannot represent is reported as a native-only semantic object;
it is never silently converted into misleading notation.

Derived proposals and panel state are excluded from printed output, MIDI,
tempo-map export, audio rendering, and external notation formats. Audition
events are never exported.

## Responsiveness and invalidation

Editing must not block on whole-song analysis. Immediate guidance uses cached
unchanged layers and recomputes the smallest structurally affected region.
Expensive whole-composition analysis runs interruptibly outside the editing
path and publishes results only for the document revision it analyzed.

Relevant invalidation includes:

- pitch, duration, voice, chord-symbol, key, or scale edits;
- instrument transposition, tuning, capo, or range changes;
- structural edits, repeats, alternate endings, section ordering, and anchors;
- active experiment changes;
- analyzer or built-in catalog version changes.

Stale results may remain visibly marked while recomputation is pending, but
must not be presented as current proposals.

## Accessibility and keyboard operation

- Opening, closing, moving, resizing, changing representation, toggling chord
  overlay, and selecting Insert or Audition are available through commands.
- Every string, fret, key, pitch, scale status, chord candidate, confidence
  state, and authored-versus-derived distinction has an accessible name.
- Keyboard navigation follows a predictable spatial order and never traps
  focus in the floating panel.
- Color is never the sole distinction between tonic, scale member, chord
  member, selected pitch, and chromatic pitch.
- Audition provides safe note-off behavior when focus changes or the panel
  closes.

## Failure and ambiguity behavior

- Insufficient evidence yields no reliable proposal, not a fabricated answer.
- Multiple plausible keys or chords remain ranked alternatives.
- A synchronization failure prevents global analysis only for the affected
  range; it does not prevent editing or local inspection.
- A failed analysis never changes authored declarations or stored music.
- A catalog entry unavailable after migration preserves its stable identifier
  and is diagnosed rather than remapped silently.
- An invalid or overfilled measure follows Spec 001 playback semantics; its
  editable pitches may still be inspected, but skipped excess playback events
  are not treated as performed harmonic evidence by default.

## Privacy and AI boundary

The complete first-release guidance workflow runs offline and sends no score
content anywhere. It requires no account, subscription, external model, or
remote library.

A later AI-assistance specification may consume an explicit, user-approved
musical scope and may propose semantic changes through preview and review. It
must not replace this analyzer, reinterpret authored declarations silently, or
turn provider output into musical content without confirmation.

## Acceptance scenarios

1. A user opens a composition with no declared key. The closed score remains
   unchanged; opening guidance shows a clearly labeled scale proposal or states
   that evidence is insufficient.
2. A transposing part and a concert-pitch part contribute to one correct global
   analysis while retaining appropriate written notation.
3. A guitarist clicks three different strings in the fretboard panel. One
   chord is created at the cursor and the cursor does not advance.
4. Clicking an active fret again removes only that note and remains undoable.
5. Audition mode sounds a chromatic chord without changing the document or
   starting transport.
6. A repeat played four times does not gain four times the tonal evidence.
7. A repeat with alternate endings considers the common body and both endings
   without generalizing an accidental unique to one ending.
8. Muting all but one track changes playback but not the global harmonic
   proposal; explicitly analyzing the selected track does restrict the result.
9. Switching from an Original section to experiment B invalidates and updates
   only the affected proposal.
10. A written chord symbol disagrees with a simple detected triad. The authored
    chord remains primary and no symbol is rewritten.
11. A detected modulation is confirmed at its proposed boundary. Sounding
    pitches remain unchanged; accepted accidental respelling becomes real
    notation in one undoable edit.
12. Closing guidance removes every derived cue from the visible score while
    authored key signatures and chord symbols remain ordinary notation.
13. Two collaborators compute different cached confidence after an analyzer
    update but see identical authored music and history.

## Implementation-planning constraints

- Define stable schemas for catalog scales, authored assistant-scale events,
  candidates, confidence, and machine-readable reasons.
- Prototype performed-position mapping across independent structure groups,
  repeats, alternate endings, linked sections, and experiments.
- Build a reference corpus covering modal ambiguity, chromatic passing tones,
  incomplete chords, inversions, modulation, transposing instruments, and
  guitar-specific voicings before fixing candidate thresholds.
- Benchmark incremental invalidation and eight-measure interactive analysis on
  dense multitrack scores.
- Prototype fretboard and keyboard interaction with mouse, touch, keyboard,
  screen readers, unusual tunings, and left-handed visual orientation.
- Specify enharmonic-respelling review and atomic application across ties,
  tablature, transposing parts, and linked occurrences.
- Version analyzer behavior and the built-in catalog so cached results can be
  invalidated deterministically.
- Keep provider interfaces out of the core analyzer while defining a stable
  read-only context boundary for the later AI specification.

## Approval

Builder review completed on 2026-12-04. The resulting product questions and
clarifications have been incorporated. Approved for implementation planning on
2026-12-04. The performed-position mapping, reference corpus, incremental
analysis, floating-instrument interaction, enharmonic-respelling, and analyzer
versioning work listed under Implementation-planning constraints must produce
evidence before their mechanics or thresholds are fixed for production.
