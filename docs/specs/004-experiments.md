# Spec 004 — Experiments

Status: approved on 2026-11-15

## Intent

Sashimi must let a composer try multiple musical and structural alternatives
inside one composition, switch among them quickly, compare them in playback,
and promote a chosen result without copying disconnected material or exposing
repository mechanics. Experiments are part of the composition and remain
distinct from permanent section variations, revision history, and Git branches.

## Goals

- Keep alternatives stable when the Original changes.
- Support independent experiment groups on different or compatible scopes.
- Allow note, technique, track, timing, measure, meter, tempo, repeat, and other
  structural changes within an explicit scope.
- Make switching compact, contextual, keyboard-accessible, and synchronized
  during playback.
- Preserve attribution, collaboration, freezing, undo, and semantic comparison.
- Consolidate an alternative safely into the Original.
- Keep storage proportional primarily to changes rather than copied score size.

## Non-goals

- Per-experiment or per-section access-control lists.
- Private experiments that do not travel with the composition.
- Representing experiments as Git branches or stashes.
- Exporting provisional alternatives to external formats.
- Defining the complete visual design of the later revision browser.

## Relationship to other concepts

A permanent section variation is an independently editable section definition
placed in the arrangement. An experiment is a set of provisional alternatives
over an explicit scope and does not become definitive until consolidation.

A revision records document history. An experiment is live document content
that may itself be changed across many revisions. Git transports and versions
the canonical semantic representation but is not the user model for
experiments.

## Approaches considered

### Complete scope copies

Each alternative duplicates every object in its scope. This is direct but grows
with the copied material, obscures the actual musical difference, and makes
selective consolidation heavier. Rejected as the canonical representation.

### Semantic differences anchored to a base

Each alternative records an immutable base identity and semantic musical and
structural changes relative to it. Required base objects remain recoverable
even if another visible alternative is removed. This supports compact storage,
semantic comparison, and safe three-way consolidation. Chosen.

### Git branches or stashes

Repository branches carry document-wide state and stashes are transient
working-tree mechanisms. Neither naturally supports several independently
switchable scopes in one composition. Rejected as the product model.

## Experiment groups and alternatives

An experiment group has a stable identity, name, scope, Original view, and a
dynamic ordered collection of alternatives.

- Sashimi generates a descriptive name from the current section, range, and
  tracks without interrupting creation. The name remains editable.
- Alternatives use `A`, `B`, `C` through `Z`, then `AA`, `AB`, and so
  on. Optional names may supplement these stable labels.
- There is no arbitrary maximum number of alternatives.
- Creating an alternative copies the state currently being heard. If `A` is
  active, a new `B` is based on `A`; the creation command may explicitly
  select a different base.
- Derivation is cumulative inside one group: `B` materializes the complete
  result inherited from `A` plus its own later changes. Compatible experiment
  groups that happen to be active are never absorbed into the new alternative.
- Provenance records the source alternative, canonical group base, and base
  revision. Removing a visible parent cannot change a descendant's result.
- An alternative remains unchanged when the Original or another alternative
  changes.
- An explicit update-from-Original operation may attempt a semantic three-way
  update and must expose conflicts rather than choosing silently.
- Any alternative may be removed without damaging alternatives derived from
  it. Required hidden base data remains available, while the deleted
  alternative remains recoverable through revision history.
- If the active alternative is removed, the group returns to Original.

## Scope

The initial scope is derived from the current selection and confirmed by a
compact summary of its range, sections, structure groups, and tracks.

Supported scopes include:

- a note or time range on one track;
- a corresponding range on a set of tracks;
- one or more complete measures;
- a structure-group segment;
- a complete song section;
- the global arrangement, including section occurrences and global markers;
- the whole composition.

Edits inside an active alternative's scope modify that alternative. Edits
outside every active alternative's scope modify the Original normally. Moving
the cursor does not silently enlarge an experiment.

The user may run an explicit Extend experiment command. Newly included material
uses its state at extension time as its recorded base. The command previews the
expanded range and affected tracks before committing.

An edit that changes shared duration or synchronization cannot remain scoped to
one track. Sashimi requires explicit expansion to the complete affected
structure-group segment and every track needed to reach the same exit anchor.
Unrelated track content may remain unchanged or contain rests. The structural
edit fails atomically if the required expansion is declined.

An experiment over a linked section definition follows the same propagation
rules as ordinary editing: its result appears in every linked occurrence of
that definition. Experimenting on only one occurrence requires the explicit
detach or Edit only this occurrence operation defined by Specs 001 and 002; no
implicit temporary detachment occurs.

An arrangement experiment explicitly scopes the arrangement graph. It may move,
swap, linked-duplicate, vary, detach, or remove section occurrences and may
change global markers. It preserves every referenced section definition unless
the chosen arrangement operation explicitly creates a new one.

## Multiple experiment groups

Several experiment groups may exist and be active simultaneously.

- Visual overlap alone is not a conflict.
- Compatible semantic changes combine into one rendered working view.
- Alternatives that change the same identity or incompatible structural facts
  cannot be active together.
- Sashimi asks which group to keep active and never invents a priority.
- Consolidating one group does not remove other groups.
- A group overlapping newly consolidated content remains fixed to its recorded
  base and is marked as based on an older Original.

The composition stores one shared active combination. Every user who opens the
same saved state sees that combination. Changing only the active combination
updates shared presentation state but does not by itself create a musical
revision. Remote changes never replace the combination in an already open
composition without the normal explicit integration step.

Shared active-combination changes use technical repository commits that are
hidden from the musical revision browser and do not consume the four-revision
musical safety window. They remain attributable, mergeable metadata and follow
the ordinary push and manual-integration rules.

## Switching and playback

When playback is stopped, switching alternatives is immediate. During playback,
Sashimi queues the requested change and applies it at the next safe shared anchor:
normally the next corresponding measure boundary or the entry to the experiment
scope. If structurally divergent alternatives have no safe common anchor before
scope exit, Sashimi waits until the next common entry anchor or until playback
stops; it never guesses a position or silently restarts. The interface
distinguishes the current alternative from the queued alternative and explains
why a structural switch is waiting.

Configurable keyboard commands provide:

- next and previous alternative, with circular traversal through Original;
- open experiment selector;
- creation, selection, consolidation, and return to all Originals through the
  ordinary command system.

The working playback view may contain active alternatives. Export never uses
that composite view.

## Contextual interface

The score remains visually quiet when the cursor is outside an experiment.
When focus enters an experiment scope, a small square indicator appears.

- For one group it displays the active label, such as `A`.
- For multiple coincident groups it displays the number of groups.
- Activating the square opens a temporary selector containing Original, every
  alternative, creation, naming, deletion, scope, and consolidation actions.
- The selector closes after selection, on Escape, or when focus leaves it.
- All actions and information are available without a mouse.
- A subtle scope cue identifies where edits are routed without permanently
  shading the notation.

The exact geometry, focus order, and narrow-screen behavior remain visual-design
work, but the square indicator and temporary selector are product requirements.

## Freezing

There is no special Freeze experiment state. Existing and future Freeze
measures and Freeze section commands protect musical material in the currently
active alternative.

- Frozen state belongs to one alternative because alternatives may have
  different measure and section structures.
- Freezing material in `A` does not freeze corresponding material in Original,
  `B`, or `C`.
- A new alternative starts editable even if its source material was frozen.
- Within one alternative, linked-section definitions retain the shared freezing
  behavior defined by Specs 001 and 002.
- Consolidating an alternative carries its applicable frozen states into the
  resulting Original.

Freeze is an editing safeguard, not access control. Every collaborator with
edit access to the composition may freeze and unfreeze material; collaborators
with view-only or comment-only access may do neither.

## Collaboration and persistence

All experiment groups and alternatives belong to the `.score` document. There
are no local-only or remote-only classes of experiment.

- Everyone who can open the document can see its experiments.
- Everyone with whole-document edit access may create, modify, freeze,
  consolidate, or remove them.
- All operations are attributed in revision history.
- Whole-document view, comment, edit, and owner permissions are the only
  authorization levels required here. Comment access does not change musical
  or experiment content.
- A synchronized but inactive experiment may be remote-only under Spec 003's
  bounded local-history rules, but it remains shared composition content and is
  fetched when selected.
- Every alternative in the saved active combination is pinned for local
  availability. Sashimi must download it before accepting that combination as
  active. If it is unavailable offline, Sashimi keeps the prior locally complete
  combination and reports the missing payload instead of silently falling back
  to Original.

## Consolidation

Consolidate promotes one selected alternative into the Original and closes only
that experiment group.

1. Sashimi compares the alternative's base, the selected result, and the current
   Original.
2. It presents conflicts and any current Original changes that would be
   replaced.
3. After resolution, it applies one atomic semantic change to the Original.
4. It creates a named revision identifying the group and alternative.
5. It removes the group's alternatives from the active document while keeping
   them recoverable from history.
6. It leaves unrelated experiment groups intact and marks overlapping ones as
   based on an older Original.

Consolidation is undoable within the current editing session. Undo restores the
previous Original and the complete group, including alternatives, names,
provenance, scopes, and frozen states. After the session closes, restoration
uses revision history.

An Apply without consolidating command may activate an alternative for
comparison but never changes the Original or closes the group.

## Export

Every external export, including notation documents, print/PDF output, MIDI,
and rendered audio if supported in the future, uses the Original only.
Experiments are intentionally excluded rather than treated as accidental format
loss. Exporting an alternative requires consolidating it first.

The first release requires both a multitrack Standard MIDI export and a
tempo-map-only Standard MIDI export. Audio rendering is deferred because it
would require a dependable synthesis and sound-library pipeline outside the
first release's core goals.

## Storage and integrity

Alternatives are deterministic semantic change sets over retained base
identities. Implementations may pack and deduplicate their objects, but must not
introduce observable dependency on another visible alternative remaining
present.

Every create, extend, edit, switch, freeze, delete, and consolidate operation is
atomic and undoable where it changes document state. Invalid scope expansion,
unsatisfied synchronization, unresolved identity mapping, and failed
consolidation leave the document unchanged.

The parser treats experiment scopes, bases, and semantic operations as
untrusted input. It validates bounds, identities, dependency graphs, and
structural synchronization before materializing an alternative.

## Remaining design work

- Prototype semantic change-set size and three-way consolidation across
  structural changes.
- Define the exact compact selector geometry and keyboard focus order.
- Specify the revision-browser presentation for recovered or closed groups.
- Define detailed conflict-resolution views in the later collaboration and
  revision specification.

## Approval

Approved for implementation planning on 2026-11-15. The semantic change-set,
structural consolidation, and compact-selector prototypes listed under Remaining
design work must produce evidence before their mechanics are fixed for
production.
