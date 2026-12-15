# Fundamental Musical Model Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the spec 001 musical model (structure groups, global sections, rational time, diagnostics, compiler to a deterministic performance plan) as a pure, tested core that the prototype's player can consume.
**Architecture:** A new pure-TypeScript module tree `app/src/core/` holds the spec model and compiler with no DOM or Tauri imports, so it is Vitest-testable and can later be ported to the Rust core. The prototype's flat `Song` (`app/src/model.ts`) stays the UI model; an adapter (`fromSong`) lifts it into the core `Score` so compiler output can replace `performance_` in `app/src/audio.ts`. All edits are pure functions `(score, args) => Result`, so atomicity and undo are properties of returning a new value or an error.
**Tech Stack:** TypeScript 6, Vitest (`pnpm --dir app test`, from plan 000), Vite, Tauri 2 frontend.
**Spec:** docs/specs/001-musical-model.md

## Global Constraints

- All notated durations and local positions are exact rationals relative to a whole note; no fixed tick resolution (spec: Musical time).
- Every track belongs to exactly one structure group at a time; new tracks join an existing group by default.
- Every structure group has a segment in every global song section; a non-playing group gets correctly timed silence or empty content, never omission.
- A song section definition is `editable` or `frozen`; frozen rejects all internal edits, leaves the score untouched and reports the section must first be unlocked; arrangement-only operations stay allowed.
- Section definitions cannot contain song-section instances (no nesting).
- Underfilled ordinary measure keeps nominal duration with silence, no authored rests inserted; overfilled measure keeps all notes, events beginning at or beyond the nominal end are diagnosed and skipped; a note crossing the boundary without a valid tie is diagnosed and played only to the boundary; invalid content never shifts following boundaries.
- Intentional partial measure declares its performed duration and gets no automatic silence; pickup plus complementary ending normally sum to one nominal measure; otherwise a warning by default, elevated by a strict profile; never blocks native save.
- Capo changes the sounding open-string pitch without changing the displayed fret; transposition maps written pitch to concert pitch; editing string/fret recalculates pitch; editing pitch requests a playable fingering and never silently chooses an impossible one; tuning or capo change requires an explicit choice (preserve concert pitch or preserve string/fret) with a preview.
- Compilation never time-stretches, compresses, trims or pads a group to force synchronization; repeated anchor occurrences pair by deterministic performance order; unequal counts or a missing anchor mismatch at the first unmatched occurrence.
- Tempo events are addressed by (global segment, rational offset from the segment's starting anchor occurrence, tempo value or transition); a tempo event that becomes unreachable is preserved and diagnosed, never moved; simultaneous groups cannot define conflicting tempo values.
- Clock time is derived by compilation, never authored; markers store musical positions; each repeat pass or linked instance gets its own marker occurrence with its own time and a reverse reference to the one written marker.
- The compiler is deterministic: identical musical state and validation profile give the same plan and diagnostics.
- Single-group playback stays available when groups disagree; combined playback stops at the first incompatible synchronization point with a diagnostic.
- Diagnostics have stable codes, severity, musical location, affected identities and suggested repair categories; they never modify the score.
- Native save preserves every representable state including invalid provisional material and diagnostics.
- Every multi-occurrence or multi-group operation is atomic and undoable; musical entities have stable identities that survive ordinary edits.
- Polytempo is deferred, but identifiers and APIs must not assume a single tempo map is the only model that could exist.

## Review Focus

1. A tie from the last beat of one measure into the next is dropped in playback today (`Player.scheduleBar` in `app/src/audio.ts` only extends ties inside one bar and then skips the continuation with `if (n.tie) return`); pinned in Task 5.
2. Repeat expansion silently truncates at 5000 bars (`order.length < 5000` in `performance_`) and an ending whose pass number exceeds the repeat count is silently never played; pinned in Task 11.
3. Odd tuplets (11:8, 13:8) are rounded to integer ticks by `voiceTicks`, so a full measure of 11-tuplets can be reported over or under by one tick; pinned in Task 1.
4. Retuning or capo change deletes notes that no longer fit (`lost` in `remap`, `app/src/track.ts`), where the spec wants them kept and diagnosed; pinned in Task 6.
5. Section-local markers must travel with a moved instance while global-axis markers stay put, and a frozen source must not freeze its variation or detached copy; pinned in Tasks 9 and 10.

## Status

| Spec area | State | Evidence |
| --- | --- | --- |
| Rational musical time | not started | `model.ts:Q`, `beatTicks`, `voiceTicks` use integer ticks with `Math.round` |
| Tuplet ratio, grace, ties in data | partial | `model.ts:Beat.tup`, `Beat.grace` (fret only), `Note.tie`; no notated vs performed grace time |
| Structure groups | not started | `Song.bars` is one global bar grid shared by all tracks |
| Global sections, linked instances | partial | `sections.ts:blocks/sections/propagate`, `Bar.section`, `Bar.link`; content is copied, not a shared definition |
| Arrangement ops (move, linked dup, variation, delete, detach) | partial | `state.ts:moveSection/addSection/removeSection/detachSection`, `sections.ts:assemble`; no swap, selective detach, provenance, frozen |
| Frozen sections | not started | no `frozen` anywhere in `app/src` |
| Repeats and endings expansion | partial | `audio.ts:performance_`, `model.ts:setRepeat`; no reverse mapping, no diagnostics |
| Measure kinds, pickup, validity | partial | `render.ts` over/under marker, `audio.ts:scheduleBar` clamps to `barTicks`; no kinds, no diagnostics |
| Pitch and fingering | partial | `model.ts:midiOf`, `state.ts:place/repitch/shiftString/setFret`, `track.ts:remap` with preview; no transposition, range, diagnostics |
| Global tempo map | partial | `Bar.tempo`, tempo lookup in `performance_`; not segment/offset addressed |
| Sync anchors and mismatch | not started | none |
| Compiler, clock times, markers | partial | `audio.ts:Occurrence{bar,start,dur,spq}` only |
| Diagnostics catalogue | not started | only strings in `render.ts` warnings |
| Atomic undoable edits | partial | `state.ts:edit` (snapshot undo, atomic propagate); no semantic op log |
| Native save of invalid state | not started | `commands.ts` `save` is `soon` |

---

### Task 1: Rational musical time
**Evidence:** commit cdf9be9
**Files:** Create `app/src/core/rational.ts`; Test `app/src/core/rational.test.ts`
**Interfaces:** Consumes none. Produces `interface Rat { readonly n: number; readonly d: number }` (reduced, d > 0), `rat(n: number, d?: number): Rat`, `add/sub/mul(a: Rat, b: Rat): Rat`, `cmp(a: Rat, b: Rat): -1 | 0 | 1`, `eq`, `ZERO`, `ratKey(a: Rat): string`, `interface Length { d: 1|2|4|8|16|32|64; dots?: number; tup?: [number, number] }`, `lengthOf(l: Length): Rat`.
- [x] **Step 1: Write the failing test**
```ts
it("triplet eighth is 1/12", () => expect(lengthOf({ d: 8, tup: [3, 2] })).toEqual(rat(1, 12)));
it("double dotted quarter is 7/16", () => expect(lengthOf({ d: 4, dots: 2 })).toEqual(rat(7, 16)));
it("eleven sixteenths in the time of eight fill a half exactly", () => {
  const b = lengthOf({ d: 16, tup: [11, 8] });
  expect(Array.from({ length: 11 }).reduce<Rat>(a => add(a, b), ZERO)).toEqual(rat(1, 2));
});
it("thirteen in the time of eight fill a half exactly", () => { /* same with [13, 8] */ });
it("normalises sign and gcd", () => expect(rat(2, -4)).toEqual(rat(-1, 2)));
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- core/rational` expects "Failed to resolve import ./rational".
- [x] **Step 3: Implement** `lengthOf` as `(1/d) * (2 - 1/2^dots) * (tup[1]/tup[0])` in `app/src/core/rational.ts`; reduce with gcd on every constructor; throw `RangeError` on d = 0.
- [x] **Step 4: Run test to verify it passes** same command, all green.
- [x] **Step 5: Commit** `git add app/src/core/rational.ts app/src/core/rational.test.ts && git commit -m "feat(core): exact rational musical time"`

### Task 2: Core types, stable identities, diagnostics registry
**Evidence:** commit 707c587
**Files:** Create `app/src/core/types.ts`, `app/src/core/ids.ts`, `app/src/core/diagnostics.ts`, `app/src/core/fixtures.ts`; Test `app/src/core/diagnostics.test.ts`
**Interfaces:** Consumes `Rat`, `Length`. Produces:
`type Id = string & { readonly __id: unique symbol }`, `makeIdGen(prefix: string): (kind: string) => Id` (counter based, deterministic);
`Score { id: Id; tracks: Track[]; groups: StructureGroup[]; sections: SectionDef[]; arrangement: SectionInstance[]; tempo: TempoEvent[]; markers: GlobalMarker[]; profile: ValidationProfile; revision: number }`;
`StructureGroup { id; trackIds: Id[] }`; `SectionDef { id; name; state: "editable" | "frozen"; revision: number; provenance?: { sourceId: Id; sourceRevision: number }; segments: Record<Id, Segment>; content: Record<Id, Record<Id, Voice[]>>; markers: SectionMarker[] }` (content keyed trackId then measureId);
`Segment { measures: Measure[]; anchors: Anchor[] }`; `Measure { id; ts: [number, number]; kind: "ordinary" | "pickup" | "complement" | "partial" | "free"; declared?: Rat; repeatStart?: boolean; repeatEnd?: number; ending?: number[]; terminal?: boolean }`;
`Voice { id; beats: Beat[] }`, `Beat { id; len: Length; notes: Note[]; grace?: { notated: "before" | "on"; performed: Rat } }`, `Note { id; written: number; concert: number; string?: number; fret?: number; tie?: boolean }`;
`SectionInstance { id; defId: Id; trackOverrides?: Record<Id, Record<Id, Voice[]>> }`;
`Diagnostic { code: DiagCode; kind: DiagKind; severity: "info" | "warning" | "error"; at: { measureId?: Id; offset?: Rat; instancePath?: Id[] }; ids: Id[]; repair: RepairCategory[] }`; `DiagKind` = the nine spec categories (valid, intentional exception, incomplete provisional, excess provisional, unplayable fingering, malformed flow, sync mismatch, unsupported import, lossy export); `DiagCode` includes `MEASURE_UNDERFILLED | MEASURE_OVERFILLED | NOTE_CROSSES_BARLINE | PICKUP_UNPAIRED | FINGERING_IMPOSSIBLE | FLOW_MALFORMED | FLOW_NONTERMINATING | FLOW_UNREACHABLE | SYNC_MISMATCH | TEMPO_UNREACHABLE | TEMPO_CONFLICT | IMPORT_UNSUPPORTED | EXPORT_LOSSY | SECTION_NESTING`; `ValidationProfile { strict: boolean }`; `diag(code, at, ids, profile): Diagnostic`; `type Result<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } }`.
- [x] **Step 1: Write the failing test**
```ts
it("id generator is deterministic", () => { const a = makeIdGen("s"), b = makeIdGen("s"); expect([a("m"), a("m")]).toEqual([b("m"), b("m")]); });
it("PICKUP_UNPAIRED is a warning by default and an error when strict", () => {
  expect(diag("PICKUP_UNPAIRED", {}, [], { strict: false }).severity).toBe("warning");
  expect(diag("PICKUP_UNPAIRED", {}, [], { strict: true }).severity).toBe("error");
});
it("every code has a kind and at least one repair category", () => { for (const c of ALL_CODES) expect(diag(c, {}, [], { strict: false }).repair.length).toBeGreaterThan(0); });
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- core/diagnostics` expects unresolved import.
- [x] **Step 3: Implement** the types above in `types.ts`, `makeIdGen` in `ids.ts`, `diag`, `ALL_CODES`, `RepairCategory` (`"edit-content" | "edit-structure" | "add-anchor" | "add-silence" | "change-fingering" | "accept"`) in `diagnostics.ts`; `fixtures.ts` exports `score1()` builders (`measure(ts, kind?)`, `beats(...lengths)`) used by every later test.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/core && git commit -m "feat(core): score types, stable ids and diagnostics registry"`

### Task 3: Adapter from the prototype Song to a Score
**Evidence:** commit 7a819e3
**Files:** Create `app/src/core/fromSong.ts`; Test `app/src/core/fromSong.test.ts`
**Interfaces:** Consumes `Song` (`app/src/model.ts`), `blocks` (`app/src/sections.ts`), `lengthOf`. Produces `fromSong(song: Song, ids?: ReturnType<typeof makeIdGen>): Score`.
- [x] **Step 1: Write the failing test** (uses `demoSong()`)
```ts
const s = fromSong(demoSong());
it("one group holds all five tracks", () => { expect(s.groups).toHaveLength(1); expect(s.groups[0].trackIds).toHaveLength(5); });
it("sections follow Bar.section blocks", () => expect(s.arrangement.map(i => s.sections.find(d => d.id === i.defId)!.name)).toEqual(["Intro", "Strofa", "Ritornello", "Solo"]));
it("linked bars become two instances of one definition", () => { /* song with Bar.link on two blocks */ expect(s.sections).toHaveLength(1); expect(s.arrangement).toHaveLength(2); });
it("measure content length is exact", () => { /* sum lengthOf over bar 0 voice 0 equals rat(1,1) for 4/4 */ });
it("repeatEnd/ending/tempo carry over", () => { /* bar 7 repeatEnd 2 present as Measure.repeatEnd; tempo 108 becomes TempoEvent at segment 0 offset 0 */ });
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- core/fromSong`
- [x] **Step 3: Implement** `fromSong` in `app/src/core/fromSong.ts`: group id for all tracks, one `SectionDef` per distinct `Bar.link` (first occurrence is the definition, later ones only add `SectionInstance`), tied notes map `Note.tie`, `Beat.grace` maps to `{ notated: "before", performed: rat(0) }`, `written = concert = midiOf(track, note)`.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/core/fromSong.ts app/src/core/fromSong.test.ts && git commit -m "feat(core): lift the prototype song into the core score"`

### Task 4: Playback clamping of invalid measures in the prototype player
**Evidence:** `app/src/audio.ts:Player.scheduleBar` (`t < cap` skips late events, `Math.min(d, cap - t)` clamps the ring, nominal length from `barTicks`), `app/src/render.ts` over/under markers ("Battuta con troppe note", "Battuta incompleta"), commit 8d14eae
- [x] **Step 1: Write the failing test** n/a at the time; behaviour is pinned by Task 5 on the core
- [x] **Step 2: Run test to verify it fails** n/a
- [x] **Step 3: Implement** clamp rule inside `Player.scheduleBar` and marker in `render.ts`
- [x] **Step 4: Run test to verify it passes** verified by running the prototype
- [x] **Step 5: Commit** commit 8d14eae

### Task 5: Measure validity, pickup pairing and event extraction
**Evidence:** commit ba3d044
**Files:** Create `app/src/core/measures.ts`, `app/src/core/events.ts`; Test `app/src/core/measures.test.ts`, `app/src/core/events.test.ts`
**Interfaces:** Consumes `Measure`, `Voice`, `Rat`, `Diagnostic`, `diag`. Produces `nominal(m: Measure): Rat`, `performed(m: Measure): Rat` (declared for pickup/complement/partial, nominal otherwise), `voiceLength(v: Voice): Rat`, `validateMeasures(measures: Measure[], voices: Voice[][], profile: ValidationProfile): Diagnostic[]`, `interface NoteEvent { noteId: Id; start: Rat; len: Rat; concert: number }`, `extractEvents(measures: Measure[], voices: Voice[][]): { events: NoteEvent[][]; diagnostics: Diagnostic[] }` (one array per measure, ties resolved across measure boundaries, positions local to measure).
- [x] **Step 1: Write the failing test**
```ts
it("underfilled 4/4 keeps nominal length and adds no rest", () => {
  const r = run([q, q, q]); expect(performed(m44)).toEqual(rat(1)); expect(r.diag.map(d => d.code)).toEqual(["MEASURE_UNDERFILLED"]); expect(voices[0].beats).toHaveLength(3);
});
it("overfilled 4/4 keeps five quarters, skips the fifth in events", () => {
  const r = run([q, q, q, q, q]); expect(r.events[0]).toHaveLength(4); expect(r.diag.map(d => d.code)).toEqual(["MEASURE_OVERFILLED"]); expect(r.voices[0].beats).toHaveLength(5);
});
it("untied half note starting on beat 3 is truncated to the barline", () => { /* len rat(1,4), NOTE_CROSSES_BARLINE */ });
it("tied note across the barline is one sustained event of 1/2", () => { /* last quarter of bar 1 tied to first quarter of bar 2: event len rat(1,2), no diagnostic, continuation emits no event */ });
it("following measure start is unaffected by overfill", () => { /* offsets of bar 2 events unchanged */ });
it("pickup 1/4 plus complement 3/4 in 4/4 has no diagnostics", () => {});
it("pickup 1/4 plus complement 1/2 warns PICKUP_UNPAIRED; strict profile gives error", () => {});
it("partial measure 3/8 with three eighths is valid and not padded", () => { expect(performed(partial)).toEqual(rat(3, 8)); });
it("free measure never produces length diagnostics", () => {});
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- core/measures core/events`
- [x] **Step 3: Implement** the functions above in `measures.ts` and `events.ts`; events never mutate input; a tie links a note to the previous event on the same `string` or same `concert` pitch in the same voice index.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/core && git commit -m "feat(core): measure validity, pickup pairing and tie-aware event extraction"`

### Task 6a: Pitch and fingering edits in the prototype
**Evidence:** `app/src/model.ts:midiOf` (adds capo), `app/src/state.ts:setFret/place/repitch/shiftString`, `app/src/track.ts:remap` (modes "pitch" and "frets", counts `moved/changed/lost`, shown as preview in the track dialog), commits 8d14eae and ca054a5
- [x] **Step 1: Write the failing test** n/a (no TS test runner at the time); capo and remap behaviour re-pinned in 6b
- [x] **Step 2: Run test to verify it fails** n/a
- [x] **Step 3: Implement** `midiOf`, `place`, `repitch`, `remap` as listed
- [x] **Step 4: Run test to verify it passes** verified in the prototype dialog
- [x] **Step 5: Commit** commits 8d14eae, ca054a5

### Task 6b: Instrument context, transposition, fingering diagnostics, non-destructive retune
**Evidence:** commit 4c9b5d6
**Files:** Create `app/src/core/pitch.ts`; Test `app/src/core/pitch.test.ts`
**Interfaces:** Consumes `Note`, `Diagnostic`. Produces `interface Instrument { tuning: number[]; capo: number; transpose: number; fretCount: number; range: [number, number] }`, `concertOf(i: Instrument, string: number, fret: number): number`, `writtenOf(i: Instrument, concert: number): number`, `fingerings(i: Instrument, concert: number, taken: number[]): { string: number; fret: number }[]` (nearest to a hand position first), `editPitch(i, note, concert): { kind: "proposals"; options: ... } | { kind: "unplayable" }` (never mutates), `checkNote(i, note): Diagnostic[]`, `retune(notes: Note[], from: Instrument, to: Instrument, keep: "concert" | "position"): { notes: Note[]; preview: { changed: number; moved: number; unplayable: number }; diagnostics: Diagnostic[] }`.
- [x] **Step 1: Write the failing test**
```ts
const guitar = { tuning: [64, 59, 55, 50, 45, 40], capo: 0, transpose: -12, fretCount: 24, range: [40, 88] };
it("capo 2 raises the sounding open string, fret stays 0", () => { expect(concertOf({ ...guitar, capo: 2 }, 0, 0)).toBe(66); });
it("transpose -12 maps written 64 to concert 52", () => expect(writtenOf(guitar, 52)).toBe(64));
it("fret 25 on a 24-fret neck is kept and diagnosed", () => expect(checkNote(guitar, { string: 0, fret: 25 } as Note)[0].code).toBe("FINGERING_IMPOSSIBLE"));
it("editPitch returns unplayable and no mutation for a pitch below the range", () => { expect(editPitch(guitar, n, 30)).toEqual({ kind: "unplayable" }); });
it("retune keep=concert never drops a note", () => { const r = retune(notes, guitar, dropD, "concert"); expect(r.notes).toHaveLength(notes.length); expect(r.preview.unplayable).toBe(1); expect(r.diagnostics[0].code).toBe("FINGERING_IMPOSSIBLE"); });
it("retune keep=position changes concert pitch and keeps string/fret", () => {});
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- core/pitch`
- [x] **Step 3: Implement** the signatures in `app/src/core/pitch.ts`; port the nearest-fret and swap-search logic of `track.ts:remap` but retain unplayable notes with their old position instead of dropping them (change prototype `remap` to the same rule in Task 16).
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/core/pitch.ts app/src/core/pitch.test.ts && git commit -m "feat(core): instrument context, fingering diagnostics, non-destructive retune"`

### Task 7: Structure groups: shared by default, detach, rejoin
**Evidence:** commit d4818a9
**Files:** Create `app/src/core/groups.ts`; Test `app/src/core/groups.test.ts`
**Interfaces:** Consumes `Score`, `Result`, `makeIdGen`. Produces `addTrack(s: Score, track: Track, groupId?: Id): Result<Score>` (default group = first), `detachTracks(s: Score, trackIds: Id[]): Result<{ score: Score; groupId: Id }>`, `moveTrackToGroup(s: Score, trackId: Id, groupId: Id): Result<Score>`, `groupOf(s: Score, trackId: Id): StructureGroup`.
- [x] **Step 1: Write the failing test**
```ts
it("two tracks added by default share one group", () => { const s = addAll(score0(), [t1, t2]); expect(s.groups).toHaveLength(1); });
it("detaching one track creates a second group with independent copies of every section segment", () => {
  const r = detachTracks(s, [t2.id]); expect(r.ok && r.value.score.groups).toHaveLength(2);
  const { score, groupId } = r.value; const def = score.sections[0];
  expect(Object.keys(def.segments)).toHaveLength(2);
  expect(def.segments[groupId].measures[0].id).not.toBe(def.segments[score.groups[0].id].measures[0].id);
  expect(def.segments[groupId].measures[0].ts).toEqual([4, 4]);
});
it("every group has a segment in every section after detach", () => { /* sections x groups all present */ });
it("track content is kept for the detached track", () => { /* content[t2][newMeasureId] equals old voices by value */ });
it("unknown track id leaves the score untouched", () => expect(detachTracks(s, ["nope" as Id])).toMatchObject({ ok: false }));
it("a track is in exactly one group", () => { /* after moveTrackToGroup count of groups containing t2 is 1 */ });
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- core/groups`
- [x] **Step 3: Implement** in `app/src/core/groups.ts`; detach copies segments per section with fresh measure ids and re-keys the moved tracks' content (also inside `SectionInstance.trackOverrides`); removes empty groups.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/core/groups.ts app/src/core/groups.test.ts && git commit -m "feat(core): structure groups with detach and rejoin"`

### Task 8: Linked song sections and arrangement in the prototype
**Evidence:** `app/src/sections.ts:blocks/sections/assemble/propagate/lockedChange/linkTwins/carve`, `app/src/state.ts:moveSection/addSection(variation)/removeSection/detachSection/makeSection/renameSection`, `app/src/arrange.ts:openArrange` (dialog with move, linked duplicate, variation, detach, delete), `setRepeat` in `model.ts`, commits 327e746 and e48157f. Linked occurrences are kept equal by copying content (`propagate`), not by sharing one definition. Atomicity and undo via `state.ts:edit`.
- [x] **Step 1: Write the failing test** n/a (no test runner then); semantics re-pinned on the core in Tasks 9 and 10
- [x] **Step 2: Run test to verify it fails** n/a
- [x] **Step 3: Implement** the listed functions
- [x] **Step 4: Run test to verify it passes** verified in the arrange dialog
- [x] **Step 5: Commit** commits 327e746, e48157f

### Task 9: Arrangement operations on shared definitions
**Evidence:** commit 0e8984c
**Files:** Create `app/src/core/arrangement.ts`; Test `app/src/core/arrangement.test.ts`
**Interfaces:** Consumes `Score`, `Result`, `makeIdGen`. Produces `moveInstance(s, instanceId, toIndex): Result<Score>`, `swapInstances(s, a, b): Result<Score>`, `linkedDuplicate(s, instanceId, toIndex): Result<Score>`, `duplicateAsVariation(s, instanceId, toIndex): Result<Score>`, `deleteInstance(s, instanceId): Result<Score>` (a definition left with no occurrence is kept and listed by `unusedSections(s)`), `detachFully(s, instanceId): Result<Score>`, `detachTracks(s, instanceId, trackIds): Result<Score>` (moves content for those tracks into `SectionInstance.trackOverrides`), `instancePath(s, instanceId): Id[]`, `assertNoNesting(def: SectionDef): Diagnostic[]`.
- [x] **Step 1: Write the failing test**
```ts
it("move, swap, linked duplicate and delete never copy measure content", () => {
  for (const op of [moveInstance(s, i1, 2), swapInstances(s, i0, i2), linkedDuplicate(s, i1, 3), deleteInstance(s, i1)])
    expect(op.ok && op.value.sections.map(d => d.segments)).toEqual(s.sections.map(d => d.segments));
});
it("linked duplicate adds an occurrence of the same definition with a distinct instance path", () => { expect(instancePath(v, a)).not.toEqual(instancePath(v, b)); });
it("variation is an independent deep copy with provenance and no live link", () => {
  expect(v.sections.at(-1)).toMatchObject({ state: "editable", provenance: { sourceId: srcId, sourceRevision: 3 } });
  expect(v.sections.at(-1)!.name).not.toBe(src.name); expect(src2).toEqual(src);   // source unchanged, even when frozen
});
it("deleting one occurrence keeps a definition used elsewhere", () => {});
it("full detach makes an editable independent definition; source keeps its state", () => {});
it("selective detach copies only the selected track and leaves segments and other tracks linked", () => {
  expect(r.sections).toHaveLength(s.sections.length); expect(r.arrangement[0].trackOverrides![t2]).toBeDefined(); expect(r.arrangement[0].trackOverrides![t1]).toBeUndefined();
});
it("section markers move with the instance, global markers stay at their global position", () => {});
it("an op on an unknown instance returns an error and the same score reference", () => { expect(moveInstance(s, "x" as Id, 0)).toMatchObject({ ok: false }); });
it("a definition that contains a section instance is diagnosed as nesting", () => {});
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- core/arrangement`
- [x] **Step 3: Implement** each signature in `app/src/core/arrangement.ts`; every function validates ids first and returns a new `Score` or an error, so atomicity is by construction; variation names follow the prototype rule of `sections.ts:nextName` ("Chorus" then "Chorus 2").
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/core/arrangement.ts app/src/core/arrangement.test.ts && git commit -m "feat(core): arrangement operations on shared section definitions"`

### Task 10: Frozen sections and the edit guard
**Evidence:** commit 1317d5b
**Files:** Create `app/src/core/edit.ts`; Test `app/src/core/edit.test.ts`
**Interfaces:** Consumes `Score`, `SectionDef`, `Result`. Produces `type Edit = { sectionId: Id; kind: "note" | "rest" | "technique" | "marker" | "measure" | "meter" | "repeat" | "ending" | "segment"; apply: (def: SectionDef) => SectionDef }`, `applyEdit(s: Score, e: Edit): Result<Score>` (error code `SECTION_FROZEN`, message "section must first be unlocked"), `setSectionState(s: Score, sectionId: Id, state: "editable" | "frozen"): Result<Score>`.
- [x] **Step 1: Write the failing test**
```ts
it.each(["note", "rest", "technique", "marker", "measure", "meter", "repeat", "ending", "segment"] as const)("frozen rejects %s edits and leaves the score untouched", kind => {
  const r = applyEdit(frozen, { sectionId, kind, apply: d => ({ ...d, name: "x" }) });
  expect(r).toMatchObject({ ok: false, error: { code: "SECTION_FROZEN" } });
});
it("rejected edit returns without a new score object", () => { expect(frozenBefore).toBe(frozenAfter); });
it("every linked occurrence presents the same frozen state", () => { /* both instances resolve to one def with state frozen */ });
it("arrangement ops still work on a frozen occurrence", () => { /* move, swap, linkedDuplicate, deleteInstance all ok */ });
it("freeze then unfreeze restores editability", () => {});
it("variation and full detach of a frozen section start editable", () => {});
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- core/edit`
- [x] **Step 3: Implement** `applyEdit` (bumps `SectionDef.revision` on success) and `setSectionState` in `app/src/core/edit.ts`.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/core/edit.ts app/src/core/edit.test.ts && git commit -m "feat(core): frozen sections reject internal edits atomically"`

### Task 11a: Repeat and alternate-ending expansion at bar level
**Evidence:** `app/src/audio.ts:performance_` (repeatStart, repeatEnd count, `ending` pass lists), `app/src/model.ts:setRepeat`, commits 8d14eae and cc40bf3. Delivered behaviour has no test; the characterization test is Step 1 of Task 11b.
- [x] **Step 3: Implement** `performance_` order expansion
- [x] **Step 1: Write the failing test** moved to 11b
- [x] **Step 2: Run test to verify it fails** moved to 11b
- [x] **Step 4: Run test to verify it passes** moved to 11b
- [x] **Step 5: Commit** moved to 11b

### Task 11b: Flow expansion with reverse mapping and diagnostics
**Evidence:** commit 27db1f3
**Files:** Create `app/src/core/flow.ts`; Test `app/src/core/flow.test.ts`
**Interfaces:** Consumes `Measure[]`, `Diagnostic`. Produces `interface BarOccurrence { measureId: Id; index: number; pass: number; repeatDepth: number }`, `expandFlow(measures: Measure[], limit?: number): { order: BarOccurrence[]; diagnostics: Diagnostic[] }` (default limit 100000, never silently truncates).
- [x] **Step 1: Write the failing test**
```ts
it("repeat 2x over bars 4..7 of the demo expands as the prototype does", () => {
  expect(expandFlow(m16).order.map(o => o.index)).toEqual([...range(0, 7), ...range(4, 7), ...range(8, 15)]);
  /* and equals performance_(demoSong()).map(o => o.bar) */
});
it("alternate endings A B C(1) D(2) E with repeatEnd 2 on C give A B C A B D E", () => {});
it("pass numbers are recorded", () => { expect(order.filter(o => o.index === 4).map(o => o.pass)).toEqual([1, 2]); });
it("an ending for pass 3 with repeat count 2 is FLOW_UNREACHABLE and not played", () => {});
it("repeatEnd without a start repeats from the section start and is FLOW_MALFORMED", () => {});
it("repeat count 0, negative or Infinity is FLOW_MALFORMED and expands once", () => {});
it("a loop that exceeds the limit returns FLOW_NONTERMINATING with the partial order", () => {});
it("is deterministic", () => expect(expandFlow(m)).toEqual(expandFlow(m)));
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- core/flow`
- [x] **Step 3: Implement** `expandFlow` in `app/src/core/flow.ts` with the same pass/start rules as `performance_` plus diagnostics; do not mutate input.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/core/flow.ts app/src/core/flow.test.ts && git commit -m "feat(core): repeat and ending expansion with diagnostics and pass numbers"`

### Task 12: Synchronization anchors and mismatch validation
**Evidence:** commit 1746b01
**Files:** Create `app/src/core/sync.ts`; Test `app/src/core/sync.test.ts`
**Interfaces:** Consumes `expandFlow`, `performed`, `Rat`. Produces `interface Anchor { id: Id; syncId: string; measureId: Id; offset: Rat }`, `interface AnchorOccurrence { syncId: string; groupId: Id; at: Rat; instancePath: Id[]; nth: number }`, `anchorOccurrences(s: Score): Map<Id, AnchorOccurrence[]>` (per group, in performance order, with implicit `score-start`, `score-end`, and per-instance `entry`/`exit`), `validateSync(s: Score): { mismatches: SyncMismatch[]; firstIncompatible: Rat | null; diagnostics: Diagnostic[] }`, `interface SyncMismatch { syncId: string; nth: number; early: Id; late: Id; by: Rat; paths: Record<Id, number[]> }`.
- [x] **Step 1: Write the failing test**
```ts
it("different meters with equal expanded duration agree", () => { /* G1: 2 bars 6/8, G2: 2 bars 3/4 between entry and exit */ expect(validateSync(s).mismatches).toEqual([]); });
it("4 bars of 4/4 against 4 bars of 3/4 mismatch by 1 whole; group B arrives early", () => {
  expect(m[0]).toMatchObject({ early: gB, late: gA, by: rat(1) });
});
it("repeat counts differ: G1 plays a 4-bar section x2, G2 x1 -> mismatch at the section exit with both paths", () => {});
it("an anchor missing from one group is a mismatch at the first unmatched occurrence", () => {});
it("repeated occurrences of one syncId pair in performance order", () => { expect(occ.get(g1)!.map(o => o.nth)).toEqual([1, 2]); });
it("linked instances give one syncId several occurrences with distinct instance paths", () => {});
it("validation never edits the score", () => { expect(s).toEqual(structuredClone(s)); });
it("firstIncompatible is the start of the first mismatching span", () => {});
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- core/sync`
- [x] **Step 3: Implement** in `app/src/core/sync.ts`; compare cumulative expanded rational positions between consecutive shared anchors; no time stretching or padding.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/core/sync.ts app/src/core/sync.test.ts && git commit -m "feat(core): synchronization anchors and mismatch validation"`

### Task 13: Global tempo map on segment coordinates
**Evidence (partial):** `Bar.tempo` in `app/src/model.ts` and the backward tempo search in `app/src/audio.ts:performance_` give bar-start tempo changes, commit 8d14eae. The unchecked steps cover the spec addressing and diagnostics.
**Evidence:** commit ac6cc8c
**Files:** Create `app/src/core/tempo.ts`; Test `app/src/core/tempo.test.ts`
**Interfaces:** Consumes `Rat`, `anchorOccurrences`. Produces `interface TempoEvent { id: Id; segment: number; offset: Rat; bpm: number; transition: { kind: "step" } | { kind: "ramp"; toBpm: number } }` (`bpm` is quarter notes per minute; `segment` indexes the global segments between consecutive anchor occurrences), `localToGlobal(s: Score, groupId: Id, measureId: Id, local: Rat, instancePath?: Id[]): { segment: number; offset: Rat } | null`, `resolveTempo(segments: { len: Rat }[], events: TempoEvent[], profile): { seconds: number[]; diagnostics: Diagnostic[] }`, `secondsFor(len: Rat, bpmStart: number, bpmEnd?: number): number`.
- [x] **Step 1: Write the failing test**
```ts
it("whole-note segment, 120 bpm then 60 bpm at offset 1/2 lasts 3 s", () => { expect(resolve([{ len: rat(1) }], [e(0, rat(0), 120), e(0, rat(1, 2), 60)]).seconds[0]).toBeCloseTo(3, 9); });
it("ramp 120 to 60 over one whole note lasts 4*ln(2) s", () => { expect(secondsFor(rat(1), 120, 60)).toBeCloseTo(4 * Math.log(2), 9); });
it("an event beyond the shared segment length is kept and TEMPO_UNREACHABLE", () => { expect(r.diagnostics[0].code).toBe("TEMPO_UNREACHABLE"); expect(events).toContainEqual(original); });
it("two events at the same position with different bpm are TEMPO_CONFLICT", () => {});
it("an edit initiated from group B local position maps to the same global event as group A", () => { expect(localToGlobal(s, gA, mA, rat(1, 2))).toEqual(localToGlobal(s, gB, mB, rat(1, 2))); });
it("ids carry no assumption of a single tempo map", () => { expect(e.id).toMatch(/^tempo/); /* map id optional */ });
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- core/tempo`
- [x] **Step 3: Implement** in `app/src/core/tempo.ts`; step seconds = `(len * 4) * 60 / bpm`; ramp is linear in bpm over the span with closed form `240 * len / (b1 - b0) * ln(b1 / b0)`; unreachable events are reported, never relocated.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/core/tempo.ts app/src/core/tempo.test.ts && git commit -m "feat(core): global tempo map on segment coordinates"`

### Task 14: Compiler to a linear performance plan with reverse mapping
**Evidence:** commit 2e27c70
**Files:** Create `app/src/core/compile.ts`; Test `app/src/core/compile.test.ts`
**Interfaces:** Consumes `expandFlow`, `validateMeasures`, `extractEvents`, `validateSync`, `anchorOccurrences`. Produces `interface Occurrence { id: string; start: Rat; len: Rat; groupId: Id; measureId: Id; instancePath: Id[]; pass: number; trackEvents: Record<Id, NoteEvent[]> }`, `interface PerformancePlan { occurrences: Occurrence[]; segments: { start: Rat; len: Rat }[]; diagnostics: Diagnostic[]; combinedLimit: Rat | null }`, `compile(s: Score): PerformancePlan` (steps 1 to 6 and 9 of the spec pipeline; no clock time yet).
- [x] **Step 1: Write the failing test**
```ts
it("linked section used twice yields two occurrence runs with different instance paths and equal measure ids", () => {});
it("repeats expand with pass numbers and reverse map to the written measure, group, track and local position", () => { expect(o.trackEvents[t1][0].start).toEqual(rat(0)); });
it("two groups with different meters and equal duration compile into one plan, one occurrence list per group", () => {});
it("compile is deterministic and independent of record key order", () => { expect(compile(s)).toEqual(compile(shuffleKeys(s))); });
it("compile does not mutate the score", () => { expect(s).toEqual(structuredClone(s)); });
it("diagnostics from measure, flow and sync stages are all present, none repaired", () => {});
it("a group that is silent in a section still has timed occurrences", () => {});
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- core/compile`
- [x] **Step 3: Implement** `compile` in `app/src/core/compile.ts`: sort by arrangement index and group order, never by object key order.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/core/compile.ts app/src/core/compile.test.ts && git commit -m "feat(core): deterministic compiler to a performance plan"`

### Task 15: Derived clock time and occurrence-specific markers
**Evidence:** commit 8b6ba1b
**Files:** Modify `app/src/core/compile.ts`; Create `app/src/core/clock.ts`; Test `app/src/core/clock.test.ts`
**Interfaces:** Consumes `PerformancePlan`, `resolveTempo`, `SectionMarker`, `GlobalMarker`. Produces `interface Timed<T> { t0: number; t1: number; ref: T }`, `interface MarkerOccurrence { markerId: Id; clock: number; pass: number; instancePath: Id[] }`, `withClock(plan: PerformancePlan, tempo: TempoEvent[]): { occurrences: Timed<Occurrence>[]; total: number; anchors: { syncId: string; clock: number }[]; markers: MarkerOccurrence[]; diagnostics: Diagnostic[] }`, `markerTime(c, markerId, selected: { pass: number; instancePath: Id[] }): number | null`.
- [x] **Step 1: Write the failing test**
```ts
it("marker in a section repeated twice has two occurrences with different clock times and one written reference", () => {
  const m = c.markers.filter(x => x.markerId === mk); expect(m).toHaveLength(2); expect(m[1].clock).toBeGreaterThan(m[0].clock);
});
it("marker in a linked section used twice gets two instance paths", () => {});
it("markerTime returns the time of the selected occurrence only", () => {});
it("changing a tempo event recomputes every later marker time", () => { expect(after.markers[1].clock).toBeCloseTo(before.markers[1].clock * 2, 6); });
it("deleting a repeat shortens total and drops the second occurrence", () => {});
it("total equals the sum of occurrence durations at 120 bpm: 4 bars of 4/4 = 8 s", () => expect(c.total).toBeCloseTo(8, 9));
it("parity: demo song bar starts equal performance_ starts", () => {});
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- core/clock`
- [x] **Step 3: Implement** `withClock` and `markerTime` in `app/src/core/clock.ts`; clock never stored in the `Score`.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/core/clock.ts app/src/core/clock.test.ts app/src/core/compile.ts && git commit -m "feat(core): derived clock time and per-pass marker occurrences"`

### Task 16: Combined vs solo playback range and player wiring
**Evidence:** commit b80c8c5
**Files:** Create `app/src/core/playback.ts`; Modify `app/src/audio.ts` (replace `performance_` body by an adapter), `app/src/track.ts` (`remap` keeps unplayable notes); Test `app/src/core/playback.test.ts`
**Interfaces:** Consumes `PerformancePlan`, `withClock`, `fromSong`. Produces `playbackRange(plan: PerformancePlan, mode: "combined" | { solo: Id }): { occurrences: Occurrence[]; stoppedAt: Rat | null; diagnostic: Diagnostic | null }`, `toOccurrences(song: Song): { bar: number; start: number; dur: number; spq: number }[]` (same shape as `audio.ts:Occurrence`).
- [x] **Step 1: Write the failing test**
```ts
it("combined playback stops at the first incompatible sync point with SYNC_MISMATCH", () => { expect(r.stoppedAt).toEqual(rat(4)); expect(r.diagnostic!.code).toBe("SYNC_MISMATCH"); });
it("solo playback of either group plays to its own end", () => { expect(playbackRange(plan, { solo: gA }).stoppedAt).toBeNull(); });
it("toOccurrences(demoSong()) equals performance_(demoSong()) for bar, start and dur", () => {});
it("tempo from Bar.tempo is preserved: bar 8 of the demo starts at 116 bpm", () => {});
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- core/playback`
- [x] **Step 3: Implement** `playbackRange` and `toOccurrences` in `app/src/core/playback.ts`; make `performance_` call `toOccurrences`; remove the `order.length < 5000` guard; apply the Task 6b retain-and-diagnose rule in `remap`. Verify `pnpm --dir app exec tsc --noEmit && pnpm --dir app exec vite build`.
- [x] **Step 4: Run test to verify it passes** `pnpm --dir app test` all green plus the type check and build above.
- [x] **Step 5: Commit** `git add app/src/core/playback.ts app/src/core/playback.test.ts app/src/audio.ts app/src/track.ts && git commit -m "feat(core): playback range and player uses compiled plan"`

### Task 17a: Atomic undoable edits in the prototype
**Evidence:** `app/src/state.ts:edit/undo/redo` (before and after snapshots, 1000 entries, one undo step per edit including `propagate` to linked occurrences, rollback in the `lockedChange` branch), `app/src/snapshot.ts:snapshot/restore` (structural sharing), commit 8d14eae and 327e746
- [x] **Step 1: Write the failing test** n/a
- [x] **Step 2: Run test to verify it fails** n/a
- [x] **Step 3: Implement** `edit`, `swap`, `snapshot`, `restore`
- [x] **Step 4: Run test to verify it passes** verified in the prototype
- [x] **Step 5: Commit** commits 8d14eae, 327e746

### Task 17b: Semantic operation log
**Evidence:** commit a7097fc
**Files:** Create `app/src/core/oplog.ts`; Test `app/src/core/oplog.test.ts`
**Interfaces:** Consumes `Score`, `Result`, the operations of Tasks 7, 9, 10. Produces `type Op = { kind: "move" | "swap" | "linkedDuplicate" | "variation" | "deleteInstance" | "detach" | "detachTracks" | "freeze" | "unfreeze" | "edit" | "groupDetach"; args: Record<string, unknown> }`, `interface LogEntry { id: Id; op: Op; author: string; revision: number; touched: Id[]; before: Score; after: Score }`, `run(s: Score, op: Op, author: string, log: LogEntry[]): Result<{ score: Score; log: LogEntry[] }>`, `undo(log: LogEntry[]): { score: Score; log: LogEntry[] } | null`, `redo(...)` likewise.
- [x] **Step 1: Write the failing test**
```ts
it("freeze is logged with author and is one undo step", () => { expect(log[0]).toMatchObject({ op: { kind: "freeze" }, author: "ana" }); expect(undo(log)!.score.sections[0].state).toBe("editable"); });
it("a rejected frozen edit appends nothing to the log", () => { expect(r.ok).toBe(false); expect(log).toHaveLength(n); });
it("an op touching two linked occurrences and two groups undoes in one step", () => {});
it("entries address entities by stable id, not by index", () => { expect(log[0].touched).toContain(instanceId); });
it("undo then redo returns a deep-equal score", () => {});
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- core/oplog`
- [x] **Step 3: Implement** `run`, `undo`, `redo` in `app/src/core/oplog.ts` by dispatching to the pure functions and storing before/after references (structural sharing keeps this cheap).
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/core/oplog.ts app/src/core/oplog.test.ts && git commit -m "feat(core): semantic operation log with atomic undo and redo"`

### Task 18: Lossless interim snapshot of invalid provisional material
**Evidence:** commit a53b3dd
**Files:** Create `app/src/core/snapshotJson.ts`; Test `app/src/core/snapshotJson.test.ts`
**Interfaces:** Consumes `Score`, `compile`. Produces `toJson(s: Score): string` and `fromJson(text: string): Result<Score>` (interim recovery format only; the final file format is a deferred spec), preserving unknown fields under `extra`.
- [x] **Step 1: Write the failing test**
```ts
it("an overfilled measure, an unreachable tempo event, a frozen section and a lone pickup round trip deep-equal", () => { expect(fromJson(toJson(s))).toEqual({ ok: true, value: s }); });
it("compile diagnostics are identical before and after the round trip", () => { expect(compile(back).diagnostics).toEqual(compile(s).diagnostics); });
it("a note with string/fret and concert pitch that disagree survives", () => {});
it("unknown future fields are kept under extra", () => {});
it("truncated JSON returns an error and never a partial score", () => { expect(fromJson(toJson(s).slice(0, 40))).toMatchObject({ ok: false }); });
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- core/snapshotJson`
- [x] **Step 3: Implement** `toJson` (stable key order, rationals as `[n, d]`) and `fromJson` in `app/src/core/snapshotJson.ts`; no validation repairs.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/core/snapshotJson.ts app/src/core/snapshotJson.test.ts && git commit -m "feat(core): lossless interim snapshot for invalid provisional material"`
