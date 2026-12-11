# Spec 002 — Editing selections and operations

Status: approved on 2026-11-13

## Intent

Sashimi must make tablature writing fast from the keyboard while ensuring that
every edit has predictable musical and structural consequences. Editing must
never infer a destructive structural action merely because selected content
happens to fill a measure.

This specification defines selection meaning, semantic commands, clipboard
payloads, deletion, insertion, replacement, duplication, linked propagation,
cursor movement, and undo boundaries. It builds on Spec 001 and does not define
final key combinations or visual styling.

## Goals

- Make ordinary writing and editing fully usable without a mouse.
- Distinguish musical content from structural containers.
- Allow every time range to target the current track, selected tracks, one
  structure group, or all applicable tracks.
- Make insert, replace, clear, delete, move, duplicate, detach, and vary
  semantically distinct operations.
- Preserve excess or invalid content visibly rather than silently reflowing,
  truncating, or correcting it.
- Keep propagated and structural operations atomic, undoable, and inspectable.
- Provide one command engine that can later support multiple interaction
  profiles without changing musical semantics.

## Non-goals

- Exact default shortcuts, icons, toolbar layouts, or menu placement.
- Mouse gestures and final selection rendering.
- Page layout or engraving behavior.
- Real-time collaborative merge algorithms.
- Native clipboard serialization or interchange with third-party applications.
- A modal editing profile in the first release.

## Anti-goals

- Guessing structural intent from whether a measure is currently complete.
- Mouse-only commands.
- Paste operations that silently push excess notes into following measures.
- Deleting a structural measure when the user intended to clear its contents.
- Hidden propagation through linked sections.
- Commands whose effect depends on an invisible persistent mode.

## Approaches considered

### Automatic intent inference

Sashimi infers whether an edit is structural from completeness, selection shape,
and nearby content. This is fast in simple cases but changes behavior after
small musical edits and makes destructive outcomes difficult to predict.
Rejected.

### Typed selections and semantic commands

Selection explicitly carries musical level, time range, and track scope. A
semantic command uses those types to determine its exact operation. This is the
initial and canonical interaction architecture. Chosen.

### Persistent editing modes

Insert, overwrite, navigation, and structure modes remap the keyboard. This can
be efficient for expert users but increases state, discoverability, and testing
complexity. Deferred as an advanced profile over the same command engine.

## Command engine

All editing entry points invoke semantic commands. A command receives:

- a typed selection or caret;
- a track scope;
- explicit command parameters;
- the current score revision;
- the active linked-instance context;
- optional preview and validation policy.

It produces one atomic operation result containing:

- the musical and structural changes;
- the resulting caret and selection;
- diagnostics and affected linked occurrences;
- invalidated playback and timestamp ranges;
- one undo record or a failure with no model mutation.

Toolbar buttons, menus, keyboard shortcuts, a command search interface, and a
future modal profile all call this same command layer.

Every command is prepared against an exact score revision. If that revision is
no longer current at execution time, the command engine rejects it as stale
without mutation. The interface may prepare it again automatically only when
stable identities, destination, scope, effects, and diagnostics remain
identical. Any changed consequence requires a fresh preview or confirmation;
the engine never retargets a stale command merely by screen position.

## Selection model

A selection has three independent dimensions.

### Musical level

At minimum:

- note on one string;
- simultaneous chord/beat;
- voice content;
- track content in a measure;
- musical time range;
- structural measure;
- global song section;
- track;
- structure group;
- whole score.

### Time extent

A selection may identify one position, a contiguous rational musical-time
range, a set of complete measures, or one or more complete global section
instances. Discontiguous selection is deferred unless required by a later
workflow.

### Track scope

A selection can apply to:

- the current track;
- an explicit set of tracks;
- all tracks in one structure group;
- all tracks represented by a global section or score operation.

The same time range can therefore be copied from one track or from all
corresponding tracks without changing its musical extent.

### Selection escalation

Keyboard commands can expand or reduce the semantic selection level. Selecting
all visible notes in a measure is still content selection; it becomes a
structural-measure selection only through an explicit structural selection
command. Completeness never promotes selection implicitly.

Selection rendering must distinguish content, structure, and linked propagation
scope, but its visual design belongs to a later interface specification.

### Partial intersections

Content operations use exact rhythmic boundaries and cannot leave malformed
partial entities:

- a sustained note beginning before a selected range is shortened at the
  selection boundary when the selected portion is cleared or replaced;
- Sashimi does not invent a new attack after the removed range;
- tuplets, other irregular rhythmic groups, and grace-note groups are atomic,
  so a partial selection expands visibly to include the complete group;
- ties and time-spanning techniques are shortened when a valid remainder
  exists and otherwise removed;
- any automatic selection expansion is shown before the command executes.

## Caret and direct tablature entry

The caret identifies track, staff/voice, beat position, and active string when
the instrument uses tablature.

- Typing a fret on the currently occupied string replaces that note's fret and
  recalculates pitch according to Spec 001.
- Typing a fret on another string adds a simultaneous note to the same beat.
- Direct entry never shifts another track or creates a structural measure.
- Entry may create an invalid provisional measure, which remains visible and is
  handled according to Spec 001.

After a successful entry, the caret advances according to the configured entry
step while retaining a deterministic string/voice context. Exact navigation
keys are configurable and deferred.

## Deletion hierarchy

Distinct commands exist for distinct semantic effects:

- `Delete note` removes only the current or selected string note.
- `Clear beat` removes every simultaneous note but preserves the beat's
  duration as empty musical time or an authored rest when explicitly chosen.
- `Delete beat` removes the rhythmic beat event itself and shifts later content
  backward within the same measure. It never pulls content across a measure
  boundary; an underfilled result remains valid provisional content and plays
  with completion silence under Spec 001.
- `Clear selection` removes selected musical content but preserves structural
  measures and section instances.
- `Clear measure content` removes content only from the selected track scope and
  preserves the measure.
- `Delete structural measure` removes the measure from the structure group,
  affecting every track in that group and shifting its later measures.
- `Delete section occurrence` removes the global arrangement occurrence but
  does not delete a section definition still referenced elsewhere.
- `Delete section definition` is available only when no remaining occurrence
  depends on it, or after an explicit operation resolves those dependencies.

Deleting a note from a chord preserves the chord's other notes. Clear and
structural delete are never aliases for one another.

## Clipboard payload types

Copy produces a payload whose semantic type comes from the explicit selection,
not from heuristics.

### Musical fragment

Contains selected notes, beats, voices, techniques, and exact rational offsets
for one or more selected tracks. It does not contain structural measures.

### Track-measure content

Contains all selected content within one or more existing measures for the
selected track scope, but does not own or create structural measures.

### Structural measure block

Contains complete measure structure for one structure group and the content of
all tracks in that group. It can be produced only from explicit
structural-measure selection.

### Song-section reference

Identifies a global section definition or an independent snapshot according to
the invoked copy/duplicate command. Section duplication normally operates
through arrangement commands rather than raw measure clipboard data.

Clipboard payloads preserve stable source identities and provenance where
useful for diagnostics and later comparison, but pasted independent content
receives appropriate new identities.

## Destination mapping

Clipboard content maps to destinations deterministically:

- within the same score and without an explicit destination override, source
  tracks and voices remain the destinations;
- an explicit destination selection maps source tracks to selected destination
  tracks in visible order;
- differing track counts require an explicit mapping; paste never applies only
  a convenient subset;
- voices map by voice number, and creating a missing voice requires explicit
  confirmation;
- between incompatible tablature instruments or tunings, concert pitch has
  priority and Sashimi searches for a playable string/fret realization;
- if no realization exists, the musical note remains visible as unassigned and
  diagnosed rather than being discarded;
- preserving literal string/fret positions at the cost of changed pitch is a
  separate future advanced conversion, never the ordinary paste default.

For a multi-voice or multi-track payload, insertion uses one common span equal
to the payload's maximum rational time extent. All scoped destinations shift by
that span, preserving alignment; shorter parts retain empty time within it.

## Paste without a selection: insert content

For musical fragments and track-measure content, ordinary paste without a
selection inserts immediately after the caret within the target measure and
selected track scope.

- Existing later content in that target measure moves forward by the inserted
  musical duration.
- Content is never automatically redistributed into following measures.
- Material extending beyond the measure's nominal duration remains attached to
  that measure, is shown as excess, and is skipped or clipped in playback under
  Spec 001.
- No structural measure is created and no other track is shifted.
- After paste, the caret moves immediately after the inserted payload.

For a multi-measure content payload, authored measure boundaries remain part of
the payload's local organization. The first slice starts after the caret in the
current measure and each later slice maps to the next existing destination
measure. Each measure shifts only its own later content; excess remains in and
is diagnosed against that measure. No structural measure is created. If too
few destination measures exist, the whole operation fails without partial
paste; creating measures requires a structural measure block.

## Paste into a content selection: replace content

Paste into a musical-content selection first clears exactly the selected
content, then places the clipboard content at the selection start.

- Unselected content retains its authored order.
- If pasted material is shorter than the selected time range, the remainder is
  empty musical time; Sashimi does not invent authored rests merely to fill it.
- If pasted material is longer, excess remains in the affected measure and is
  diagnosed; it is not truncated or moved into the next measure.
- Replacement does not delete structural measures or section instances.
- After paste, the caret moves immediately after the pasted payload.

Replacing a selection with structurally incompatible clipboard data fails with
a diagnostic and leaves the score unchanged unless the user invokes an explicit
conversion or structural command.

## Structural measure insertion and duplication

Pasting or duplicating an explicit structural measure block inserts new
measures after the target structural measure in the same structure group.

- All later measures in the group move forward.
- Every track in the group receives the inserted measure structure and its
  corresponding copied content.
- Tracks outside the group do not move; synchronization diagnostics are
  recalculated under Spec 001.
- The command previews affected synchronization anchors, markers, linked
  sections, and global timestamps when the impact is not already obvious from
  the selected structural scope.

A structural measure block cannot cross a global song-section boundary. If a
selection partially intersects a repeat, alternate ending, or comparable flow
construct, Sashimi visibly expands it to contain the complete construct before
copy or deletion. Internal markers and links are copied with new identities;
links from the block to external entities are omitted and diagnosed. Implicit
section entry and exit anchors are never ordinary clipboard content.

Insertion next to a synchronization anchor is permitted only after
recompilation. If the result cannot satisfy the synchronization model, the
operation fails atomically. Multi-section copying uses global section commands,
not a structural-measure block.

Copying every note in a complete measure does not produce this operation unless
the user explicitly selected the structural measure.

## Global section operations

Song sections are score-level arrangement units and always include every
structure group's corresponding segment.

- `Move section` relocates one occurrence in the global arrangement.
- `Swap sections` exchanges two occurrences.
- `Duplicate linked` inserts another occurrence of the same definition,
  normally immediately after the source occurrence.
- `Duplicate as variation` creates a fully independent named definition based
  on the source and inserts its first occurrence, retaining non-propagating
  provenance for comparison.
- `Detach occurrence` creates an independent definition from an already linked
  occurrence.
- `Delete occurrence` removes only that arrangement occurrence.
- `Freeze section` changes the shared definition to `frozen`, protecting every
  linked occurrence from internal content and structure edits.
- `Unfreeze section` explicitly returns the shared definition to `editable`.

Freeze and unfreeze are atomic, undoable, saved, and attributable commands.
They are editing safeguards rather than access-control operations. An attempt
to change a frozen definition is rejected before mutation with a diagnostic
that identifies the section and offers the explicit unfreeze command. This
includes direct entry, deletion, paste, clear, structural edits, marker edits,
selective detachment, and compound `Edit only this occurrence` operations.

A frozen section occurrence may still be moved, swapped, linked-duplicated, or
deleted because these operations change only the global arrangement. Duplicate
as variation and full detachment are also allowed because they do not mutate
the source: each creates a new editable definition, while the frozen source
retains its state.

Section-local markers move with the section. Derived timestamps, measure
numbers, and playback positions are recompiled. Global-axis markers remain
global unless a separate explicit operation relocates them.

## Linked propagation and selective detachment

Editing any occurrence of a linked section edits its shared definition by
default. Before execution, the operation result exposes how many occurrences
and which tracks are affected.

`Edit only this occurrence` is an explicit compound command that performs the
required detachment and then the edit atomically:

- full detachment for section structure or global content;
- selective per-track detachment when only selected track content needs to
  vary while section structure remains linked.

If detachment would invalidate synchronization or linked identities, the entire
compound command fails without partial mutation.

## Keyboard-first requirement

Every ordinary writing and editing command must be reachable without a mouse,
including:

- navigation across notes, strings, beats, measures, sections, tracks, and
  groups;
- note, rest, duration, chord, and technique entry;
- selection expansion, reduction, and track-scope changes;
- every deletion and clearing level;
- insert and replace paste;
- structural-measure operations;
- section move, swap, linked duplication, variation, and detachment;
- section freeze and explicit unfreeze;
- contextual property editing;
- command search and shortcut customization.

No dialog may trap keyboard focus without a documented keyboard path to
confirm, cancel, or return to the score. Exact bindings and compatibility
profiles belong to a later interface specification.

## Future modal interaction profile

The canonical command engine must remain independent of input mode so a future
advanced profile can expose persistent Navigation, Insert, Overwrite, and
Structure modes.

That future profile must reuse the same typed selections, semantic commands,
validation, undo, and diagnostics. It may remap input, but cannot introduce a
second set of editing semantics. Mode indication, transitions, focus behavior,
escape rules, and shortcut conflict resolution require a separate design.

## Atomicity, undo, and diagnostics

- One user command produces one atomic undo record unless it explicitly opens a
  reviewed batch operation.
- Propagation across linked occurrences is one atomic operation.
- Detach-and-edit is one atomic operation.
- Failed validation leaves the score unchanged.
- Undo restores musical state, structural order, linkage, selection, and caret
  context when still meaningful.
- Redo replays the semantic result against the restored revision rather than
  reinterpreting current selection heuristics.
- Diagnostics identify affected musical identities and command scope.

The operation representation must support later attribution, comments, portable
change packages, and revision comparison without defining those transports here.

## Safety and preview policy

Ordinary note entry, deletion, and local content paste execute immediately and
remain undoable. Structural or propagated commands expose consequences before
execution when the scope is not already explicit and visible.

Preview is mandatory when an operation would:

- affect tracks outside the current visible/selected scope;
- break or change a synchronization relationship;
- move global-axis events;
- detach shared material implicitly;
- discard material rather than preserve it as invalid content;
- require a lossy conversion between clipboard types.

Preview must not become a compulsory dialog for every keyboard-driven command.

The command engine always computes a deterministic impact description. The
interface supplies explicit presentation context describing which affected
objects and scopes are currently visible; a central policy then decides whether
confirmation is mandatory. An interface may request more confirmation but may
not bypass a mandatory result.

Freeze and unfreeze normally execute immediately and remain undoable. If linked
occurrences outside the visible context are affected, the interface first shows
their count and propagation scope. Regenerating a stale command requires a new
preview whenever its computed impact or diagnostics changed.

## Deferred specifications

- Exact key maps and compatibility profiles.
- Mouse, touch, and accessibility interaction details.
- Visual selection language and structural previews.
- Searchable command and toolbar customization UI.
- Local reusable linked fragments within one track.
- Clipboard persistence and cross-process interchange.
- Collaboration conflict resolution and concurrent editing.
- Advanced modal interaction profile.

## Acceptance criteria for this design

A later implementation plan must be able to describe and test:

- replacing a fret on one string and adding a simultaneous note on another;
- deleting one chord note without deleting the beat;
- selecting the same measures on one track, selected tracks, or a whole group;
- distinguishing complete measure content from a structural measure selection;
- inserting a copied phrase after the caret without reflowing into the next
  measure;
- preserving alignment through one common insertion span across multiple
  voices and tracks;
- mapping tracks and voices deterministically and preserving pitch across
  incompatible tablature tunings;
- expanding partial selections around atomic rhythmic groups and resolving
  crossing sustained entities without malformed fragments;
- distinguishing clear-beat time preservation from delete-beat gap closure;
- mapping multi-measure content onto existing measures and rejecting an
  insufficient destination atomically;
- preserving and diagnosing overflow created by insert or replacement paste;
- clearing a measure in selected tracks without deleting the measure;
- deleting a structural measure across every track in its group;
- inserting a structural measure block and shifting only that group;
- keeping structural blocks within one section and expanding them around
  complete repeat and alternate-ending constructs;
- editing linked section content through any occurrence;
- freezing and unfreezing a shared section definition through any occurrence;
- rejecting internal edits to a frozen section while retaining arrangement
  operations and editable variations;
- atomically detaching selected track content and applying one local edit;
- moving and swapping complete global sections;
- creating linked section occurrences and independent named variations;
- completing every ordinary writing operation through keyboard commands;
- rejecting stale commands and requiring a fresh preview when recomputation
  changes their effects;
- requiring confirmation for hidden or risky effects through one central
  impact policy without interrupting ordinary visible edits;
- undoing each structural or propagated command as one operation.
