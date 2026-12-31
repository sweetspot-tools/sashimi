# Deferred items

A living backlog for what a plan chose to postpone: minors from final reviews, interface work a plan did not cover, and parts that wait on a later spec. Append under the plan that produced the item. When an item is done, check it and name the commit. Rulings behind each item are in that plan's `*-rulings.md`.

## From plans 003 to 007

Taken from each plan's rulings file, minus what was closed afterwards and what plan 008, 010, 011 or 012 already carries (external writers and loss review, the `.score` payload and retention policy, connector credentials).

### Plan 003 (file lifecycle)

- [ ] Lock liveness ignores pid reuse after a reboot. Store a start time or boot id.
- [ ] `write_atomic` arms its temp-file guard before `create_new`, so it can delete another save's temp file. `runSave` has no in-flight guard.
- [ ] A dangling symlink as save destination is replaced by a regular file.
- [ ] The closed flag of a recovery ring stays set after its document is reopened in the same launch.
- [ ] Files saved with an uppercase `.SCORE` are hidden by the default Open filter.
- [ ] A writable file in a read-only directory cannot be saved. There is no non-atomic fallback, so only Save As elsewhere works.
- [ ] Ownership, ACLs, extended attributes and hard links are not preserved across the atomic rename. A shared or hard-linked file becomes a separate file.
- [ ] Quota eviction, its settings interface and the working-copy store exist as policy and are not wired into the app. No eviction happens.
- [ ] `relation()` relies on callers marking native changes Exclusive. A caller that forgets lets a native change count as clean.
- [ ] The connector configuration is not stored in the document and the keyring is not touched (belongs with the connector work in plan 011).

### Plan 004 (experiments)

- [ ] Experiments are lost when a document is closed and reopened. `.score` cannot hold them yet.
- [ ] Consolidation conflicts get one question for all of them (apply the alternative over every conflicting change, or cancel). A per-conflict choice is not built.
- [ ] An alternative cannot say "thawed" for a bar the Original froze. It stays a `frozen: null` change.
- [ ] Two overlapping groups can both freeze the same bar without a clash report, because a frozen bar is no longer in `touchedIds`.
- [ ] Creating an experiment and undo during playback are not queued. `onSwitch` can fire up to the lookahead early, and `stop()` applies the queued switch.
- [ ] A mid-section `Bar.frozen` has no effect in the Original.
- [ ] No cap below 50000 alternatives, and the experiment history is in memory only.
- [ ] Document-side functions that have no production caller until the loader exists.
- [ ] The loop range keeps its old bar numbers after a structural switch.
- [ ] Playback starting inside a tied bar does not sound the start of the first note.

### Plan 005 (history, review, collaboration)

- [ ] No signing key storage or lifecycle (create, rotate, revoke). `sign_package` takes a key from the caller and the OS secure store has no command, so no package can be signed from the app yet.
- [ ] `findConflicts` has no caller. A package carries a minimum context, not the common base, so conflicts between two incoming sets are not shown until a base is available.
- [ ] The Comments panel offers no owner moderation and no per-role permission check. There are no roles in the interface yet.
- [ ] The culprit search in a package stops after 200 groups and marks the rest stale.
- [ ] Linked sections fall back to positional identities when the occurrences do not have the same number of bars before and after.
- [ ] Comments anchored to revisions dropped by the window lose their "changed since" list.

### Plan 006 (workspace, notation, layout)

- [ ] Switching profile resets whether the sidebar is open.
- [ ] Section chips in lane mode and the tempo lane in the exploded lane map read group bar i as shared bar i. When the core stores group bars and a tempo map of its own (spec 001) both rows must read those.

### Plan 007 (playback, MIDI, tempo-map export)

- [ ] A playhead inside a ramp bar maps seconds to ticks linearly (`audio.ts`, `main.ts:drawPlayhead`), and `audio.ts` plays unassigned notes by string and fret while `perfplan` uses `midiOf`.
- [ ] `clickGain` is not persisted across launches.
- [ ] Ports beyond the minimum are not opened to give a full port spare channels.
- [ ] Two simultaneous notes of the same key on one channel end at the first note off.
- [ ] The strum offset of `stroke` and the `letRing` length are not exported.
- [ ] The reattack of a note at a mid-bar start is not humanized in velocity.
- [ ] The export report cannot tell bank-specific articulation loss and does not name the track of an allocator loss beyond its text.
- [ ] The export form does not remember the last range or percentage, and `export_file` sends bytes as a number array over IPC.
- [ ] No dotted rests in the conversion, and no fill symbol for performance view rows.
- [ ] No preset-level sound check, no sound status panel, toast or personal-mapping editor.
- [ ] The practice panel is a plain form with no live preview of the speed steps.
- [ ] No routing or calibration interface feeds `Player.destinations`, and the metronome has no visual indicator.
- [ ] Markers are listed nowhere (no marker lane or jump list).
- [ ] `Allocation.release`, `latency.compensate`, `saveProfile`, `destinationsOf` and all of `sound.ts` have no production caller yet.

## From plan 009 (Library and Virtual Projects)

### Do before the next plan wires more of the library to the interface

- [ ] Symlinked directories inside an authorized root are followed out of it (`crates/library/src/scan.rs`, bounded only by depth and file count). Do not follow links that leave the root.
- [ ] `catalog_authorize_root`, `scorep_export` (overwrites), `scorep_apply_import` and `rebuild_plan` act on any path the webview sends. Ask for confirmation natively, or take the path from a native dialog.
- [ ] Interface controls for flows that already have commands: rescan a root, list and restore from quarantine, write a backup, plan and apply a rebuild, create and edit a project, labels and favorites, save a collection, revoke a root. The panel text about restoring within 30 days is true of the data, but nothing lists it yet.
- [ ] Scan and package reads hold the catalog lock for their whole duration (`app/src-tauri/src/catalog.rs`). Add progress and cancellation, and scan against a second connection or in chunks.
- [ ] Remove the committed test artifacts `crates/library/music/` and `crates/library/relative/`.

### Wait for spec 005 (history, remote)

- [ ] Real remote provider. Until then only `NoRemote` exists.
- [ ] Permanent delete takes remote references from the project. Take them from the catalog's own record, or have the provider verify the reference holds the composition, before a real provider is wired.
- [ ] A package revision is dropped when the local copy is older or divergent. Write it as a replica or keep a revision cache.
- [ ] A complete package cannot carry an unversioned pin or an occurrence whose composition is missing. A purely local project cannot be exported complete, and a deletion backup is refused for such a composition.
- [ ] "Nuova identità" is not carried through. `PendingRewrite` is returned and then dropped. The save pipeline must write the new identity. Until then the copy still declares the old one and a rename makes it a duplicate again.
- [ ] Materialize choice control in the panel (three-way open of a remote-only song).
- [ ] Permanent deletion of remote history.

### Minors

- [ ] Project folders live inside the catalog folder. Move `projects/` beside it, or make the library take a separate projects directory.
- [ ] `finish_item` in `delete.rs` trashes the first live non-backup path, which may be a replica, not the primary. Other copies stay and the next scan brings the composition back.
- [ ] Hard-linked files show as duplicates. The plan asked for `(dev, inode)` pairs.
- [ ] `remove_offline` trusts the recorded state instead of re-reading the file, unlike `cleanup_unpinned`.
- [ ] A downloaded file is mapped Primary and Clean without probing its identity.
- [ ] `project_open_mode` decides from the recorded revision without re-probing the primary.
- [ ] `Destinations` stores one global project override, so per-project folders cannot be stored.
- [ ] `validate()` does not check `Project.id` with `safe_id` for projects built in code.
- [ ] An `ImportPlan` stays in app state (up to 1 GiB) until applied or replaced. Clear it on cancel.
- [ ] Search loads one item per id with an unprepared query. Prepare it and load in one pass before the 50,000 item target.
- [ ] `remove_from_library` and `remove_offline` leave `downloads` rows behind, and `restore` does not put memberships back.
- [ ] Schema `init` handles only 0 to 1. Add a migration path before the first schema change.

## From plan 010 (Harmonic Guidance)

### Feature slices the plan did not cover

- [ ] Derived chords in the overlay: `chordCandidates` exists and is tested but the panel marks only the authored chord. Wire the derived candidate when no symbol is written.
- [ ] Chord confirmation: `state.confirmChord` has no caller. Add the confirmation flow in the guide.
- [ ] Commands to write any assistant scale (mode, pentatonic, blues) and to remove a declaration. Today only major (key dialog) or the analyzer's pick can be written.
- [ ] Show `reasons` and `alternatives` of a proposal so the user can inspect evidence and compare.
- [ ] Pass the editor selection to `chooseScope` as the analysis scope (acceptance scenario 8, second half).
- [ ] Per-note respelling overrides in the confirm dialog (`ConfirmOptions.overrides` exists).

### Minors
- [x] The key command now sets the scale together with the key by default and offers natural minor too (done after the final review).
- [x] A tie out of a pickup or underfilled bar now merges (done after the final review).
- [ ] The fretboard has 150 tab stops; the keyboard roving tab stop is now kept across redraws (done). Decide a roving policy for the fretboard too.
- [x] The guide model is reused for playback redraws (same song revision, cursor bar and choices), so the 28 ms per draw is no longer paid per onset. Editing still pays it once per draw.
- [x] A declared scale with an unknown id is diagnosed by name and no longer read as a conflict.
- [x] N.C. and unreadable chord symbols end the chord in force; other tracks are searched only up to the cursor (`harmony/inforce.ts`).
- [x] The review item note now appears only when the proposal differs from what is declared.
- [x] The review list keeps its scroll position across redraws (no automated check).
- [ ] Track.transpose is read by analysis and panel marks but not by playback, audition or render, and has no UI.
- [ ] Unused surface kept on purpose: `possibleTonalChange`, `guidance.last/stale/invalidate`. They are the plan's tested interface for later consumers (experiments, AI). `auditionMode` and `chordOverlayOn` were removed.
- [x] The audition set is named "in ascolto" apart from written notes, and Rilascia shows whenever a set is sounding.
- [ ] Audition sounds written pitch on a transposing part while marks use sounding pitch.

## From plan 011 (AI Assistance)

### Not delivered
- [ ] A way to open older previews and the other candidates of one reply; the lineage (`parent`) and the dependency approval in the review.
- [ ] Project notes: `opener` and `chosen` are never supplied to the composer.
- [ ] Selection-limited tracks and reference-only tracks (`toggleTrack` flips read and target together).
- [ ] Bind the stored key to kind and host inside the Rust crate (`assist_send` trusts the page-supplied id, kind and URL).
- [ ] Run `e2e/assist.mjs` in CI.

### Minors
- [ ] src/history/proposals.test.ts "opens in a time that does not grow with the square" compares a time ratio against 8 and failed twice at 8.03 and 9.1 in a full parallel run (passes alone); loosen or measure CPU time — not caused by plan 011
- [x] context.refs (ref to real track index) is sent to the provider (done after the final review)
- [x] reused messages are computed at open and not recomputed when scope narrows, with no way to exclude them (done after the final review)
- [x] a tie is checked against the base's previous bar even when another op of the same candidate rewrites that bar (done after the final review)
- [x] a pickup bar accepts any length up to nominal, so a proposal can lengthen the pickup for all tracks (done after the final review)
- [x] the moveSection label is "Sposta la sezione N" with no destination (done after the final review)
- [x] Save as alternative maps bar indices onto today's Original without a base check (done after the final review)
- [x] no guard or indicator for a request in flight; a second send can overwrite the first conversation (done after the final review)
- [x] Anthropic max_tokens 8192 truncates long arrangements into "la risposta non contiene JSON" (done after the final review)
- [x] pressing Salta in the first-run profile still saves an artist already added (done after the final review)
- [x] the track filter is stored as indices and selects other tracks after a reorder (done after the final review)
- [x] a corrupt assist.json makes persistence fail silently (done after the final review)
- [ ] app/e2e/assist.mjs is not part of CI. None of the `app/e2e` scripts is; Playwright is not a dependency of the app, so a CI job needs a decision on how to install it
