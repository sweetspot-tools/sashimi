# Editing Operations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the prototype one typed-selection command layer whose deletion, paste, structural, section and freeze operations are atomic, undoable and predictable, as Spec 002 defines.
**Architecture:** Pure functions over the in-memory `Song` live in new modules (`selection.ts`, `ops.ts`, `engine.ts`, and `clipboard.ts` extended). The existing `edit()` in `app/src/state.ts` stays the single atomic/undo wrapper and gains a revision counter, frozen-section rejection and selection-aware undo. Commands in `app/src/commands.ts` only call these functions, so toolbar, menu, keyboard and search share the same semantics.
**Tech Stack:** TypeScript (vanilla, Vitest via `pnpm --dir app test`), Tauri 2 prototype, Playwright script for the keyboard-reachability check. No Rust change: the Rust core of Spec 001 does not exist yet, so this plan targets the TypeScript model.
**Spec:** docs/specs/002-editing-operations.md

## Global Constraints
- "Editing must never infer a destructive structural action merely because selected content happens to fill a measure." (Intent)
- "Completeness never promotes selection implicitly." (Selection escalation)
- "any automatic selection expansion is shown before the command executes." (Partial intersections)
- "Sashimi does not invent a new attack after the removed range" (Partial intersections)
- "Direct entry never shifts another track or creates a structural measure." (Caret and direct tablature entry)
- "`Delete beat` ... never pulls content across a measure boundary" (Deletion hierarchy)
- "Clear and structural delete are never aliases for one another." (Deletion hierarchy)
- "paste never applies only a convenient subset" (Destination mapping)
- "concert pitch has priority" between incompatible tablature instruments or tunings (Destination mapping)
- "Content is never automatically redistributed into following measures." (Paste without a selection)
- "If too few destination measures exist, the whole operation fails without partial paste" (Paste without a selection)
- "A structural measure block cannot cross a global song-section boundary." (Structural measure insertion)
- "Every command is prepared against an exact score revision." A stale command is rejected without mutation. (Command engine)
- "One user command produces one atomic undo record unless it explicitly opens a reviewed batch operation." (Atomicity, undo, and diagnostics)
- "An attempt to change a frozen definition is rejected before mutation" with a diagnostic that offers the explicit unfreeze command. (Global section operations)
- "Preview must not become a compulsory dialog for every keyboard-driven command." (Safety and preview policy)
- "No dialog may trap keyboard focus" (Keyboard-first requirement)

## Review Focus
1. Paste still spills into the next measure and appends bars (`paste()` and `putSlice` grow in `app/src/state.ts`, `app/src/clipboard.ts`); pinned by Task 11 and Task 13.
2. `copyAll` infers `whole` from completeness (`a.beat === 0 && z.beat >= ...`), so a full measure of content pastes as a structural block that overwrites time signatures; pinned by Task 9.
3. `Delete` on a selection removes the beats and pulls later content back (`removeSelected`), aliasing clear and delete; pinned by Task 8.
4. Clearing the source of a tie leaves an orphan `tie: true` on the next note, including across a barline; pinned by Task 6.
5. A frozen section edited through a linked twin, or one frozen block changed by a propagated edit, slips past the check; pinned by Task 22.

## Status
This table is the state when the plan was written. All 27 tasks are now done; see the commits and the Evidence lines.

Prototype model: one shared measure grid (`Song.bars`) for all tracks, so there is exactly one structure group; track scope "group" equals "all". Selection is `st.anchor` plus `st.cur` (a beat range in the current track and voice).

| Spec area | State | Evidence |
| --- | --- | --- |
| Direct entry (replace fret, add note) | done | `state.ts:setFret`, `typeFret` |
| Entry-step caret advance | not started | `setFret` leaves the caret on the beat |
| Command engine, revision, stale, impact policy | not started | `edit()` has no revision or impact |
| Typed selection, track scope, escalation | not started | `selection()` returns beats only |
| Atomic groups, crossing notes, ties | not started | `removeSelected` ignores `tup` groups and ties |
| Deletion hierarchy | partial | `removeNote`, `deleteBeats`, `deleteBar` exist; no clear-beat/clear-selection/clear-measure |
| Clipboard payload types | partial | `st.clip` (one track), `st.clipAll`/`Slice` (all tracks), `whole` by completeness |
| Destination mapping | partial | `adapt()` handles keys/drums only; fretted tunings keep literal strings |
| Insert / replace paste | not started | `paste()` overwrites and spills; `putSlice` overlays and grows |
| Structural block, construct expansion | not started | `insertBar`, `addBar` insert empty bars only |
| Section move, duplicate, variation, detach, delete | done | `state.ts:moveSection`, `addSection`, `detachSection`, `removeSection` |
| Swap sections, freeze/unfreeze | not started | no symbol in `app/src` |
| Linked propagation | partial | `sections.ts:propagate` works, but `lockedChange` blocks edits made through non-original occurrences |
| Edit only this occurrence | partial | full detach compound in `edit()`; no per-track detach |
| Undo | partial | `edit()` one record per command; selection not restored |
| Keyboard-first | partial | `main.ts` keydown + `commands.ts` keys, Ctrl+K search; section commands have no keys |

---

### Task 1: Test fixtures and characterization of delivered behavior
**Evidence:** commit 38655a0
**Files:** Create `app/src/fixtures.ts`, `app/src/state.test.ts`. `state.ts` is importable in Node because its only `localStorage` use is inside `try`.
**Interfaces:** Produces `bt(d: Duration, notes?: string, extra?: Partial<Beat>): Beat` ("6/0 5/2" = string/fret, 1-based string like `model.ts:b`), `songOf(tracks: Beat[][][][]): Song` (`[track][bar][voice][beat]`, 4/4 electric tracks), `ticks(v: Beat[]): number`.
- [x] **Step 1: Write the failing tests** in `state.test.ts`: `setFret replaces the fret on the occupied string` (beat "6/0", `setFret(3, 5)` gives `[{s:5,f:3}]`); `setFret on another string adds a simultaneous note` (notes length 2, sorted by `s` descending); `deleteBar removes the bar in every track` (2 tracks, 4 bars, bars.length 3 and both `tracks[i].bars.length` 3); `deleteBeats closes the gap inside the bar only` (bar0 `[q q q q]`, bar1 `[q q q q]`, delete beat 1: bar0 has 3 beats, bar1 still 4); `moveSection`, `addSection(i, to, false)` (second occurrence shares `link`), `addSection(i, to, true)` (new name, no `link`), `detachSection`, `removeSection` each leave one undo record (`st.undo.length` grows by 1).
- [x] **Step 2: Run** `pnpm --dir app test state.test.ts`; expected FAIL: `Cannot find module './fixtures'`.
- [x] **Step 3: Implement** `bt`, `songOf`, `ticks` in `app/src/fixtures.ts`; reset `st.song`, `st.undo`, `st.cur` in a `beforeEach`.
- [x] **Step 4: Run** the same command; expected PASS (the behavior already exists).
- [x] **Step 5: Commit** `git add app/src/fixtures.ts app/src/state.test.ts`; `test: characterize editing operations and add fixtures`.

### Task 2: Direct tablature entry
**Evidence:** `app/src/state.ts:setFret`, `typeFret` (replace fret on the occupied string, push a new note on another string, pitch derived by `model.ts:midiOf`), commit 8d14eae; tests in Task 1. Spec: Caret and direct tablature entry.
- [x] **Step 1: Write the failing test** (Task 1 tests `setFret ...`)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `setFret(f: number, s?: number)` in `app/src/state.ts`**
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (8d14eae)

### Task 3: Entry step caret advance
**Evidence:** commit f8b6ed5
**Files:** Modify `app/src/state.ts`, `app/src/main.ts`. Test `app/src/state.test.ts`. Spec: Caret and direct tablature entry.
**Interfaces:** Consumes `setFret`. Produces `prefs.entryStep: "stay" | "next"` (default `"stay"`, keeps current behavior) and `advanceAfterEntry()`; the caret keeps `cur.s` and `cur.voice`.
- [x] **Step 1: Write the failing test** `with entryStep next the caret moves to the following beat on the same string`: bar `[q q]`, `cur = {bar:0, beat:0, s:5}`, `setFret(3)`; expect `st.cur.beat === 1`, `st.cur.s === 5`, `st.cur.voice === 0`, `st.song.bars.length` unchanged. Second test `entry on the last beat of a full bar never creates a bar`: full bar, `setFret` on the last beat keeps `bars.length`.
- [x] **Step 2: Run** `pnpm --dir app test state.test.ts`; expected FAIL: `expected 0 to be 1`.
- [x] **Step 3: Implement `advanceAfterEntry(): void` in `app/src/state.ts`**, called at the end of `setFret` when `prefs.entryStep === "next"`; it must not call `addBar` (unlike `moveBeat`). Add a command `entryStep` in `commands.ts` group "Modifica" to toggle the preference.
- [x] **Step 4: Run** the same command; expected PASS.
- [x] **Step 5: Commit** `git add app/src/state.ts app/src/state.test.ts app/src/commands.ts`; `feat: configurable caret advance after tablature entry`.

### Task 4: Command engine, revision and central impact policy
**Evidence:** commit a748015
**Files:** Create `app/src/engine.ts`, `app/src/engine.test.ts`. Modify `app/src/state.ts` (`st.rev`). Spec: Command engine; Safety and preview policy.
**Interfaces:** Produces
`interface Diagnostic { code: string; bar?: number; track?: number; message: string }`,
`type OpResult = { ok: true; caret?: Pos; diagnostics: Diagnostic[] } | { ok: false; stale?: true; diagnostics: Diagnostic[] }`,
`interface Impact { tracks: number[]; occurrences: number; globalEvents: boolean; syncAnchors: boolean; implicitDetach: boolean; discards: boolean; lossy: boolean }`,
`interface Visible { tracks: number[]; occurrencesShown: boolean }`,
`interface Prepared { rev: number; impact: Impact; fingerprint: string; run(song: Song): OpResult }`,
`requiresPreview(i: Impact, v: Visible): boolean`, `execute(p: Prepared, now: { rev: number; song: Song }): OpResult`, `reprepare(old: Prepared, fresh: Prepared): "same" | "needs-preview"`.
- [x] **Step 1: Write the failing tests**: `rejects a command prepared for an older revision without mutation` (`rev` 3 vs 4, song deep-equal before and after, `{ok:false, stale:true}`); `reprepare accepts identical fingerprint and impact`; `reprepare demands a preview when impact.occurrences changed 1 to 3`; `requiresPreview is true for a track outside Visible.tracks`; `... false for an ordinary visible single-track edit` (all flags false); `... true for each of globalEvents, syncAnchors, implicitDetach, discards, lossy`; `an interface cannot bypass`: no parameter lowers a mandatory result.
- [x] **Step 2: Run** `pnpm --dir app test engine.test.ts`; expected FAIL: `Cannot find module './engine'`.
- [x] **Step 3: Implement** the signatures above in `app/src/engine.ts`; add `st.rev: number`, incremented in `edit()` and `swap()` on every document change; add `runPrepared(p: Prepared): void` in `state.ts` that calls `execute` then `edit(label, ...)`.
- [x] **Step 4: Run** the same command; expected PASS, plus `pnpm --dir app exec tsc --noEmit`.
- [x] **Step 5: Commit** `git add app/src/engine.ts app/src/engine.test.ts app/src/state.ts`; `feat: command engine with revisions and impact policy`.

### Task 5: Typed selection and track scope
**Evidence:** commit 6a93b7b
**Files:** Create `app/src/selection.ts`, `app/src/selection.test.ts`. Modify `app/src/state.ts` (`selection()` stays as the beat list; add `typedSelection()`). Spec: Selection model (musical level, time extent, track scope, escalation).
**Interfaces:** Produces `type Level = "note" | "beat" | "voice" | "track-measure" | "range" | "measure" | "section" | "track" | "group" | "score"`, `interface Time { bar: number; tick: number }`, `type TrackScope = { kind: "current" } | { kind: "tracks"; tracks: number[] } | { kind: "group" } | { kind: "all" }`, `interface Selection { level: Level; from: Time; to: Time; scope: TrackScope }`, `resolveScope(song: Song, scope: TrackScope, current: number): number[]`, `escalate(sel: Selection): Selection`, `reduce(sel: Selection): Selection`, `selectStructuralMeasure(from: number, to: number, scope: TrackScope): Selection`.
- [x] **Step 1: Write the failing tests**: `resolveScope`: current gives `[1]` for current 1; tracks `[0,2]` stays; group and all give `[0..n-1]` (single group in the prototype). `selecting every beat of a bar stays level "range"` (4 quarters, `from {0,0}` to `{0,80640}`, level `"range"`). `escalate never returns "measure"` over 10 repeated calls from `"note"`. `selectStructuralMeasure(2,2).level === "measure"`. `reduce(escalate(x))` returns `x.level` for note to track-measure. Same range under scope `current` and `all` has equal `from` and `to`.
- [x] **Step 2: Run** `pnpm --dir app test selection.test.ts`; expected FAIL: module not found.
- [x] **Step 3: Implement** the signatures in `selection.ts`; `typedSelection(): Selection` in `state.ts` derives level `"note"` (no anchor, a note under the caret), `"beat"` or `"range"` from `st.cur`/`st.anchor` and never `"measure"`. Add commands `selExpand` and `selReduce` and `selStructural` ("Seleziona battuta strutturale") in `commands.ts`; existing `selectBar` keeps meaning "range".
- [x] **Step 4: Run** the same command; expected PASS.
- [x] **Step 5: Commit** `git add app/src/selection.ts app/src/selection.test.ts app/src/state.ts app/src/commands.ts`; `feat: typed selections with explicit structural level`.

### Task 6: Atomic groups, crossing notes and ties
**Evidence:** commit 10af606
**Files:** Modify `app/src/selection.ts`, `app/src/ops.ts` (create), tests in `app/src/ops.test.ts`. Spec: Partial intersections.
**Interfaces:** Consumes `Selection`, `Time`. Produces `expandAtomic(song: Song, track: number, sel: Selection): { sel: Selection; expanded: boolean }` and `clearRange(song: Song, tracks: number[], from: Time, to: Time): OpResult`. A tuplet group is a run of consecutive beats with equal `tup`, chunked into groups of `tup[0]` beats (the prototype has no group identity: see ambiguity in the final notes); a grace note is a property of its own beat, so it is atomic by construction.
- [x] **Step 1: Write the failing tests**: `partial selection of a triplet expands to all three beats` (bar `[q, e3, e3, e3, h]`, select only the middle e3: `expanded === true`, range covers ticks 20160..40320); `a selection on whole quarters is not expanded`; `a note starting before the range is shortened` (bar `[h(6/0), h]`, `clearRange` ticks 20160..40320 gives `[q(6/0), q(empty), h]`: beat0 has `d: 4` and the note, only one beat has notes, no new attack); `ties: clearing the source removes an orphan tie` (bar0 last beat note, bar1 first note `tie: true`; clear bar0 last beat; bar1 first note has no `tie`); `a tie whose source survives is kept`; `clearRange never changes bars.length`.
- [x] **Step 2: Run** `pnpm --dir app test ops.test.ts`; expected FAIL: `clearRange is not a function`.
- [x] **Step 3: Implement** `expandAtomic` in `selection.ts` and `clearRange` in `ops.ts` (split a crossing beat into the shortened figure plus empty time using `clipboard.ts:figures`, then drop `tie` on notes whose predecessor no longer exists). The UI shows the expansion by calling `expandAtomic` before execution and extending `st.anchor`/`st.cur`, with a hint "Selezione estesa al gruppo".
- [x] **Step 4: Run** the same command; expected PASS.
- [x] **Step 5: Commit** `git add app/src/selection.ts app/src/ops.ts app/src/ops.test.ts`; `feat: expand partial selections around groups and shorten crossing notes`.

### Task 7: Delete beat and delete structural measure
**Evidence:** `app/src/state.ts:deleteBeats`/`removeSelected` (splices beats inside the same bar's voice, never crosses a barline) and `deleteBar` (splices `song.bars` and every `track.bars`, shifts later bars, keeps the first tempo), commit 8d14eae; commands `delBeat`, `delBar` in `commands.ts`; tests in Task 1. Spec: Deletion hierarchy.
- [x] **Step 1: Write the failing test** (Task 1: `deleteBeats closes the gap inside the bar only`, `deleteBar removes the bar in every track`)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `deleteBeats(): void` and `deleteBar(): void` in `app/src/state.ts`**
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (8d14eae)

### Task 8: Deletion hierarchy: note, clear beat, clear selection, clear measure content
**Evidence:** commit 8abda57
**Files:** Modify `app/src/ops.ts`, `app/src/state.ts`, `app/src/model.ts` (`Beat.rest?: true`), `app/src/snapshot.ts` (add `rest: 1` to `BEAT` and `beatDiffers`; the type forces it), `app/src/commands.ts`. Test `app/src/ops.test.ts`. Spec: Deletion hierarchy.
**Interfaces:** Consumes `Time`, `OpResult`. Produces `deleteNote(song, track: number, at: Pos, s: number): OpResult`, `clearBeat(song, track, at: Pos): OpResult`, `clearMeasureContent(song, tracks: number[], bar: number): OpResult`, with `Pos = { bar: number; voice: number; beat: number }`; `makeRest` sets `rest: true`, `clearBeat` does not (empty time versus authored rest).
- [x] **Step 1: Write the failing tests**: `deleteNote keeps the other chord notes` (beat "6/0 5/2", delete `s=5`: notes `[{s:4,f:2}]`, beat count unchanged); `deleteNote on an absent string changes nothing and is not a clear`; `clearBeat keeps the duration` (`[q q q q]`, clear index 1: length 4, `ticks === 80640`, beat1 `notes: []`, `rest` undefined); `clearSelection preserves time` (state-level: anchor on beats 1..2, `clearSelection()`, `ticks(voice) === 80640`, length 4); `Delete key with a selection clears, it does not delete beats` (`removeNote` with anchor no longer shortens the voice); `clearMeasureContent only in selected tracks` (2 tracks, scope `[0]`: track 0 bar 2 empty voice, track 1 bar 2 intact, `bars.length` unchanged); `delete structural measure is not reachable from clear` (`clearMeasureContent` never changes `song.bars.length`).
- [x] **Step 2: Run** `pnpm --dir app test ops.test.ts state.test.ts`; expected FAIL: `deleteNote is not a function`, and `expected 2 to be 4` for the selection test.
- [x] **Step 3: Implement** the three functions in `ops.ts`; in `state.ts` add `clearSelection(): void` via `edit("Cancella selezione", ...)` and rewire `removeNote`: with anchor calls `clearSelection`, without anchor on an empty beat keeps the current "delete beat" only through `deleteBeats`, on a string without a note does nothing. Commands (group "Modifica"): `clearBeat`, `clearSelection`, `clearMeasure` ("Svuota battuta", scope from the selection), keeping `delNote` (`Delete`) and `delBeat` (`Ctrl+Delete`); `render.ts` keeps drawing both kinds of empty beat as rests until the interface spec decides.
- [x] **Step 4: Run** the same command; expected PASS.
- [x] **Step 5: Commit** `git add app/src/ops.ts app/src/ops.test.ts app/src/state.ts app/src/model.ts app/src/snapshot.ts app/src/commands.ts`; `feat: separate clear, delete note and delete beat commands`.

### Task 9: Clipboard payload types
**Evidence:** commit 73ee47e
**Files:** Modify `app/src/clipboard.ts`, `app/src/state.ts` (`copy`, `copyAll`, `cut`), tests `app/src/clipboard.test.ts` (create). Spec: Clipboard payload types.
**Interfaces:** Consumes `Selection`. Produces `type Payload = { kind: "fragment"; span: number; parts: Part[] } | { kind: "track-measure"; bars: number; parts: Part[] } | { kind: "block"; bars: Bar[]; parts: Part[] } | { kind: "section-ref"; link?: string; snapshot: boolean }`, `Part = { track: Track; voices: { at: number; beat: Beat }[][] }` (offsets in ticks from the span start, the "exact rational offsets"), `copyPayload(song: Song, sel: Selection, tracks: number[]): Payload`, and `st.clipboard: Payload | null` replacing `clip`, `clipFrom`, `clipAll`.
- [x] **Step 1: Write the failing tests**: `all beats of a complete bar copy as a fragment, not a block` (select 4 quarters of bar 1 with `level: "range"`: `kind === "fragment"`, `span === 80640`); `a structural measure selection copies a block` (`selectStructuralMeasure(1,1)`: `kind === "block"`, `bars.length === 1`, one `Part` per track); `fragment parts keep exact offsets` (beats q, e, e: offsets `[0, 20160, 30240]`); `copying with scope current gives one part, scope all gives all tracks and the same span`.
- [x] **Step 2: Run** `pnpm --dir app test clipboard.test.ts`; expected FAIL: `copyPayload is not a function`.
- [x] **Step 3: Implement** `copyPayload` in `clipboard.ts`; delete the completeness test `whole = a.beat === 0 && ...` in `copyAll`; `copy` and `copyAll` become `copyPayload` calls with scope `current` or `all`; `takeSlice` and `Slice.whole` are removed once Task 14 and Task 19 replace their users. The pasted independent content must get new identities: no `link` or `section` on copied bars.
- [x] **Step 4: Run** the same command; expected PASS.
- [x] **Step 5: Commit** `git add app/src/clipboard.ts app/src/clipboard.test.ts app/src/state.ts`; `refactor: typed clipboard payloads from explicit selections`.

### Task 10: Destination mapping
**Evidence:** commit e17a88b
**Files:** Modify `app/src/clipboard.ts`, `app/src/model.ts` (`Note.unassigned?: number`, concert MIDI), `app/src/snapshot.ts` (`NOTE` record), `app/src/render.ts` (draw an unassigned note as its pitch name in the warning color). Tests `app/src/clipboard.test.ts`. Spec: Destination mapping.
**Interfaces:** Consumes `Payload`, `place(midi, t, used, near)` from `state.ts`. Produces `mapDestination(song: Song, p: Payload, dest: { tracks?: number[]; voiceMap?: number[]; createVoices?: boolean }, source: number[]): { ok: true; tracks: number[]; confirm: "voice"[] } | { ok: false; diagnostics: Diagnostic[] }` and `realize(p: Part, to: Track): { part: Part; diagnostics: Diagnostic[] }`.
- [x] **Step 1: Write the failing tests**: `same score without destination keeps source tracks`; `explicit destination maps in visible order` (sources `[0,1]`, dest `[3,2]` in visible order `[2,3]` gives `[2,3]`); `differing track counts need an explicit mapping` (2 source parts, 3 destinations: `ok === false`, code `track-count-mismatch`, never a subset); `voices map by number and a missing voice needs confirmation` (`confirm` contains `"voice"` and nothing is created); `pitch is preserved across tunings` (guitar note midi 64 to bass `[43,38,33,28]`: `midiOf(bass, n) === 64` at `s=0, f=21`); `an unreachable pitch stays visible and diagnosed` (midi 80 to that bass: note kept with `unassigned: 80`, diagnostic `unassigned`, nothing discarded); `drums to fretted is refused as incompatible` (kept from `adapt`).
- [x] **Step 2: Run** `pnpm --dir app test clipboard.test.ts`; expected FAIL: `mapDestination is not a function`.
- [x] **Step 3: Implement** both functions in `clipboard.ts`; retire the literal-position branch `b.notes.filter(x => x.s < n)` in `state.ts:adapt` so fretted-to-fretted always goes through `place`.
- [x] **Step 4: Run** the same command; expected PASS.
- [x] **Step 5: Commit** `git add app/src/clipboard.ts app/src/clipboard.test.ts app/src/model.ts app/src/snapshot.ts app/src/render.ts`; `feat: deterministic paste destination mapping that preserves pitch`.

### Task 11: Insert paste in one measure, overflow kept and diagnosed
**Evidence:** commit 5107b7e
**Files:** Modify `app/src/ops.ts`, `app/src/state.ts` (`paste`), `app/src/commands.ts`. Test `app/src/ops.test.ts`. Spec: Paste without a selection: insert content.
**Interfaces:** Consumes `Payload`, `mapDestination`. Produces `insertPayload(song: Song, p: Payload, at: Pos, tracks: number[]): OpResult` (caret in the result) and `overflow(song: Song): Diagnostic[]` (code `overflow`, voice ticks above `barTicks`).
- [x] **Step 1: Write the failing tests**: `insert after the caret pushes later content forward` (bar0 `[q q q q]`, payload one quarter, caret on beat 1: bar0 is `[q q P q q]`, length 5, `bars.length` unchanged, bar1 identical); `overflow stays in the measure and is diagnosed` (same case: diagnostic `{code: "overflow", bar: 0, track: 0}`, no beat moved to bar1); `no structural measure and no other track shifted` (2 tracks, scope `[0]`: track 1 deep-equal before and after); `caret lands immediately after the payload` (`caret.beat === 3`); `a payload that fits leaves no diagnostic` (`[q q h]` insert one quarter at the end gives no overflow when the bar had room).
- [x] **Step 2: Run** `pnpm --dir app test ops.test.ts`; expected FAIL: `insertPayload is not a function`.
- [x] **Step 3: Implement** `insertPayload` and `overflow`; in `state.ts` `paste()` becomes `runPrepared` over `insertPayload` when `anchor` is null, and no longer calls `addBar` or advances `bar`. Playback skip/clip of excess stays with Spec 001 and is not planned here.
- [x] **Step 4: Run** the same command; expected PASS.
- [x] **Step 5: Commit** `git add app/src/ops.ts app/src/ops.test.ts app/src/state.ts app/src/commands.ts`; `feat: insert paste without reflow or new measures`.

### Task 12: One common insertion span across voices and tracks
**Evidence:** commit ee019af
**Files:** Modify `app/src/ops.ts`. Test `app/src/ops.test.ts`. Spec: Destination mapping (common span); acceptance "preserving alignment through one common insertion span".
**Interfaces:** Consumes `insertPayload`. Produces `payloadSpan(p: Payload): number` (maximum extent over every part and voice, in ticks).
- [x] **Step 1: Write the failing tests**: `payloadSpan is the maximum extent` (voice0 one half = 40320, voice1 one quarter = 20160: `40320`); `all scoped destinations shift by the span` (2 voices, each `[q q q q]`, insert at tick 0: voice0 later content starts at tick 40320, voice1 later content starts at 40320, with voice1 holding empty time from 20160 to 40320); `two tracks shift together` (scope `[0,1]`, both later contents at 40320); `a track outside the scope does not move`.
- [x] **Step 2: Run** `pnpm --dir app test ops.test.ts`; expected FAIL: `expected 20160 to be 40320`.
- [x] **Step 3: Implement `payloadSpan(p: Payload): number` in `app/src/ops.ts`** and pad each shorter part with empty-time beats (`rest` unset) to the span inside `insertPayload`.
- [x] **Step 4: Run** the same command; expected PASS.
- [x] **Step 5: Commit** `git add app/src/ops.ts app/src/ops.test.ts`; `feat: align multi-part paste on one common span`.

### Task 13: Multi-measure insert paste, atomic failure
**Evidence:** commit 96b589a
**Files:** Modify `app/src/ops.ts`. Test `app/src/ops.test.ts`. Spec: Paste without a selection (multi-measure content payload).
**Interfaces:** Consumes `Payload` of kind `track-measure`. Produces failure code `too-few-measures` from `insertPayload`.
- [x] **Step 1: Write the failing tests**: `slices map to the next existing measures` (2-measure payload, caret in bar 1 of 4: slice 0 inserted after the caret in bar 1, slice 1 inserted at the start of bar 2; each bar shifts only its own later content); `excess stays in and is diagnosed against its own bar`; `too few destination measures fail the whole operation` (caret in bar 3 of 4 bars, 2 slices: `ok === false`, code `too-few-measures`, song deep-equal to before, `bars.length === 4`); `no bar is created on failure or success`.
- [x] **Step 2: Run** `pnpm --dir app test ops.test.ts`; expected FAIL: `expected true to be false`.
- [x] **Step 3: Implement** the check up front in `insertPayload` (count destination measures before any mutation) and the per-slice loop.
- [x] **Step 4: Run** the same command; expected PASS.
- [x] **Step 5: Commit** `git add app/src/ops.ts app/src/ops.test.ts`; `feat: multi-measure paste maps onto existing measures or fails`.

### Task 14: Replace paste into a content selection
**Evidence:** commit d3cd9e2
**Files:** Modify `app/src/ops.ts`, `app/src/state.ts` (`paste` with anchor), `app/src/clipboard.ts` (remove `putSlice`, `overlay`, `takeSlice` after the callers move). Test `app/src/ops.test.ts`. Spec: Paste into a content selection: replace content.
**Interfaces:** Consumes `clearRange`, `insertPayload`, `Selection`. Produces `replaceWithPayload(song: Song, p: Payload, sel: Selection): OpResult`; a `block` payload into a content selection fails with code `incompatible`.
- [x] **Step 1: Write the failing tests**: `shorter payload leaves empty time, not rests` (`[q q q q]`, select beats 1..2, payload one eighth P: bar is `[q, e(P), empty time of 30240 ticks, q]`: the last quarter still starts at tick 60480, `ticks === 80640`, the empty beats have `rest` undefined); `longer payload keeps the excess in the bar and diagnoses it` (select beats 1..2, payload 3 quarters: bar `[q P P P q]`, `overflow` diagnostic bar 0, `bars.length` unchanged); `unselected content keeps its order`; `replacement never deletes bars or section markers` (`song.bars` deep-equal apart from content); `a block payload into a content selection fails and changes nothing`; `caret after the payload`.
- [x] **Step 2: Run** `pnpm --dir app test ops.test.ts`; expected FAIL: `replaceWithPayload is not a function`.
- [x] **Step 3: Implement `replaceWithPayload(song: Song, p: Payload, sel: Selection): OpResult` in `ops.ts`** as clear exactly the selection, then insert at the selection start; `paste()` calls it when `st.anchor` is set.
- [x] **Step 4: Run** the same command; expected PASS, then `pnpm --dir app exec tsc --noEmit` (confirms `putSlice` users are gone).
- [x] **Step 5: Commit** `git add app/src/ops.ts app/src/ops.test.ts app/src/state.ts app/src/clipboard.ts`; `feat: replace paste clears the selection and keeps overflow`.

### Task 15: Transform the selection into a section
**Evidence:** `app/src/sections.ts:carve`, `app/src/state.ts:makeSection`, command `mkSection` in `app/src/commands.ts` and context menus; tests `app/src/sections.test.ts` (`describe("carve")`, 5 cases), commit e48157f. Supports Spec 002 "global song section" selections; not a spec command itself.
- [x] **Step 1: Write the failing test** (`app/src/sections.test.ts`)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `carve(song: Song, from: number, to: number, name: string): void` in `app/src/sections.ts`**
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (e48157f)

### Task 16: Repeat tools act on the selected area
**Evidence:** `app/src/model.ts:setRepeat`, `app/src/state.ts:repeatSelection`, `app/src/commands.ts:repeatArea` (commands `repStart`, `repEnd`); tests `app/src/model.test.ts` (`describe("setRepeat")`, 4 cases), commit cc40bf3. Prerequisite for Task 18 (repeat constructs).
- [x] **Step 1: Write the failing test** (`app/src/model.test.ts`)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `setRepeat(bars: Bar[], from: number, to: number, times: number): void` in `app/src/model.ts`**
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (cc40bf3)

### Task 17: Double click on the closing repeat symbol edits the count
**Evidence:** `app/src/render.ts:Hot.dbl` (the `repEnd` hot zone at the closing symbol), `app/src/main.ts` `lastZone` handling in the `pointerdown` listener, commit e2289f0 (UI only, no automated test exists; the hot-zone geometry is canvas-bound, so a Playwright check is left to the Task 27 script).
- [x] **Step 1: Write the failing test** (manual check at the time: single click selects the bar, double click opens the count dialog)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement the `dbl` hot zone in `app/src/render.ts` and `lastZone` in `app/src/main.ts`**
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (e2289f0)

### Task 18: Flow-construct expansion and the section-boundary rule
**Evidence:** commit 2c448b0
**Files:** Modify `app/src/ops.ts`, `app/src/state.ts` (`deleteBar`), tests `app/src/ops.test.ts`. Spec: Structural measure insertion and duplication.
**Interfaces:** Consumes `Bar.repeatStart`, `Bar.repeatEnd`, `Bar.ending`, `Bar.section`. Produces `expandConstruct(song: Song, from: number, to: number): { from: number; to: number; expanded: boolean }` and `crossesSection(song: Song, from: number, to: number): boolean`. A repeat construct runs from a `repeatStart` (or the section start when absent) to its `repeatEnd`, and includes the immediately following bars that carry `ending`.
- [x] **Step 1: Write the failing tests** on `demoSong()`: `selecting bars 5..6 inside the repeat 4..7 expands to 4..7` (`expanded === true`); `a selection already covering 4..7 is unchanged`; `alternate endings are included` (bar 7 `repeatEnd`, bars 8 and 9 `ending: [1]` and `[2]`: range 6..7 expands to 4..9); `crossesSection(2, 5)` is true (Intro to Strofa), `crossesSection(4, 7)` false; `deleteBar over half a repeat deletes the whole construct` (state test: select bar 6, `deleteBar()`: bars 4..7 removed, no orphan `repeatEnd` remains, `bars.length === 12`).
- [x] **Step 2: Run** `pnpm --dir app test ops.test.ts state.test.ts`; expected FAIL: `expandConstruct is not a function`, and `expected 15 to be 12`.
- [x] **Step 3: Implement** both functions in `ops.ts`; `deleteBar` and the future block copy call `expandConstruct` and show the expansion in `st.hint` before executing (the confirmation uses `requiresPreview` from Task 4 with `discards`).
- [x] **Step 4: Run** the same command; expected PASS.
- [x] **Step 5: Commit** `git add app/src/ops.ts app/src/ops.test.ts app/src/state.ts`; `feat: expand structural selections around repeat constructs`.

### Task 19: Structural measure block insert and duplicate
**Evidence:** commit 3f6e903
**Files:** Modify `app/src/ops.ts`, `app/src/state.ts`, `app/src/commands.ts`. Test `app/src/ops.test.ts`. Spec: Structural measure insertion and duplication.
**Interfaces:** Consumes `Payload` of kind `block`, `expandConstruct`, `crossesSection`. Produces `insertBlock(song: Song, p: Payload, after: number): OpResult` and `duplicateBlock(song: Song, from: number, to: number): OpResult`. Commands `pasteBlock`, `duplicateMeasures`. All tracks move together (single group); `requiresPreview` input carries `tracks` and `globalEvents` when a later bar holds `tempo` or `section`.
- [x] **Step 1: Write the failing tests**: `block inserts after the target and shifts later measures in every track` (4 bars, copy bar 1, insert after bar 2: `bars.length === 5`, every `track.bars.length === 5`, old bar 3 now at index 4); `copied content appears in every track of the group`; `a block never crosses a section boundary` (bars 3..5 over Intro/Strofa: `ok === false`, code `crosses-section`, song unchanged); `copied bars get new identities` (source in a linked section: the copy has no `link`, no `section`); `links to external entities are omitted and diagnosed` (diagnostic `link-omitted`); `implicit section entry markers are not copied` (`tempo` of the section's first bar is not duplicated into the middle); `copying a complete measure of content does not insert a block` (a `range` selection pastes as fragment, bars unchanged).
- [x] **Step 2: Run** `pnpm --dir app test ops.test.ts`; expected FAIL: `insertBlock is not a function`.
- [x] **Step 3: Implement** both functions in `ops.ts`; `insertBar`/`addBar` stay for empty measures; `commands.ts` adds `pasteBlock` (used when `st.clipboard.kind === "block"`) and `duplicateMeasures`. Synchronization anchors do not exist in the prototype, so `Impact.syncAnchors` stays false (see Status).
- [x] **Step 4: Run** the same command; expected PASS.
- [x] **Step 5: Commit** `git add app/src/ops.ts app/src/ops.test.ts app/src/state.ts app/src/commands.ts`; `feat: insert and duplicate structural measure blocks`.

### Task 20: Section arrangement operations
**Evidence:** `app/src/state.ts:moveSection`, `addSection(i, to, variation)` (linked and variation), `detachSection`, `removeSection`, `renameSection`; `app/src/sections.ts:assemble`, `nextName`; commands `dupSection`, `varSection`, `detachSection`, `delSection`, `arrange`; arrangement window `app/src/arrange.ts:openArrange`; commit 327e746. Characterization tests in Task 1. Spec: Global section operations (move, duplicate linked, variation, detach, delete occurrence).
- [x] **Step 1: Write the failing test** (Task 1 section tests)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `moveSection(i: number, to: number)`, `addSection(i?, to?, variation?)`, `detachSection(i?)`, `removeSection(i?)` in `app/src/state.ts`**
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (327e746)

### Task 21: Swap sections
**Evidence:** commit 9a90cce
**Files:** Modify `app/src/state.ts`, `app/src/commands.ts`, `app/src/arrange.ts`. Test `app/src/state.test.ts`. Spec: Global section operations (`Swap sections`).
**Interfaces:** Consumes `sections(snap)`, `arrange(label, pieces, focus)`. Produces `swapSections(i: number, j: number): void` and command `swapSection` ("Scambia sezione con la successiva", plus a dialog choosing the other occurrence).
- [x] **Step 1: Write the failing tests**: `swapping sections 0 and 2 exchanges their bars in every track` (names `[Intro, Strofa, Ritornello]` become `[Ritornello, Strofa, Intro]`, each track's cells follow); `swap of two occurrences of one linked section is a no-op without an undo record`; `swap keeps each section's entry tempo` (as `assemble` does); `one undo record` (`st.undo.length` +1; `undo()` restores the original order).
- [x] **Step 2: Run** `pnpm --dir app test state.test.ts`; expected FAIL: `swapSections is not a function`.
- [x] **Step 3: Implement `swapSections(i: number, j: number): void` in `state.ts`** by building the piece list with the two entries exchanged and calling `arrange("Scambia sezioni", list, j)`; add the button to `arrange.ts` (`data-do="swap"`).
- [x] **Step 4: Run** the same command; expected PASS.
- [x] **Step 5: Commit** `git add app/src/state.ts app/src/state.test.ts app/src/commands.ts app/src/arrange.ts`; `feat: swap song sections`.

### Task 22: Freeze and unfreeze a shared section definition
**Evidence:** commit 9c9b087
**Files:** Modify `app/src/model.ts` (`Bar.frozen?: true` on the first bar of the section), `app/src/sections.ts`, `app/src/state.ts` (`edit`), `app/src/commands.ts`, `app/src/render.ts` (lock mark), `app/src/arrange.ts`. Tests `app/src/sections.test.ts`, `app/src/state.test.ts`. `snapshot.ts` needs no change: bars are copied generically. Spec: Global section operations (freeze and unfreeze); Safety and preview policy.
**Interfaces:** Consumes `content()` in `sections.ts` (excludes `tempo` and `link`; also exclude `frozen`). Produces `isFrozen(song: Song, bar: number): Block | null` (the block whose definition is frozen, found through the first bar's `frozen` or any linked sibling), `frozenViolation(before: Song, after: Song): { name: string; from: number } | null`, `freezeSection(i?: number): void`, `unfreezeSection(i?: number): void`, `Diagnostic` code `frozen` naming the section and offering `unfreezeSection`.
- [x] **Step 1: Write the failing tests**: `direct entry in a frozen section is rejected` (`setFret` leaves song, `undo.length` and `rev` unchanged, `st.hint` contains the section name and "Sblocca"); `clear, delete beat, paste, marker edit (repeatEnd) and structural delete in a frozen section are rejected`; `an edit through a linked twin of a frozen section is rejected` (3 occurrences linked, edit the 2nd: all three unchanged); `move, swap, linked duplicate and delete occurrence still work` (arrangement ops pass `frozenViolation` because per-definition content is unchanged); `duplicate as variation produces an editable copy and the source stays frozen` (`assemble` with `variation` deletes `frozen` on the copy); `detach produces an editable definition, source frozen`; `freeze and unfreeze are one undo record each and unfreeze via a different occurrence works`; `selective detachment and "edit only this occurrence" are rejected on frozen` (covers Task 24 and 25); `freezing does not count as a content change` (`content` ignores `frozen`).
- [x] **Step 2: Run** `pnpm --dir app test sections.test.ts state.test.ts`; expected FAIL: `freezeSection is not a function`.
- [x] **Step 3: Implement** the signatures above. `edit()` runs `frozenViolation(before, after)` before `lockedChange`: on a violation restore `before` exactly as the `lockedChange` branch does (`restore(before, st.song)`, no undo record, `st.rev` untouched) and set `st.hint`. `frozenViolation` compares, for each frozen definition, the multiset of block contents present before and after, so occurrence count and position may change but remaining content may not. Add `commands.ts` entries `freeze` and `unfreeze` in group "Sezione" and to `MENU.section`; the Impact count comes from `sections(snap)[i].count` and is shown by the hint when occurrences are outside the visible bars (`requiresPreview` is not mandatory for freeze).
- [x] **Step 4: Run** the same command; expected PASS.
- [x] **Step 5: Commit** `git add app/src/model.ts app/src/sections.ts app/src/state.ts app/src/commands.ts app/src/render.ts app/src/arrange.ts app/src/sections.test.ts app/src/state.test.ts`; `feat: freeze and unfreeze shared sections`.

### Task 23: Edit through any linked occurrence, with the affected count first
**Evidence:** commit 811b204
**Files:** Modify `app/src/sections.ts` (`lockedChange` retired), `app/src/state.ts` (`edit`, `lockedHere`), `app/src/render.ts`, tests `app/src/sections.test.ts`. Spec: Linked propagation and selective detachment.
**Interfaces:** Consumes `propagate`. Produces `linkedImpact(song: Song, bar: number): { occurrences: number; tracks: number[]; name: string } | null` (occurrences other than the edited one, tracks affected = all tracks), used for a visible pre-edit indicator in the status line (`main.ts`) and as `Impact.occurrences` in Task 4.
- [x] **Step 1: Write the failing tests**: `an edit made in the 2nd occurrence updates the 1st and 3rd` (3 linked copies of 2 bars, `setFret` in the 2nd: all three contents equal, `st.hint` says "altre 2 occorrenze"); `an edit in the original updates the others` (existing behavior); `linkedImpact reports 2 other occurrences and every track` before the edit; `unlinked sections report null`; `no ask() is raised for a non-original occurrence` (`onAsk` spy not called).
- [x] **Step 2: Run** `pnpm --dir app test sections.test.ts state.test.ts`; expected FAIL: the `ask` spy was called (`lockedChange` branch).
- [x] **Step 3: Implement `linkedImpact` in `sections.ts`**; remove the `lockedChange` branch from `edit()` and the read-only rendering via `lockedHere` (the prototype chose read-only repeats in commit 327e746; Spec 002 requires editing through any occurrence, see the ambiguity noted in the final report). Keep `isRepeat` only for drawing the linked-occurrence badge.
- [x] **Step 4: Run** the same command; expected PASS; run the whole suite `pnpm --dir app test`.
- [x] **Step 5: Commit** `git add app/src/sections.ts app/src/state.ts app/src/render.ts app/src/main.ts app/src/sections.test.ts`; `feat: edit linked sections through any occurrence`.

### Task 24: Edit only this occurrence, full detachment
**Evidence:** `app/src/state.ts:edit` (the `lockedChange` ask offers "Sgancia come «name» e modifica", and runs `edit(label, () => { unhook(...); fn(); })`, one atomic undo record), `unhook`, `detachSection`, commit 327e746. After Task 23 removes the automatic prompt, expose the same compound as an explicit command in Task 25.
- [x] **Step 1: Write the failing test** (full detach plus edit as one record: Task 1 `detachSection` case)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `unhook(from: number, name?: string): void` and the compound in `app/src/state.ts`**
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (327e746)

### Task 25: Edit only this occurrence, explicit command and selective per-track detachment
**Evidence:** commit d36f9cb
**Files:** Modify `app/src/model.ts` (`Track.id: string`, `Bar.apart?: string[]` ids of tracks detached for this occurrence), `app/src/sections.ts` (`content` and `propagate` skip `apart` tracks), `app/src/state.ts`, `app/src/commands.ts`, `app/src/newscore.ts` and `app/src/track.ts` (assign ids). Tests `app/src/sections.test.ts`. Spec: Linked propagation and selective detachment.
**Interfaces:** Produces `editOnlyHere(label: string, fn: () => void, mode: "full" | "tracks"): void` (command `editHere`, "Modifica solo questa occorrenza", runs `fn` after detaching) and `detachTracks(bar: number, tracks: number[]): void`. A failed compound leaves the song untouched.
- [x] **Step 1: Write the failing tests**: `full mode detaches the occurrence and applies the edit in one undo record` (3 linked, edit the 2nd with `editOnlyHere`: 1st and 3rd unchanged, 2nd renamed `Strofa 2`, no `link`); `tracks mode keeps structure linked` (only track 1 content differs in the 2nd occurrence; `link` still equal on all three; a later edit to track 0 in the 1st propagates to the 2nd, an edit to track 1 in the 1st does not); `a frozen definition rejects both modes with no mutation`; `undo restores link and content in one step`; `propagate leaves apart tracks alone`.
- [x] **Step 2: Run** `pnpm --dir app test sections.test.ts state.test.ts`; expected FAIL: `editOnlyHere is not a function`.
- [x] **Step 3: Implement** both functions; `newTrack` assigns `id`; `snapshot.ts` copies `Bar.apart` and `Track.id` generically, no change needed.
- [x] **Step 4: Run** the same command; expected PASS.
- [x] **Step 5: Commit** `git add app/src/model.ts app/src/sections.ts app/src/state.ts app/src/commands.ts app/src/newscore.ts app/src/track.ts app/src/sections.test.ts app/src/state.test.ts`; `feat: edit only this occurrence with per-track detachment`.

### Task 26: Undo boundaries restore selection and caret
**Evidence:** commit 701551f
**Files:** Modify `app/src/state.ts` (`st.undo`/`st.redo` entries, `swap`, `edit`). Test `app/src/state.test.ts`. Spec: Atomicity, undo, and diagnostics.
**Interfaces:** Produces undo entries `{ song: Song; cur: Cursor; anchor: { bar: number; beat: number } | null; label: string }`.
- [x] **Step 1: Write the failing tests**: `undo restores the selection anchor` (anchor on bars 1..2, `clearSelection()`, `undo()`: `st.anchor` equals the old anchor and `st.cur` equals the old caret); `redo replays the stored result without reading the current selection` (change the selection between undo and redo: redo gives the original song); `a rejected command leaves undo and redo stacks untouched` (frozen rejection from Task 22); `each of clear, insert paste, block insert, swap and freeze is exactly one undo record`.
- [x] **Step 2: Run** `pnpm --dir app test state.test.ts`; expected FAIL: `expected null to deeply equal {...}`.
- [x] **Step 3: Implement** the new entry shape in `edit()` and `swap()`; `swap` restores `anchor` instead of `st.anchor = null`.
- [x] **Step 4: Run** the same command; expected PASS.
- [x] **Step 5: Commit** `git add app/src/state.ts app/src/state.test.ts`; `feat: undo restores selection and caret`.

### Task 27: Keyboard reachability of every editing command
**Evidence:** commit 028523c
**Files:** Create `app/e2e/keyboard.mjs` (Playwright script). Modify `app/src/commands.ts` (keys and labels). Spec: Keyboard-first requirement.
**Interfaces:** Consumes `window.sashimi.cmd` (exposed in dev by `main.ts`) and the Ctrl+K search (`dialogs.ts:openSearch`). Produces the list `REQUIRED` of command ids: `delNote clearBeat clearSelection clearMeasure delBeat delBar insBar pasteBlock duplicateMeasures selExpand selReduce selStructural paste copy cut copyAll dupSection varSection detachSection delSection swapSection freeze unfreeze editHere entryStep`.
- [x] **Step 1: Write the failing check** in `app/e2e/keyboard.mjs`: start `pnpm --dir app dev`, open the page, for each id in `REQUIRED` assert `sashimi.cmd(id)` exists and either has a `key` or appears when typing its label after `Ctrl+k` and pressing Enter runs it; assert no two commands share a `key`; assert Escape from every dialog (`form`, arrange, track settings) returns focus to `#score-scroll`.
- [x] **Step 2: Run** `node app/e2e/keyboard.mjs`; expected FAIL listing the ids with neither a key nor a search entry.
- [x] **Step 3: Implement** provisional keys for `clearBeat`, `clearSelection`, `swapSection`, `freeze`, `unfreeze`, `editHere` in `commands.ts` (final bindings are deferred by the spec; shortcut customization stays in `customize.ts`/a later interface spec); register missing section commands in the Ctrl+K list.
- [x] **Step 4: Run** `node app/e2e/keyboard.mjs`; expected `OK n commands`.
- [x] **Step 5: Commit** `git add app/e2e/keyboard.mjs app/src/commands.ts`; `test: check keyboard reachability of editing commands`.
