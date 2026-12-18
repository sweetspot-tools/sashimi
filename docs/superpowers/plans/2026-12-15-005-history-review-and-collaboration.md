# History, Review, and Asynchronous Collaboration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give musicians a musical revision history, semantic comparison, restore, comments, and an account-free review flow (`.scorec` packages, optional private remote) without exposing Git.
**Architecture:** A semantic layer in TypeScript (`app/src/history/*`) works on stable identities and the immutable snapshots already produced by `app/src/snapshot.ts`: revisions, diff, apply, revert with dependency expansion, comments, proposals, conflicts. A Rust crate (`crates/changes`) owns untrusted `.scorec` decoding with bounds, signatures, and later the Git-backed store; the UI in the Review tab is thin and driven by pure view-model functions that Vitest can test.
**Tech Stack:** TypeScript (Vitest, `pnpm --dir app test`), Rust (`cargo test` in `crates/changes`), Tauri 2 commands, `zip` crate (already used by `crates/formats`), Playwright for UI scripts.
**Spec:** docs/specs/005-history-review-and-collaboration.md

Depends on plan 000 (Vitest), spec 001/002 (stable identities, operations) and spec 003 (container, safety window, four-revision rule). Where those plans are not yet executed, this plan carries a minimal prototype-level stand-in and says so.

## Global Constraints

- Default UI uses ordinary language: Send changes, Changes received, Compare, Accept, Reject, Reply, Return to this version. No commits, hashes, branches, rebases, or merge terminology normally; no "ours", "theirs", "heads".
- Automatic revisions follow the Spec 003 editing-session rules: one automatic revision when a changed composition is closed cleanly; identical states never produce duplicate revisions.
- Each revision shows author, date, session duration when known, affected sections, tracks, ranges, and a concise musical summary. Filters: author, track, section, period.
- Synchronization, active-combination, maintenance, and packing commits stay hidden normally.
- Named revisions are immutable milestones: title and description may change without changing the referenced state; may be marked important; always protected from automatic cleanup.
- Comparison is read-only until acceptance or revert begins; notation and tablature are synchronized views of one semantic diff; color is never the only distinction; playback offers before, after, and alternating results.
- Revert never rewrites or deletes history; it creates a new semantic change. Restore expands visibly to required dependencies or is rejected atomically; never creates invalid rhythm, dangling identities, or unsynchronized structure.
- Comments are shared .score content, excluded from every musical, print, MIDI, and future audio export; changed context never silently relocates a comment; deleting referenced material retains the thread against removed content; removing a parent comment does not remove replies; owner moderation leaves an auditable tombstone.
- Permissions cover the whole composition: Can view, Can comment, Can edit, Owner. No per-track or per-section permissions.
- Remote modes: Review required, Direct collaboration. Fetch is automatic; an open local composition changes only after explicit review and integration. Reject applies only to proposals not yet in the primary remote state. Keep my version prepares and previews a new inverse semantic revision, then publishes after confirmation. Can comment cannot advance musical state. Sashimi reports when an arbitrary Git remote cannot guarantee server-side enforcement.
- Partial review: accepted changes apply together in one revision; undecided or rejected stay with the proposal; proposal stays open until all decided or explicitly closed; applying creates the Spec 003 safety revision; comment-only changes, review decisions, and proposal-state changes are hidden attributable technical commits that do not consume the four-revision musical safety window.
- Conflicts are identified by musical identity (note or property, measure or section structure, section moves, delete-versus-edit, tempo, meter, repeat, ending); reviewer selects one result, builds a manual result, or defers.
- `.scorec` contains: composition identity and base revision or content fingerprint; one or more consecutive author revisions as one proposal; semantic changes; connected comments and replies; declared author and provenance; minimum base content for safe comparison. Self-contained offline for comparison and playback of every touched scope. Packages are untrusted, bounded, validated, and never execute embedded code or repository configuration. Unsafe mapping is refused.
- Trust levels: identity verified through a remote; package signed by a known local identity; author merely declared. Unverified packages may be compared; trust is shown before application. Credentials and private keys stay in OS secure storage and never enter .score, .scorep, or .scorec.
- Unversioned compositions: comments and .scorec review remain available; comparison uses composition identity and content fingerprints; application first creates protected recovery data and stays undoable in the session; Sashimi may offer versioning but never enables it implicitly; a small append-only discussion audit (edits, resolutions, reopenings, tombstones) is never removed by cleanup; owner may purge a complete discussion only through an explicit destructive operation that explains the audit loss.
- Storage: unpushed revisions, pending proposals, unresolved conflicts, protected named revisions without a remote, and required merge bases may not be pruned. Apply, reject, revert, conflict resolution, comment changes, and proposal closure are attributable and atomic; invalid or incomplete operations leave the composition unchanged.
- Out of scope: real-time presence, remote cursors, simultaneous editing, per-area permissions, final visual design.

## Review Focus

1. A change inside a linked section (`Bar.link`, propagated by `propagate` in `app/src/sections.ts`) appears as several raw differences; diff, partial accept, and revert must treat the occurrences as one change group and never diverge them. Pinned in Task 4 and Task 8.
2. A partial accept or narrow revert that leaves a voice whose `voiceTicks` differs from `barTicks` of its bar. Pinned in Task 7 and Task 8.
3. A hostile `.scorec`: oversized or zip-bomb payload, unknown operation, change referencing an id that exists in neither base nor package, embedded repository configuration. Pinned in Task 11 and Task 12.
4. Identities lost through undo/redo or paste: `restore` in `app/src/snapshot.ts` rebuilds objects, so a comment anchored to a note id must survive undo and must not follow a pasted copy. Pinned in Task 3 and Task 9.
5. Undo back to an earlier state, or saving twice, must not create duplicate or empty revisions; a named revision renamed must keep the identical state reference. Pinned in Task 5.

Also noted, not a task: the prototype UI strings are Italian while the spec's terms are English; Task 14 routes every user-facing term through one string table so both can be shipped.

## Status

| Requirement area | Status | Evidence |
| --- | --- | --- |
| Session-local operation list | done | `st.undo` and `edit` in `app/src/state.ts`; "Cronologia di questa sessione" list in `app/src/main.ts` (review tab), commit 8d14eae |
| Immutable snapshots with structural sharing (diff substrate) | done | `snapshot`, `restore` in `app/src/snapshot.ts`, commit 2dfa2de |
| Review tab container | done | `TABS` entry "review" in `app/src/main.ts`: file issues, session list, and the sub-tabs History, Changes received and Comments (`app/src/history/reviewPanel.ts`); the Comments sub-tab adds, replies, resolves, edits and removes (`app/src/history/commentOps.ts`) |
| Stable identities for notes, beats, bars, tracks | done | `Bar.id`, `Track.id`, `Beat.id`, `Note.id`: `ensureIds` in `app/src/model.ts` (called by `sync`, `edit`, `open.ts`, `runExperiment`), `stripIds` and `findNote` in `app/src/history/ids.ts` |
| Revisions, authors, named milestones, filters | done | `RevisionLog`, `summarize` in `app/src/history/revisions.ts` over the Rust window of plan 003 (`crates/formats/src/history.rs`); the clean-close hook is wired (`app/src/history/lifecycle.ts`: the first version on open, one automatic revision on clean close), with the in-memory per-document session of `app/src/history/session.ts`; the store of the container history with hidden technical revisions, the pruning guard and atomic commits is delivered in `crates/changes/src/store.rs` over `crates/formats/src/history.rs` (Task 16); the app writes the in-memory log into the `.score` on every save of a versioned document and on clean close (Task 16b: `app/src/history/persist.ts`, `keep.ts`, `crates/formats/src/history.rs` `sync_with` and `export`, `save_score_versioned`, `save_history`, the Tauri commands `save_document` and `save_history`), and a file with a history opens with it; the switch "Keep the history of this composition" in the History tab is the only way a document becomes versioned, and there is no off-switch yet |
| Semantic diff, compare, playback comparison | done | semantic diff and grouping delivered: `diffSongs`, `groupChanges` in `app/src/history/diff.ts` (changes carry their payload, place and identities so that `applyChanges` in `app/src/history/apply.ts` can replay them atomically); compare view model delivered: `app/src/history/compare.ts` (`chooseLayout`, `marksFor`, `compareOpen`, `playbackPlan`) and the Compare window `app/src/history/compareView.ts`; the order of the tracks is part of the diff and of apply (a track move, side-by-side layout); the Before, After and Alternating buttons of the Compare window play `playbackPlan` through the Player (`app/src/history/playback.ts`: `slice`, `playComparison`), and the disk-change dialog compares through the same window |
| Revert and dependency expansion | done | `planRevert`, `commitRevert` in `app/src/history/revert.ts` (new revision after a safety revision, visible expansion, atomic refusal); the History panel calls them (Return to this version, `app/src/history/reviewPanel.ts`); linear undo stays in `state.ts` |
| Comments and discussion audit | partial | threads, replies, resolve and reopen, edit and removal with audit, anchor status and export stripping delivered in `app/src/history/comments.ts`; `Song.comments` travels in snapshots, is saved in `.score` and validated on read; the Comments sub-tab and its operations are in `app/src/history/commentOps.ts` and `reviewPanel.ts`, with the discussion record and the explicit purge (`app/src/history/unversioned.ts`); no roles in the panel yet, so owner moderation (tombstones) is not offered by the interface |
| Permissions, modes, remote, Keep my version | partial | roles, modes and semantic authorization delivered in `app/src/history/permissions.ts` (`authorize`, `enforcementFor`, `validateIncoming`); the remote layer is delivered as a trait with no transport (Task 17): `crates/changes/src/remote.rs` (`Remote`, `fetch` that only reads and says how the remote stands, `publish_primary` and `publish_proposal` that read the reference back before a revision counts as synchronized and check the role by meaning before the remote is asked) and `app/src/history/remote.ts` (`keepMyVersion`, `confirmKeepMyVersion`, `divergence`, `rejectAvailability`); there is no real transport, no credential store and no panel for the remote yet, so nothing in the interface offers Keep my version |
| `.scorec` packages, validation, trust, reply | done | `crates/changes` (read and write, limits, allowlist, operations, references, optional reply, ed25519 signature checked on read in `sign.rs`), `app/src/history/package.ts`, trust levels in `app/src/history/trust.ts` (`trustOf`), Tauri commands `read_package` and `write_package`; the key store and the signing-key lifecycle are the signing prototype of the spec and are not built (signing takes a key given by the caller); the open flow is in the Changes received panel with the Tauri commands `choose_package_to_open` and `choose_package_to_save` |
| Incoming proposals, partial review, conflicts | done | proposals in `app/src/history/proposals.ts` (decisions per change group, one revision per application after a safety revision, atomic refusal, stale groups on a diverged base, a frozen section is not changed, replies without a score); conflicts in `app/src/history/conflicts.ts` (`findConflicts`, `resolve`, `settle`: property, structure, section-move, delete-vs-edit, tempo, meter, repeat, ending; pick, manual checked by `applyChanges`, defer); the panels, the package-open flow and the disk-change merge are in `app/src/history/reviewPanel.ts`, `disk.ts` and `diskactions.ts`; conflicts are surfaced as groups that cannot be applied (`stale`), and `findConflicts` has no caller yet because a package does not carry the common base |
| Unversioned fallback | done | `app/src/history/unversioned.ts`: comparison by identity and fingerprint (`compareByFingerprint`), application after protected recovery data (`applyUnversioned`, `SessionRecovery`, wired in `applyProposal` through `app/src/history/appRecovery.ts` and `recovery.captureText`), the discussion audit and the explicit purge (`discussionAudit`, `purgeDiscussion`), `offersVersioning`; a composition is unversioned until the user turns on "Keep the history of this composition" (Task 16b); the offer is shown in the History tab until then |

Prototype evidence gates from the spec ("Remaining design work"): semantic-diff prototype (Task 6), information architecture (Task 14), dependency expansion (Task 8), signing and trust (Task 13), package size (Task 11). Their outputs must be recorded in `docs/specs/005-history-review-and-collaboration.md` before the production mechanics of those tasks are frozen; the tasks below are the prototype-level mechanics.

---

## Realignment after plans 003 and 004

Decided when plan 005 was started. These rules bind the tasks below and override any task text that contradicts them.

1. **Identities.** `Bar.id` and `Track.id` already exist. Task 3 only adds `id` to `Beat` and `Note`, extends the one `ensureIds` in `app/src/model.ts` to them, keeps `Id` and the helpers (`stripIds`, `findNote`) in `app/src/history/ids.ts`, and makes `edit` keep identities of objects that existed before the edit (the `keep` set) for beats and notes in every document, not only when experiments exist.
2. **The document history works on the Original.** Revisions, diff, compare, apply, revert and comments address the Original (`originalNow()` in `app/src/state.ts`), never the working view `st.song`, which can carry an active alternative. With no active alternative the two are the same song.
3. **Experiments are not part of a revision yet.** `.score` cannot hold experiment groups (plan 003 ruling, Spec 003), so `Revision.song` is the Original only. `Revision` gets an optional `experiments?: unknown` slot that the log stores and never interprets; filling it is the follow-up that writes the experiment loader (`parseExperiments` has no caller until then). Cost: restoring a revision does not bring back experiments.
4. **One user-facing revision list.** `RevisionLog` (Task 5) is the only list the History panel shows. `ex.history` (`RevisionRecord`, plan 004) stays experiment provenance. Consolidating an alternative into the Original is one edit of the Original, so it produces exactly one `RevisionLog` revision whose summary may cite the record. No panel merges the two lists.
5. **Plan 003 has landed.** The Rust window and retention (`History`, `Window`, `retained`, `safety_required`) and the Git-backed pack exist. The TypeScript `RevisionLog.prune` of Task 5 must call or mirror `retained` and must not invent a second rule. Task 16 consumes `crates/formats` instead of the temporary bare repository, and the "stand-ins" note under Open points is closed by that.
6. **Debt from plan 003 closed here.** Compare and merge choices of the disk-change dialog report "not yet available" and keep Save suspended (plan 003 ruling). Task 14 wires them to Compare (Task 6) and, for merge, to Task 12 apply.

### Task 1: Session operation list
**Evidence:** `app/src/state.ts:edit`, `app/src/state.ts:st.undo`, `app/src/main.ts` review tab list `ol.hist`, commit 8d14eae
**Files:** Modify `app/src/state.ts`, `app/src/main.ts`
**Interfaces:** Produces `st.undo: { song: Song; cur: Cursor; label: string }[]` (labelled step per `edit(label, fn)`), capped at 1000.
- [x] **Step 1: Write the failing test** (labelled steps are listed newest first, at most 30)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `edit(label: string, fn: () => void)` in `app/src/state.ts` and the list in `main.ts`**
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit**

### Task 2: Snapshot substrate for diff
**Evidence:** `app/src/snapshot.ts:snapshot`, `app/src/snapshot.ts:restore`, commit 2dfa2de
**Files:** Modify `app/src/snapshot.ts`
**Interfaces:** Produces `snapshot(song: Song, prev: Song | null): Song` (same reference when unchanged; bars and cells with the same reference have the same content) and `restore(snap: Song, now: Song): Song`.
- [x] **Step 1: Write the failing test** (unchanged song returns the identical reference)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `snapshot`, `restore` in `app/src/snapshot.ts`**
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit**

### Task 3: Stable identities for notes and beats (Spec 005 "Anchor shared discussions to stable musical identities"; Spec 001 "Stable identity and operations")
**Scope after realignment:** bars and tracks already have ids. This task adds them to `Beat` and `Note` and the helpers history needs.
**Files:** Create `app/src/history/ids.ts`, `app/src/history/ids.test.ts`; Modify `app/src/model.ts` (add `id?: string` to `Note` and `Beat`; `ensureIds` also covers every beat and note, with the same `keep` rule), `app/src/snapshot.ts` (add `id` to the `NOTE` and `BEAT` field tables, `noteDiffers`, `beatDiffers`), `app/src/state.ts` (`edit` builds the `keep` set from bars, tracks, beats and notes for every document), `app/src/sections.ts` (`propagate` keeps the ids of the occurrence it overwrites when beat and note positions match), `app/src/clipboard.ts` (paste calls `stripIds` on the copied beats)
**Interfaces:** Produces in `ids.ts`: `export type Id = string`, `stripIds(beats: Beat[]): Beat[]`, `findNote(song: Song, id: Id): { track: number; bar: number; voice: number; beat: number; note: number } | null`, and re-exports `ensureIds`, `newId` from `../model`.
- [x] **Step 1: Write the failing test** in `ids.test.ts`:
  - `ensureIds assigns unique ids to every bar, track, beat and note and is idempotent`: call twice on `demoSong()`, collect all ids, assert `new Set(ids).size === ids.length` and second call changes nothing.
  - `a copy placed before the original does not take its identity` (beats and notes, with `keep`).
  - `ids survive snapshot and restore`: `ensureIds(s); const a = snapshot(s, null); const r = restore(a, s);` assert the first note id is equal.
  - `ids survive undo and redo`: through `edit`, `undo`, `redo` the id of an untouched note is unchanged (Review Focus 4).
  - `stripIds removes ids from pasted beats so a pasted copy gets a new identity`: after paste, `findNote(song, oldId)` still points at the original location only.
  - `an edit in a linked section keeps the ids of the other occurrences when the shape matches, and no id repeats in the song`.
  - `an alternative edit keeps the ids of the notes it does not touch` (route round trip over a working view).
  - `snapshot throws at load when a field is missing from the table` is already guaranteed by the `Record<keyof Note, 1>` type: assert `tsc --noEmit` passes.
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- ids` fails.
- [x] **Step 3: Implement the items above.**
- [x] **Step 4: Run test to verify it passes**: `pnpm --dir app test && pnpm --dir app exec tsc --noEmit`. Existing tests that compare whole songs with `toEqual` may need `id` stripped; fix those tests, not the model.
- [x] **Step 5: Commit**: `git add app/src && git commit -m "feat: stable identities for notes and beats"`

### Task 4: Semantic diff (Spec 005 "Comparing musical states")
**Files:** Create `app/src/history/diff.ts`, `app/src/history/diff.test.ts`
**Interfaces:** Consumes `Id`, `Song`. Produces:
```ts
export type ChangeKind = "add" | "remove" | "replace" | "move";
export type Scope = "note" | "beat" | "bar" | "track" | "meta";
export interface Change {
  id: string;                 // deterministic: `${kind}:${scope}:${target}:${field ?? ""}`
  kind: ChangeKind; scope: Scope; target: Id; field?: string;
  bar: number; track?: number; section?: string; link?: string;
  before?: unknown; after?: unknown;
}
export interface ChangeGroup { key: string; section?: string; track?: number; bars: [number, number]; changes: Change[] }
export function diffSongs(a: Song, b: Song): Change[];
export function groupChanges(cs: Change[]): ChangeGroup[];
```
- [x] **Step 1: Write the failing test**:
  - `identical snapshots yield no changes` (`diffSongs(s, s)` is `[]` without visiting cells: spy that a reference-equal bar is skipped).
  - `changing one fret yields one replace on scope note with field "f"`: before 5, after 7.
  - `inserting a measure yields kind add scope bar and moves later bars without reporting them as edited`.
  - `a note keeps its identity when its measure is shifted by an insertion` (no remove+add pair).
  - `moving a section yields one move on scope meta, not per-bar changes`.
  - `edit in a linked section reports one group` (Review Focus 1): song with `link` shared by two occurrences, edit via `propagate`, `groupChanges(diffSongs(a, b))` has one group whose `changes` cover both occurrences and `link` set.
  - `changing tempo, time signature or repeat count yields scope bar fields "tempo", "ts", "repeatEnd"`.
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- diff` fails: module `./diff` not found.
- [x] **Step 3: Implement `diffSongs` and `groupChanges` in `app/src/history/diff.ts`.** Skip any bar or cell whose snapshot reference is equal; match entities by `id`, fall back to position only for entities without id. Group by section, then track, then contiguous bars.
- [x] **Step 4: Run test to verify it passes**: `pnpm --dir app test -- diff`.
- [x] **Step 5: Commit**: `git add app/src/history/diff.ts app/src/history/diff.test.ts && git commit -m "feat: semantic diff over stable identities"`

### Task 5: Revisions, authors, milestones, filters (Spec 005 "Revision history")
**Files:** Create `app/src/history/revisions.ts`, `app/src/history/revisions.test.ts`; Modify `app/src/state.ts` (author profile in `prefs`)
**Interfaces:** Consumes `diffSongs`, `Change`. Produces:
```ts
export interface Author { name: string; email?: string }
export type RevisionKind = "auto" | "named" | "safety" | "recovered";
export interface Revision {
  id: Id; parent: Id | null; author: Author; at: number; sessionMs?: number;
  kind: RevisionKind; title?: string; description?: string; important?: boolean;
  song: Song; sections: string[]; tracks: number[]; bars: [number, number][]; summary: string;
}
export class RevisionLog {
  commit(song: Song, kind: RevisionKind, author: Author, at: number, sessionMs?: number): Revision | null;
  rename(id: Id, title: string, description?: string): void;   // keeps song reference
  markImportant(id: Id, on: boolean): void;
  list(filter?: { author?: string; track?: number; section?: string; from?: number; to?: number }): Revision[];
  prune(keep: number, pinned: (r: Revision) => boolean): Id[];
}
export function summarize(changes: Change[]): string;   // e.g. "3 notes changed in Chorus, Guitar 1, bars 9-12"
```
- [x] **Step 1: Write the failing test**:
  - `commit of an identical state returns null` and `undo back to an earlier committed state does not create a duplicate` (Review Focus 5).
  - `commit records author, at, sessionMs and affected sections, tracks, bars from the diff`.
  - `rename keeps song reference identical and changes only title and description` (`expect(after.song).toBe(before.song)`).
  - `prune never removes a named or important revision, an unpushed one, or one marked pinned`.
  - `list filters by author, track, section and period` with three revisions.
  - `kind "safety" is created before restore` (hook used by Tasks 8 and 12).
  - `summarize` for a one-fret edit returns a non-empty English string naming section and track.
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- revisions` fails: module not found.
- [x] **Step 3: Implement `RevisionLog`, `summarize` in `app/src/history/revisions.ts`.** Auto revision on clean close per Spec 003 (the close hook is wired in Task 14; this task provides `commit` only). Author comes from `prefs.author` with default `{ name: "Me" }`.
- [x] **Step 4: Run test to verify it passes**: `pnpm --dir app test -- revisions`.
- [x] **Step 5: Commit**: `git add app/src/history/revisions.ts app/src/history/revisions.test.ts app/src/state.ts && git commit -m "feat: musical revisions with authors, milestones and filters"`

### Task 6: Compare view model (Spec 005 "Comparing musical states")
**Files:** Create `app/src/history/compare.ts`, `app/src/history/compare.test.ts`; Modify `app/src/render.ts` (draw markers on the canvas score), `app/src/main.ts`
**Interfaces:** Consumes `Change`, `Song`. Produces:
```ts
export type CompareLayout = "overlay" | "side-by-side";
export type Mark = { change: string; glyph: "+" | "−" | "~" | "↦"; label: "added" | "removed" | "changed" | "moved" };
export function chooseLayout(changes: Change[]): CompareLayout;
export function marksFor(changes: Change[]): Map<Id, Mark>;
export function playbackPlan(a: Song, b: Song, mode: "before" | "after" | "alternate"): { song: Song; bars: [number, number] }[];
```
- [x] **Step 1: Write the failing test**:
  - `chooseLayout returns overlay for note, rhythm, technique and text changes`.
  - `chooseLayout returns side-by-side when a measure is inserted, a section moved, the meter changed, or repeat paths differ`.
  - `every mark carries a glyph and a text label so color is never the only distinction`.
  - `playbackPlan alternate interleaves before and after of the changed bar range, before first`.
  - `comparison is read-only`: `compareOpen(a, b)` does not touch `st.undo` or `st.dirty`.
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- compare` fails: module not found.
- [x] **Step 3: Implement `chooseLayout`, `marksFor`, `playbackPlan` in `app/src/history/compare.ts`; draw glyphs plus text in `render.ts` for the overlay layout; side-by-side renders two `ScoreView` instances (`app/src/view.ts`) with synchronized scroll.** Notation and tablature use the same `Change[]`. Prototype gate: record screenshots and a decision in the spec; fall back to side-by-side only if the overlay proves too complex.
- [x] **Step 4: Run test to verify it passes**: `pnpm --dir app test -- compare && pnpm --dir app exec vite build`. Playwright script: open demo song, edit bar 2, open Compare against the previous revision, assert a `[data-mark="~"]` element with text "changed" is present and `st.dirty` is unchanged.
- [x] **Step 5: Commit**: `git add app/src/history/compare.ts app/src/history/compare.test.ts app/src/render.ts app/src/main.ts && git commit -m "feat: compare view model with non-color markers"`

### Task 7: Apply changes with coherence check (Spec 005 "Incoming proposals", "Reverting")
**Files:** Create `app/src/history/apply.ts`, `app/src/history/apply.test.ts`
**Interfaces:** Consumes `Change`, `Song`, `voiceTicks`, `barTicks` from `app/src/model.ts`. Produces:
```ts
export type ApplyResult = { ok: true; song: Song; applied: string[] } | { ok: false; reason: "incoherent" | "dangling" | "stale"; change: string; detail: string };
export function applyChanges(base: Song, changes: Change[]): ApplyResult;   // pure, atomic
export function validateSong(song: Song): { code: "rhythm" | "dangling" | "structure"; at: Id }[];
```
- [x] **Step 1: Write the failing test**:
  - `applying diff(a,b) to a yields b` for fret edit, beat insertion, measure insertion, section rename.
  - `applying only the add of a note to a full voice fails with reason incoherent` and the base song is returned unchanged (`toBe`), Review Focus 2.
  - `applying a change whose target id is absent fails with reason dangling`.
  - `applying a change whose before value no longer matches the base fails with reason stale` (never relocates silently).
  - `validateSong reports rhythm when voiceTicks != barTicks for a closed bar`.
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- apply` fails: module not found.
- [x] **Step 3: Implement `applyChanges`, `validateSong` in `app/src/history/apply.ts`.** All-or-nothing: work on a copy, validate, return the new song only if `validateSong` is empty.
- [x] **Step 4: Run test to verify it passes**: `pnpm --dir app test -- apply`.
- [x] **Step 5: Commit**: `git add app/src/history/apply.ts app/src/history/apply.test.ts && git commit -m "feat: atomic application of semantic changes"`

### Task 8: Revert with dependency expansion (Spec 005 "Reverting")
**Files:** Create `app/src/history/revert.ts`, `app/src/history/revert.test.ts`
**Interfaces:** Consumes `diffSongs`, `groupChanges`, `applyChanges`, `RevisionLog.commit`. Produces:
```ts
export type Selection =
  | { kind: "composition" } | { kind: "section"; name: string } | { kind: "tracks"; tracks: number[] }
  | { kind: "bars"; from: number; to: number } | { kind: "change"; id: string };
export type RevertPlan = { ok: true; changes: Change[]; added: Change[]; song: Song } | { ok: false; reason: string; blockedBy: Change[] };
export function planRevert(current: Song, earlier: Song, sel: Selection): RevertPlan;
export function commitRevert(log: RevisionLog, plan: RevertPlan & { ok: true }, author: Author, at: number): Revision;
```
- [x] **Step 1: Write the failing test**:
  - `reverting a measure range restores earlier notes and adds a new revision; the earlier revisions still exist` (log length +1, no entry removed).
  - `restoring a note whose measure was later deleted expands to re-adding the measure and reports it in added` (visible expansion).
  - `restoring a change that would leave a voice with the wrong duration is rejected atomically` (`ok: false`, current song untouched, Review Focus 2).
  - `reverting one occurrence of a linked section reverts all linked occurrences or is refused, never one only` (Review Focus 1).
  - `a safety revision of kind "safety" is committed before the revert revision`.
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- revert` fails: module not found.
- [x] **Step 3: Implement `planRevert`, `commitRevert` in `app/src/history/revert.ts`.** Dependency expansion algorithm to be fixed by the dependency-expansion prototype named in the spec; this task implements the rule "add changes until `validateSong` is empty, bounded by the diff, else reject".
- [x] **Step 4: Run test to verify it passes**: `pnpm --dir app test -- revert`.
- [x] **Step 5: Commit**: `git add app/src/history/revert.ts app/src/history/revert.test.ts && git commit -m "feat: revert as a new revision with dependency expansion"`

### Task 9: Comments and discussion threads (Spec 005 "Comments and discussions")
**Files:** Create `app/src/history/comments.ts`, `app/src/history/comments.test.ts`; Modify `app/src/model.ts` (add `comments?: ThreadStore` to `Song`), `app/src/snapshot.ts` (copy comments), the export paths (`app/src/audio.ts` and any print or MIDI writer must ignore it)
**Interfaces:** Produces:
```ts
export type Anchor =
  | { kind: "note" | "beat" | "bar" | "track" | "section" | "change" | "revision"; target: Id; revision: Id }
  | { kind: "range"; from: Id; to: Id; revision: Id } | { kind: "composition"; revision: Id };
export interface Comment { id: Id; author: Author; at: number; text: string; parent?: Id; removed?: "author" | "owner" }
export interface Thread { id: Id; anchor: Anchor; comments: Comment[]; state: "open" | "resolved" | "reopened"; audit: AuditEntry[] }
export interface AuditEntry { at: number; author: Author; op: "edit" | "resolve" | "reopen" | "delete" | "tombstone"; comment?: Id }
export function addThread(s: ThreadStore, a: Anchor, c: Comment): Thread;
export function reply(t: Thread, c: Comment): void;
export function setState(t: Thread, st: "resolved" | "reopened", by: Author, at: number): void;
export function removeComment(t: Thread, id: Id, by: Author, at: number, owner: boolean): void;
export function anchorStatus(t: Thread, song: Song, currentRevision: Id): { found: boolean; removed: boolean; changedSince: Change[] };
export function stripForExport(song: Song): Song;
```
- [x] **Step 1: Write the failing test**:
  - `a thread anchored to a note id survives undo, redo and a paste of the same note` (Review Focus 4: the pasted copy gets a new id and carries no thread).
  - `deleting the anchored note keeps the thread and anchorStatus reports removed: true`.
  - `changed context is reported not relocated`: anchor revision older than current, note edited, `changedSince` has the replace change and the anchor target is unchanged.
  - `removing a parent comment keeps its replies`.
  - `owner removal leaves a tombstone audit entry; author removal leaves a delete entry`.
  - `resolve then reopen alternates state and appends audit entries in order`.
  - `stripForExport removes all threads` and the MIDI and score-print entry points receive the stripped song (`expect(exported.comments).toBeUndefined()`).
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- comments` fails: module not found.
- [x] **Step 3: Implement the functions above in `app/src/history/comments.ts`.** Threads live in the song and travel in snapshots, so an undo of a musical edit never deletes a comment (comments are not recorded in `st.undo`).
- [x] **Step 4: Run test to verify it passes**: `pnpm --dir app test -- comments`.
- [x] **Step 5: Commit**: `git add app/src/history/comments.ts app/src/history/comments.test.ts app/src/model.ts app/src/snapshot.ts && git commit -m "feat: anchored comment threads with audit and export exclusion"`

### Task 10: Roles, collaboration modes, and semantic authorization (Spec 005 "Whole-composition permissions", "Remote collaboration modes")
**Files:** Create `app/src/history/permissions.ts`, `app/src/history/permissions.test.ts`
**Interfaces:** Produces:
```ts
export type Role = "view" | "comment" | "edit" | "owner";
export type Mode = "review-required" | "direct";
export type Action = "comment" | "propose" | "publish-primary" | "integrate-proposal" | "close-proposal" | "moderate";
export interface Policy { mode: Mode; reviewers: string[] }
export function authorize(role: Role, who: string, action: Action, policy: Policy): { ok: true } | { ok: false; why: string };
export interface Enforcement { serverSide: boolean; note?: string }
export function enforcementFor(remote: { kind: "guided"; provider: string } | { kind: "arbitrary" }): Enforcement;
export function validateIncoming(pkg: { changes: Change[]; comments: boolean }, role: Role): { ok: boolean; why?: string };
```
- [x] **Step 1: Write the failing test**:
  - `comment role may comment but not propose or publish-primary`; `validateIncoming` rejects a package with musical changes from a comment role even when repository-valid.
  - `review-required: edit role may propose, only owner or listed reviewers may integrate-proposal`.
  - `direct: edit role may publish-primary`.
  - `view role may do nothing but read`.
  - `enforcementFor arbitrary remote reports serverSide false with the limitation text`.
  - `no Role value or Action refers to a section or track` (type-level: `Role` has exactly four members).
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- permissions` fails: module not found.
- [x] **Step 3: Implement `authorize`, `enforcementFor`, `validateIncoming` in `app/src/history/permissions.ts`.**
- [x] **Step 4: Run test to verify it passes**: `pnpm --dir app test -- permissions`.
- [x] **Step 5: Commit**: `git add app/src/history/permissions.ts app/src/history/permissions.test.ts && git commit -m "feat: whole-composition roles and collaboration modes"`

### Task 11: `.scorec` package format and validation (Spec 005 "Portable change packages")
**Files:** Create `crates/changes/Cargo.toml`, `crates/changes/src/lib.rs`, `crates/changes/src/package.rs`, `crates/changes/tests/package.rs`, `app/src/history/package.ts`, `app/src/history/package.test.ts`; Modify workspace `Cargo.toml` (add member)
**Interfaces:** Produces (Rust):
```rust
pub struct Limits { pub max_bytes: u64, pub max_entries: usize, pub max_uncompressed: u64, pub max_changes: usize }
pub struct Package { pub identity: String, pub base: Base, pub revisions: Vec<RevisionRef>, pub changes: Vec<serde_json::Value>, pub comments: Vec<serde_json::Value>, pub author: Declared, pub context: serde_json::Value }
pub enum Base { Revision(String), Fingerprint(String) }
pub enum PackageError { TooLarge, TooManyEntries, UnknownOperation(String), DanglingReference(String), ForbiddenEntry(String), Malformed(String) }
pub fn read_package(bytes: &[u8], limits: &Limits) -> Result<Package, PackageError>;
pub fn write_package(p: &Package) -> Vec<u8>;
```
TypeScript produces `buildPackage(base: Song, revisions: Revision[], comments: Thread[], author: Author): ScorecPackage`, `minimumContext(base: Song, after: Song, changes: Change[]): Song` (only touched scopes plus tempo and structural context), `fingerprint(song: Song): string` (SHA-256 of canonical JSON).
- [x] **Step 1: Write the failing test**:
  - Rust `rejects_zip_bomb`: 1 KiB zip declaring 10 GiB uncompressed returns `TooLarge` before decompressing (Review Focus 3).
  - Rust `rejects_unknown_operation` returns `UnknownOperation("exec")`.
  - Rust `rejects_dangling_reference`: a change targeting an id present in neither `context` nor package returns `DanglingReference`.
  - Rust `rejects_entries_that_look_like_repository_config`: entries named `.git/config`, `.gitattributes`, `hooks/pre-commit` return `ForbiddenEntry`.
  - Rust `roundtrip_write_read_is_identity`.
  - TS `package carries enough context to compare and play every touched bar offline`: `minimumContext` contains all bars in `changes` plus the tempo and meter of each, and `applyChanges(context, changes)` succeeds without the full base.
  - TS `package spanning three consecutive revisions is one proposal` (`revisions.length === 3`, `changes` equal `diffSongs(first.parent, last)`).
  - TS `size is recorded, not asserted`: a 200-revision fixture logs `bytes` to the test output for the package-size evidence the spec requires; no threshold exists in the spec.
- [x] **Step 2: Run test to verify it fails**: `cd crates/changes && cargo test` fails: package `sashimi-changes` not found; `pnpm --dir app test -- package` fails: module not found.
- [x] **Step 3: Implement `read_package`, `write_package` in `crates/changes/src/package.rs` (zip plus JSON entries, canonical key order, deny everything not in an allowlist); `buildPackage`, `minimumContext`, `fingerprint` in `app/src/history/package.ts`; expose `read_package` and `write_package` as Tauri commands in `app/src-tauri`.** Nothing in a package is ever evaluated or used as a path.
- [x] **Step 4: Run test to verify it passes**: `cd crates/changes && cargo test`; `pnpm --dir app test -- package`.
- [x] **Step 5: Commit**: `git add crates/changes Cargo.toml app/src/history/package.ts app/src/history/package.test.ts app/src-tauri && git commit -m "feat: scorec change package format with bounded validation"`

### Task 12: Incoming proposals and partial review (Spec 005 "Incoming proposals")
**Files:** Create `app/src/history/proposals.ts`, `app/src/history/proposals.test.ts`
**Interfaces:** Consumes `ScorecPackage`, `groupChanges`, `applyChanges`, `RevisionLog`, `authorize`. Produces:
```ts
export type Decision = "accepted" | "rejected" | "undecided";
export interface Proposal { id: Id; pkg: ScorecPackage; decisions: Map<string, Decision>; notes: Map<string, string>; closed: boolean; replies: ScorecPackage[] }
export function openProposal(pkg: ScorecPackage, local: Song): { proposal: Proposal } | { refused: string };
export function decide(p: Proposal, ids: string[], d: Decision, note?: string): void;
export function previewAccepted(p: Proposal, local: Song): ApplyResult;
export function applyAccepted(p: Proposal, local: Song, log: RevisionLog, author: Author, at: number): { revision: Revision; proposal: Proposal } | { error: string };
export function closeProposal(p: Proposal, by: Author): void;
export function buildReply(p: Proposal, author: Author): ScorecPackage;
export function pending(ps: Proposal[]): number;
```
- [x] **Step 1: Write the failing test**:
  - `accept all applies every change in exactly one revision` (log length +1 plus one safety revision, neither counted as a technical commit).
  - `partial accept applies only accepted groups; rejected and undecided stay with the proposal and the proposal stays open`.
  - `proposal closes automatically when every change is decided and not before`; `closeProposal` closes with undecided left.
  - `preview precedes application`: `applyAccepted` without prior `previewAccepted` returns `error` (the UI passes the previewed `ApplyResult`).
  - `an accepted subset that breaks rhythm is refused whole and the local song is unchanged` (Review Focus 2).
  - `buildReply carries decisions, notes and the resulting revision and no full score`.
  - `openProposal on a different composition identity is refused`; `on a diverged base opens semantic comparison, and unmappable changes are refused as stale`.
  - `pending counts open proposals for the discreet indicator`.
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- proposals` fails: module not found.
- [x] **Step 3: Implement the functions above in `app/src/history/proposals.ts`.**
- [x] **Step 4: Run test to verify it passes**: `pnpm --dir app test -- proposals`.
- [x] **Step 5: Commit**: `git add app/src/history/proposals.ts app/src/history/proposals.test.ts && git commit -m "feat: incoming proposals with partial review and reply"`

### Task 13: Semantic conflicts and trust (Spec 005 "Semantic conflicts", "Attribution and trust")
**Files:** Create `app/src/history/conflicts.ts`, `app/src/history/conflicts.test.ts`, `app/src/history/trust.ts`, `app/src/history/trust.test.ts`; Create `crates/changes/src/sign.rs`, `crates/changes/tests/sign.rs`
**Interfaces:** Produces:
```ts
export type ConflictKind = "property" | "structure" | "section-move" | "delete-vs-edit" | "tempo" | "meter" | "repeat" | "ending";
export interface Conflict { id: string; kind: ConflictKind; target: Id; sides: { author: Author; change: Change }[] }
export type Resolution = { pick: number } | { manual: Change[] } | { defer: true };
export function findConflicts(local: Change[], incoming: Change[]): Conflict[];
export function resolve(c: Conflict, r: Resolution): Change[];
export type Trust = "remote-verified" | "signed-known" | "declared";
export function trustOf(pkg: ScorecPackage, known: KnownIdentity[], remoteIdentity?: string): { level: Trust; label: string };
```
```rust
pub fn sign(package_digest: &[u8; 32], key: &SigningKey) -> Signature;
pub fn verify(package_digest: &[u8; 32], sig: &Signature, known: &[VerifyingKey]) -> Option<usize>;
```
- [x] **Step 1: Write the failing test**:
  - TS: `two edits to the same note field are a property conflict`; `delete of a note and edit of the same note is delete-vs-edit`; `two moves of one section are section-move`; `tempo change on the same bar by both sides is tempo`; `edits to different notes are not conflicts`.
  - TS: `defer leaves the conflict open and applies nothing for it`; `manual result is validated through applyChanges`.
  - TS: `trustOf returns declared for an unsigned package, signed-known when the signature matches a local identity, remote-verified when the remote identity equals the author`; the label strings contain none of "hash", "key", "commit".
  - Rust: `sign_verify_roundtrip`, `tampered_digest_fails`, `unknown_key_returns_none`; `key_material_never_serialized`: serializing a `Package` never contains private key bytes.
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- conflicts trust` and `cd crates/changes && cargo test sign` fail: modules not found.
- [x] **Step 3: Implement `findConflicts`, `resolve`, `trustOf` and `sign`, `verify` (ed25519; private key read from the OS secure store through a Tauri command, never written to a project file).** Signing-key lifecycle (creation, rotation, revocation) is the signing prototype named in the spec; this task covers sign and verify only.
- [x] **Step 4: Run test to verify it passes**: `pnpm --dir app test -- conflicts trust`; `cd crates/changes && cargo test sign`.
- [x] **Step 5: Commit**: `git add app/src/history/conflicts.ts app/src/history/conflicts.test.ts app/src/history/trust.ts app/src/history/trust.test.ts crates/changes && git commit -m "feat: semantic conflicts and package trust levels"`

### Task 14: History and Changes received panels (Spec 005 "Revision history", "Incoming proposals", "Guiding usability principle")
**Evidence (delivered part):** review tab and session list in `app/src/main.ts` (`TABS`, `ol.hist`), commit 8d14eae; the placeholder "Commenti e proposte ricevute non sono ancora disponibili" marks the missing part.
**Files:** Create `app/src/history/panels.ts`, `app/src/history/panels.test.ts`, `app/src/history/strings.ts`; Modify `app/src/main.ts`, `app/src/style.css`
**Interfaces:** Consumes `RevisionLog`, `Proposal`, `pending`, `Thread`. Produces `historyView(log: RevisionLog, filter: Filter): HistoryRow[]`, `receivedView(ps: Proposal[]): ReceivedRow[]`, `indicator(ps: Proposal[]): { count: number; text: string }`, `T: Record<TermKey, string>` where `TermKey` includes `sendChanges`, `changesReceived`, `compare`, `accept`, `reject`, `reply`, `returnToVersion`.
- [x] **Step 1 (delivered): session list in the Review tab**
- [x] **Step 1b: Write the failing test**:
  - `historyView hides kinds "technical" and shows named revisions first with title and star when important`.
  - `a row shows author, date, duration when known, sections, tracks, ranges and the summary`.
  - `receivedView lists proposals, packages, review discussions and unresolved conflicts separately from history`.
  - `indicator returns count 0 and empty text when nothing pending, otherwise "2 proposals waiting" with no modal`.
  - `no user-visible string in strings.ts contains commit, hash, branch, rebase, merge, ours, theirs, head` (regex over `Object.values(T)`).
  - `the comparison buttons Before, After and Alternating play the result of playbackPlan through the Player` (wires the delivered `playbackPlan` of Task 6, which has no caller yet).
  - `package-open flow: choosing a .scorec shows Compare before Accept is enabled` (Playwright: open fixture `.scorec`, assert "Accept" button disabled until the preview is shown).
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- panels` fails: module not found.
- [x] **Step 3: Implement `historyView`, `receivedView`, `indicator`, `T` and mount them in the review tab of `main.ts` with sub-tabs History, Changes received, Comments.** Wire the clean-close hook that calls `RevisionLog.commit(..., "auto", ...)` once per editing session. Information-architecture prototype must be tried with a non-technical musician before the layout is fixed; this task only builds the prototype shell.
- [x] **Step 4: Run test to verify it passes**: `pnpm --dir app test -- panels && pnpm --dir app exec tsc --noEmit && pnpm --dir app exec vite build`.
- [x] **Step 5: Commit**: `git add app/src/history/panels.ts app/src/history/panels.test.ts app/src/history/strings.ts app/src/main.ts app/src/style.css && git commit -m "feat: history and changes received panels"`

### Task 15: Unversioned compositions (Spec 005 "Unversioned compositions")
**Files:** Create `app/src/history/unversioned.ts`, `app/src/history/unversioned.test.ts`
**Interfaces:** Consumes `fingerprint`, `applyAccepted`, `Thread.audit`. Produces:
```ts
export function compareByFingerprint(local: Song, pkg: ScorecPackage): "same-base" | "diverged" | "unrelated";
export function applyUnversioned(p: Proposal, local: Song, recovery: RecoveryStore): ApplyResult;   // writes recovery first
export interface RecoveryStore { protect(song: Song, reason: string): string }
export function discussionAudit(song: Song): AuditEntry[];
export function purgeDiscussion(song: Song, confirmation: { understandsAuditLoss: true }): Song;
export function offersVersioning(song: Song): boolean;   // never enables it
```
- [x] **Step 1: Write the failing test**:
  - `application writes protected recovery data before the song changes` (recovery spy called first; if it throws the song is unchanged).
  - `application remains undoable in the session` (`st.undo` grows by one).
  - `audit contains comment edits, resolutions, reopenings and tombstones in order and survives a cleanup pass`.
  - `purgeDiscussion without the explicit confirmation object is a type error and at runtime throws`; with it, threads and their audit are gone and musical content is untouched.
  - `offersVersioning is true for an unversioned song and calling it never changes song versioning state`.
  - `restoring a historical revision is unavailable: planRevert on an unversioned song returns ok: false`.
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- unversioned` fails: module not found.
- [x] **Step 3: Implement the functions above in `app/src/history/unversioned.ts`.**
- [x] **Step 4: Run test to verify it passes**: `pnpm --dir app test -- unversioned`.
- [x] **Step 5: Commit**: `git add app/src/history/unversioned.ts app/src/history/unversioned.test.ts && git commit -m "feat: review and discussion audit for unversioned compositions"`

### Task 16: Revision store, hidden technical commits, pruning guard (Spec 005 "Storage and integrity"; Spec 003 container)
**Files:** Create `crates/changes/src/store.rs`, `crates/changes/tests/store.rs`
**Interfaces:** Consumes the container and Git layout from the Spec 003 plan (not yet planned in this repo; until it lands, the store runs over a temporary bare repository). Produces:
```rust
pub enum Category { Musical, Technical }
pub struct StoredRevision { pub id: String, pub category: Category, pub author: String, pub at: i64 }
pub fn commit_musical(repo: &Path, song_json: &[u8], rev: &RevisionMeta) -> Result<String, StoreError>;
pub fn commit_technical(repo: &Path, kind: TechnicalKind, author: &str, payload: &[u8]) -> Result<String, StoreError>;   // comment-only, review decision, proposal state
pub fn musical_history(repo: &Path) -> Vec<StoredRevision>;      // Category::Musical only
pub fn prunable(repo: &Path, keep_musical: usize, protected: &Protected) -> Vec<String>;
pub struct Protected { pub unpushed: Vec<String>, pub pending_proposals: Vec<String>, pub unresolved_conflicts: Vec<String>, pub named_without_remote: Vec<String>, pub merge_bases: Vec<String> }
```
- [x] **Step 1: Write the failing test**:
  - `technical_commits_are_hidden_from_musical_history`.
  - `technical_commits_do_not_consume_the_safety_window`: 4 musical plus 10 technical, `prunable(keep_musical = 5)` returns nothing.
  - `prunable_never_returns_protected_ids` for each of the five protected classes.
  - `commit_is_atomic`: a failure injected after tree write leaves no ref update and `musical_history` unchanged.
  - `identical_state_does_not_create_a_second_musical_revision`.
- [x] **Step 2: Run test to verify it fails**: `cd crates/changes && cargo test store` fails: unresolved module `store`.
- [x] **Step 3: Implement the functions above in `crates/changes/src/store.rs` over the `gix` crate; technical commits carry a trailer marking category and are written to a separate ref namespace so they are pushed normally yet filtered from musical history.**
- [x] **Step 4: Run test to verify it passes**: `cd crates/changes && cargo test store`.
- [x] **Step 5: Commit**: `git add crates/changes && git commit -m "feat: revision store with hidden technical commits and pruning guard"`

### Task 16b: Keep the history in the `.score` (Spec 005 "Revision history"; Spec 003 "versioned" documents)
**Files:** Modify `crates/formats/src/history.rs`, `native.rs`, `lib.rs`, `app/src-tauri/src/lib.rs`, `app/src/history/revisions.ts`, `session.ts`, `lifecycle.ts`, `unversioned.ts`, `reviewPanel.ts`, `app/src/savefile.ts`, `open.ts`, `newscore.ts`; create `crates/formats/tests/persist.rs`, `app/src/history/persist.ts`, `keep.ts` and their tests, `app/e2e/history.mjs`
**Interfaces:** Consumes the store of Task 16 and the in-memory `RevisionLog` of Task 3. Produces:
```rust
pub struct Incoming { pub id: Option<String>, pub kind: KindName, pub name: Option<String>, /* description, important, offline_pinned, session_ms, email */ pub author: String, pub at: i64, pub state: String }
impl History { pub fn sync_with(&mut self, incoming: &[Incoming], secs: u64) -> Result<Vec<Option<RevisionId>>>; pub fn export(&self) -> Result<Vec<Exported>>; }
pub fn save_score_versioned(dest, identity, current, opaque, expected, incoming: &[Incoming]) -> Result<(Saved, Vec<Option<String>>), WriteError>;
pub fn save_history(dest, incoming: &[Incoming], expected) -> Result<(Fingerprint, Vec<Option<String>>), WriteError>;
```
```ts
class RevisionLog { restore(items: StoredRevision[]): void; drop(ids: Id[]): void }
class Session { versioned: boolean; enableVersioning(): void; begin(song, author, at, stored?: StoredRevision[]): void }
function persistHistory(io?): Promise<boolean>;  function closeAndKeep(io?): Promise<void>;
```
- [x] **Step 1: Write the failing tests**: Rust `persist.rs` (revisions added in order, known application id keeps its git id, equal state makes nothing unless Named, technical kind refused, atomic on failure, labels too long refused, window applied on save, history-only write keeps music, identity and fingerprint, a new document cannot replace a file with history, `read()` gives the history); TypeScript `restore` and `drop`, `incomingOf` and `storedOf`, `persistHistory` and `closeAndKeep`, `runSave` sending and dropping, `load` with and without history, the History panel switch.
- [x] **Step 2: Run them to verify they fail** (module and method missing).
- [x] **Step 3: Implement**: the application id of a revision is stored in the entry (`app_id`) so comment anchors do not change; a save of a versioned document sends the whole log, the container adds the new revisions, updates labels and applies the four-revision window, and answers per revision with its stored id or `None`; the log drops the `None` ones. A history-only write serves clean close, replacing the document and "Name version". The switch "Keep the history of this composition" is the only way a document becomes versioned.
- [x] **Step 4: Run all tests, mutation checks, the six e2e scripts and `cargo check` of `app/src-tauri`.**
- [x] **Step 5: Commit**: `git add -A && git commit -m "feat: keep the revision history in the .score"`

### Task 17: Remote integration, divergence, and Keep my version (Spec 005 "Remote collaboration modes")
**Files:** Modify `crates/formats/src/history.rs` (`pack_of`, `STATE_FILE`) and `crates/changes/src/lib.rs`; create `crates/changes/src/remote.rs`, `crates/changes/tests/remote.rs`, `app/src/history/remote.ts`, `app/src/history/remote.test.ts`
**Interfaces:** Consumes `commit_musical`, `commit_technical`, `authorize`, `planRevert`. Produces:
```rust
pub fn fetch(repo: &Path, remote: &str) -> Result<FetchOutcome, RemoteError>;   // never touches the open composition
pub fn publish_proposal(repo: &Path, remote: &str, rev: &str) -> Result<(), RemoteError>;
pub fn publish_primary(repo: &Path, remote: &str, rev: &str) -> Result<(), RemoteError>;   // verifies remote ref resolves to rev
```
```ts
export function keepMyVersion(local: Song, fetchedPrimary: Song, log: RevisionLog): { preview: RevertPlan };
export function confirmKeepMyVersion(preview: RevertPlan & { ok: true }, log: RevisionLog, author: Author, at: number): Revision;
export function divergence(local: Id | null, primary: Id): "in-sync" | "divergent";
```
- [x] **Step 1: Write the failing test**:
  - Rust `fetch_does_not_modify_working_state`: file bytes of the composition identical before and after.
  - Rust `publish_primary_reports_success_only_when_remote_ref_matches` (a remote that silently refuses returns `Err`).
  - Rust `comment_role_push_to_primary_is_refused_by_semantic_check_even_when_repo_accepts`.
  - TS `keepMyVersion returns a preview and creates no revision until confirm`; `confirmKeepMyVersion appends a new inverse revision and removes nothing`.
  - TS `leaving local unchanged marks divergent until reconciled`.
  - TS `reject is unavailable for a change already in the primary state`: `authorize(..., "reject")` for an integrated change returns the Keep my version hint.
- [x] **Step 2: Run test to verify it fails**: `cd crates/changes && cargo test remote`; `pnpm --dir app test -- remote` fail: modules not found.
- [x] **Step 3: Implement the functions above in `crates/changes/src/remote.rs` and `app/src/history/remote.ts`; guided provider setup (protected primary reference, separate proposal and comment paths) is a follow-up behind the same interface and is not built here.** Credentials come from the OS secure store through Tauri, never from project files.
- [x] **Step 4: Run test to verify it passes**: `cd crates/changes && cargo test remote`; `pnpm --dir app test -- remote`.
- [x] **Step 5: Commit**: `git add crates/changes app/src/history/remote.ts app/src/history/remote.test.ts && git commit -m "feat: remote integration with keep my version"`

## Open points carried from the spec

- Overlay versus side-by-side: Task 6 builds both; the spec allows falling back to side-by-side only.
- Dependency expansion rules (Task 8), signing-key lifecycle (Task 13), and package size budget (Task 11) are evidence-driven; this plan implements the minimum rule and records measurements.
- Task 17 stops at the interface: a real Git or shared-folder transport, the OS credential store, the guided provider setup and the panel that fetches and offers Keep my version are follow-ups behind `Remote`.
- Spec 003 container and safety-window mechanics landed with plan 003; Tasks 5, 15 and 16 consume them (see Realignment, rule 5).
