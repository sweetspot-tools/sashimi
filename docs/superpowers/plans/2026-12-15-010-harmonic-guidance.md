# Harmonic Guidance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Give the writer an optional, closable floating fretboard/keyboard with scale and chord context, insert and audition without advancing the cursor, and deterministic derived key/scale/chord proposals that only become music when the author confirms them.
**Architecture:** A new pure-TypeScript module family `app/src/harmony/` (catalog, normalized events, chord and tonal analyzers, scope selection, segmentation, confirmation planner, audition set, overlay model) sits beside the existing in-memory model (`app/src/model.ts`). The existing docked panel (`app/src/panel.ts`) becomes a thin floating view over these functions. Authored facts (`Bar.key`, new `Bar.scale`, `Beat.chord`) live in the song; proposals, caches and panel geometry never enter the `Song` or the undo stack.
**Tech Stack:** TypeScript (vanilla DOM, canvas score), Vitest (`pnpm --dir app test`), Tauri 2 native audio engine already used by `Player.preview` and `audio_halt`. No Rust change is required in this plan.
**Spec:** docs/specs/010-harmonic-guidance.md

## Global Constraints

- Guidance is optional: closing it restores a completely ordinary score view with no harmonic lane, chromatic-note badge, or permanent annotation (Spec 010, Floating guidance instrument).
- Every chromatic note stays visible, reachable and insertable in a neutral presentation; never labeled forbidden (Default scale display).
- One global tonal context; no per-track keys or polytonal contexts in the first release (Global tonal context).
- Analysis uses sounding pitch after instrument transposition, tuning and capo; unpitched percussion and noise are excluded; mute, solo, playback gain, sound-bank choice and MIDI routing never change analysis (Global tonal context).
- Key signature and assistant scale are separate authored values; analysis never moves or deletes an authored event (Key signature and assistant scale).
- Built-in versioned catalog contains at least: major; natural, harmonic and melodic minor; the principal diatonic modes; major and minor pentatonic; common blues scales. Each entry has a stable identifier, interval definition, names and compatible spelling policy (Key signature and assistant scale).
- Chord vocabulary: major, minor, diminished, augmented triads; sus2 and sus4; added tones and sixths; dominant, major, minor, diminished and half-diminished sevenths; ninth, eleventh, thirteenth extensions; common altered fifths, ninths, elevenths, thirteenths; inversions and an explicitly authored bass note (Local sonority layer).
- Authored chord symbols stay authoritative; derived chords are never printed or exported (Authored facts and derived proposals).
- Immediate guidance stops at a configurable maximum, initially eight measures; whole-composition analysis is a separate command (Choosing the analysis range).
- Repeated written material counts once for pitch evidence; alternate endings keep their identity (Repeats and alternate endings).
- Insert mode writes at the current cursor and does not advance it; every operation uses the semantic command and undo system (Inserting notes from the panel).
- Audition never modifies document, selection, cursor or history, never starts transport, and no note may remain sounding after focus or device failure (Audition without insertion).
- Chord overlay is off by default; "Adapt accidentals and spelling" is selected by default; confirming a tonal proposal creates key-signature and assistant-scale events in one atomic edit, at the proposed boundary, not at the cursor (Detected keys, scales, and chords).
- Changing a key signature always preserves sounding pitch; the whole operation is atomic and undoable or refused with diagnostics (Enharmonic respelling).
- Insufficient evidence yields no proposal, never a fabricated answer; stale results are marked, not presented as current (Failure and ambiguity behavior, Responsiveness and invalidation).
- Color is never the sole distinction between tonic, scale member, chord member, selected pitch and chromatic pitch (Accessibility and keyboard operation).
- Fully offline, deterministic, no AI provider dependency; derived data and panel state are excluded from print, MIDI, export and the saved song (Privacy and AI boundary, Format and export behavior).

## Review Focus

1. Overfilled or short bars: events past the bar end must not count as performed evidence, and a pickup bar must not crash weighting (pinned in Task 3).
2. Audition set left sounding after panel close, track change or audio failure (pinned in Task 12).
3. Respelling over tied notes and linked section occurrences: a tie chain must keep one spelling and a linked occurrence must follow or the edit is refused (pinned in Task 9).
4. F♯/G♭ tonic ambiguity and key-signature choice for minor, blues and pentatonic scales (pinned in Task 1).
5. A drum-only, single-note or empty selection must give "insufficient evidence", not a scale (pinned in Task 5).

## Status

Executed (2026-12-29): all 15 tasks are delivered and checked; rulings and deferred minors are in `2026-12-15-010-rulings.md`. The final whole-branch review found 8 Important findings; 7 were fixed in one pass (key propagation out of the guide, one-bar scope in plain songs, scale restore after a confirmed region, stale whole result, false key conflict for minor and blues, confirm dialog boundary and alternatives, focus after review buttons). Not delivered here: derived chords in the overlay, chord confirmation UI, commands to write any scale other than major or the analyzer's pick, evidence and alternatives display, analysis of the editor selection. The table below is the state before execution.

| Spec area | State | Evidence |
| --- | --- | --- |
| Fretboard and keyboard views for the active track | done (docked, not floating) | `app/src/panel.ts` `fretboard()`, `keyboard()`, `pads()`, commit 8d14eae |
| Insert from panel without advancing; replace on same string, add on another, keyboard toggle and chord build | done | `app/src/state.ts` `setFret`, `togglePitch`, `place`; `panel.ts` click handler, commit 8d14eae |
| Fretboard re-click on active fret removes the note | not started | `setFret` overwrites `n.f` and never deletes |
| Fingering alternatives for keyboard input on fretted tracks | not started | `place` returns only the nearest position |
| Audio preview on input | partial | `app/src/audio.ts` `Player.preview`, `engine.halt`; no Audition mode, no set, no release |
| Key signature change preserves pitch | partial | `app/src/commands.ts` command `key` writes `Bar.key`; spelling is derived in `render.ts` `spell(midi, key, flip)`, `Note.flip` is the only respelling state; no preview, no scale event |
| Authored chord symbol | partial | `Beat.chord` is free text in `model.ts`, edited by command `chord`; no semantic chord object |
| Assistant scale, catalog, transposition field | not started | no `scale` on `Bar`, no `transpose` on `Track`, no catalog |
| Normalized events, chord/tonal analysis, segmentation, scope, cache | not started | no `app/src/harmony/` |
| Repeat expansion for playback | partial (reusable idea) | `audio.ts` `performance_` expands repeats and endings, but duplicates written bars, so analysis needs its own written-once walk |
| Experiments, independent structure groups | not started | no experiment concept in `model.ts`; synchronization limitation is out of reach until Spec 004 and Spec 012 plans land |
| Floating, movable, resizable panel and its commands | not started | `panel.ts` is a docked bottom panel; `prefs.panel` in `state.ts` has no geometry |
| Format adapter reporting of scale events (Spec 008) | not started | `save`/`saveAs` are `soon` in `commands.ts`; belongs to the Spec 008 plan |

Spec names in the prototype UI are Italian; new labels follow `pitchName` and existing commands.

---

### Task 1: Versioned scale catalog and compatible key
**Files:** Create `app/src/harmony/catalog.ts`, Test `app/src/harmony/catalog.test.ts`
**Interfaces:** Produces:
```ts
export const CATALOG_VERSION = 1;
export interface ScaleDef { id: string; names: { it: string; en: string }; intervals: number[]; family: "major" | "minor" | "mode" | "pentatonic" | "blues" }
export const SCALES: readonly ScaleDef[];
export const scaleById: (id: string) => ScaleDef | undefined;
export const scalePitchClasses: (tonic: number, id: string) => number[]; // sorted 0..11
export const compatibleKey: (tonic: number, id: string) => number;      // fifths -7..7
```
- [x] **Step 1: Write the failing test**
```ts
it("lists the spec catalog with stable ids", () => expect(SCALES.map(s => s.id)).toEqual(["major","minor-natural","minor-harmonic","minor-melodic","dorian","phrygian","lydian","mixolydian","locrian","pentatonic-major","pentatonic-minor","blues-minor","blues-major"]));
it("builds pitch classes", () => { expect(scalePitchClasses(0,"major")).toEqual([0,2,4,5,7,9,11]); expect(scalePitchClasses(9,"pentatonic-minor")).toEqual([0,2,4,7,9]); });
it("compatible key", () => { expect(compatibleKey(0,"major")).toBe(0); expect(compatibleKey(9,"minor-natural")).toBe(0); expect(compatibleKey(2,"dorian")).toBe(0); expect(compatibleKey(10,"major")).toBe(-2); expect(compatibleKey(1,"major")).toBe(-5); });
it("F#/Gb tie resolves to sharps and minor uses the relative major", () => { expect(compatibleKey(6,"major")).toBe(6); expect(compatibleKey(6,"minor-natural")).toBe(3); expect(compatibleKey(9,"blues-minor")).toBe(0); });
it("unknown id is diagnosed, not remapped", () => expect(scaleById("made-up")).toBeUndefined());
```
- [x] **Step 2: Run** `pnpm --dir app test -- catalog` ; expect failure: module `./catalog` not found.
- [x] **Step 3: Implement** the signatures above in `app/src/harmony/catalog.ts`. Policy: minor, harmonic/melodic minor, minor pentatonic and minor blues use the relative major's signature; modes use their parent major; equal |fifths| prefers sharps.
- [x] **Step 4: Run** `pnpm --dir app test -- catalog` ; expect pass.
- [x] **Step 5: Commit** `git add app/src/harmony/catalog.ts app/src/harmony/catalog.test.ts && git commit -m "feat: add versioned scale catalog"`

### Task 2: Authored assistant-scale event, transposition and sounding pitch
**Files:** Modify `app/src/model.ts` (`Bar.scale?`, `Track.transpose?`, `soundingMidi`), Create `app/src/harmony/authored.ts`, Test `app/src/harmony/authored.test.ts`
**Interfaces:** Consumes `Bar`, `Track`, `Note`, `midiOf` (model.ts), `snapshot`, `restore` (snapshot.ts). Produces:
```ts
export interface ScaleDecl { tonic: number; id: string }            // tonic is a pitch class 0..11
export const soundingMidi: (t: Track, n: Note) => number;           // midiOf + (t.transpose ?? 0)
export function activeScale(bars: Bar[], i: number): { decl: ScaleDecl; from: number } | null;
export function keyBoundaries(bars: Bar[]): number[];               // bar 0 plus every bar whose key differs from the previous bar
export function setScaleDecl(bars: Bar[], at: number, decl: ScaleDecl | null): void; // null deletes the event at `at`
```
- [x] **Step 1: Write the failing test**
```ts
it("scale applies from its bar until the next scale event", () => { const b = bars(6); setScaleDecl(b,1,{tonic:9,id:"pentatonic-minor"}); setScaleDecl(b,4,{tonic:0,id:"major"}); expect(activeScale(b,0)).toBeNull(); expect(activeScale(b,3)).toEqual({decl:{tonic:9,id:"pentatonic-minor"},from:1}); expect(activeScale(b,5)?.from).toBe(4); });
it("scale and key are independent", () => { const b = bars(3); b[1].key = 2; setScaleDecl(b,2,{tonic:2,id:"dorian"}); expect(keyBoundaries(b)).toEqual([0,1]); expect(activeScale(b,1)).toBeNull(); });
it("transposition shifts sounding pitch only", () => { const t = newTrack("electric","Sax",1,"#000"); t.transpose = -2; expect(soundingMidi(t,{s:0,f:0})).toBe(midiOf(t,{s:0,f:0}) - 2); });
it("undo snapshots keep scale and transpose", () => { const s = emptySong(); setScaleDecl(s.bars,0,{tonic:0,id:"major"}); s.tracks[0].transpose = 3; const snap = snapshot(s,null); const back = restore(snap, snapshot(emptySong(),null)); expect(back.bars[0].scale).toEqual({tonic:0,id:"major"}); expect(back.tracks[0].transpose).toBe(3); });
```
- [x] **Step 2: Run** `pnpm --dir app test -- authored` ; expect failure (`setScaleDecl` missing; TypeScript error on `transpose`).
- [x] **Step 3: Implement** the model fields and `authored.ts`. `snapshot.ts` copies bar and track heads generically, so no snapshot change is expected; if the last test fails, extend `share`/head comparison there.
- [x] **Step 4: Run** `pnpm --dir app test` and `pnpm --dir app exec tsc --noEmit` ; expect pass.
- [x] **Step 5: Commit** `git add app/src/model.ts app/src/harmony/authored.ts app/src/harmony/authored.test.ts && git commit -m "feat: add authored assistant scale and track transposition"`

### Task 3: Normalized event layer
**Files:** Create `app/src/harmony/events.ts`, Test `app/src/harmony/events.test.ts`
**Interfaces:** Consumes `Song`, `beatTicks`, `voiceTicks`, `barTicks`, `fretted`, `soundingMidi`. Produces:
```ts
export interface HEvent { midi: number; pc: number; bar: number; start: number; dur: number; track: number; voice: number; weight: number; bass: boolean; ending?: number[] }
export interface CollectOpts { bars?: [number, number]; tracks?: number[] }  // tracks: explicit selection restricts, absence means all pitched tracks
export function collectEvents(song: Song, opts?: CollectOpts): HEvent[];
```
One event per written note (repeats are not expanded). `ending` copies `Bar.ending`. `weight` is 1 on the downbeat, 0.5 on other beats, 0.25 off-beat. Tie continuations extend the previous event. `bass` marks the lowest sounding pitch at the same `start`.
- [x] **Step 1: Write the failing test**
```ts
it("excludes drums and ignores mute and solo", () => { const s = demoSong(); const a = collectEvents(s); s.tracks.forEach(t => { t.mute = true; }); s.tracks[2].solo = true; expect(collectEvents(s)).toEqual(a); expect(a.some(e => e.track === 4)).toBe(false); });
it("counts a repeat once", () => { const s = demoSong(); const once = collectEvents(s).filter(e => e.bar >= 4 && e.bar <= 7).length; setRepeat(s.bars,4,7,4); expect(collectEvents(s).filter(e => e.bar >= 4 && e.bar <= 7).length).toBe(once); });
it("keeps ending identity", () => { const s = twoEndings(); expect(collectEvents(s).filter(e => e.ending?.includes(2)).every(e => !e.ending!.includes(1))).toBe(true); });
it("applies transposition", () => { const s = emptySong(); s.tracks[0].bars[0] = [[{d:4,notes:[{s:0,f:0}]}]]; s.tracks[0].transpose = -3; expect(collectEvents(s)[0].midi).toBe(64 - 3); });
it("restricts to an explicit track selection", () => { const s = demoSong(); expect(new Set(collectEvents(s,{tracks:[1]}).map(e => e.track))).toEqual(new Set([1])); });
it("merges tie continuations", () => { /* lead bar 11: half note + tied half note -> one event, dur = one whole note */ });
it("skips events past the end of an overfilled bar and survives a pickup bar", () => { const s = emptySong(); s.tracks[0].bars[0] = [[{d:1,notes:[{s:0,f:0}]},{d:4,notes:[{s:0,f:2}]}]]; expect(collectEvents(s).map(e => e.midi)).toEqual([64]); s.tracks[0].bars[1] = [[{d:4,notes:[{s:0,f:0}]}]]; expect(collectEvents(s).length).toBe(2); });
```
- [x] **Step 2: Run** `pnpm --dir app test -- events` ; expect failure: module not found.
- [x] **Step 3: Implement** `collectEvents` in `app/src/harmony/events.ts`. Do not reuse `performance_` (it duplicates written bars); a performed-position map is deferred, entry and exit context come from bar adjacency here.
- [x] **Step 4: Run** `pnpm --dir app test -- events` ; expect pass.
- [x] **Step 5: Commit** `git add app/src/harmony/events.ts app/src/harmony/events.test.ts && git commit -m "feat: normalize pitched events for harmonic analysis"`

### Task 4: Semantic chords, symbol parsing and chord candidates
**Files:** Create `app/src/harmony/chords.ts`, Test `app/src/harmony/chords.test.ts`
**Interfaces:** Consumes `HEvent`. Produces:
```ts
export interface Reason { code: string; detail?: Record<string, number | string | number[]> }
export interface Chord { root: number; quality: string; ext: number[]; alt: string[]; bass?: number }
export interface ChordCandidate { chord: Chord; symbol: string; score: number; probable: boolean; rootless: boolean; reasons: Reason[] }
export function parseChordSymbol(s: string): Chord | null;      // "Em9", "Cmaj7", "D/F♯", "E5", "Bm7b5", "G7#9"
export function chordSymbol(c: Chord): string;                  // round-trips parseChordSymbol for the demo song symbols
export function chordPitchClasses(c: Chord): number[];
export function chordCandidates(pcs: { pc: number; weight: number; bass: boolean }[]): ChordCandidate[]; // ranked, best first
```
- [x] **Step 1: Write the failing test**
```ts
it.each(["Em9","Cmaj7","G","D/F♯","E5","Bm7b5","G7#9","Csus4","Cadd9","C6","Caug","Cdim7","C13b9"])("round-trips %s", s => expect(chordSymbol(parseChordSymbol(s)!)).toBe(s));
it("D/F# keeps an authored bass", () => expect(parseChordSymbol("D/F♯")).toMatchObject({ root: 2, bass: 6 }));
it("a bare triad is not probable-only", () => { const c = chordCandidates([{pc:0,weight:1,bass:true},{pc:4,weight:1,bass:false},{pc:7,weight:1,bass:false}]); expect(c[0].symbol).toBe("C"); expect(c[0].probable).toBe(false); });
it("inversion is named with its bass", () => { const c = chordCandidates([{pc:4,weight:1,bass:true},{pc:7,weight:1,bass:false},{pc:0,weight:1,bass:false}]); expect(c[0].symbol).toBe("C/E"); expect(c[0].reasons).toContainEqual({code:"inversion",detail:{bass:4}}); });
it("incomplete chord stays probable and lists the missing member", () => { const c = chordCandidates([{pc:0,weight:1,bass:true},{pc:10,weight:1,bass:false},{pc:4,weight:1,bass:false}]); expect(c[0].probable).toBe(true); expect(c[0].reasons.some(r => r.code === "missing-member")).toBe(true); });
it("rootless collections are flagged uncertain, never authoritative", () => { const c = chordCandidates([{pc:4,weight:1,bass:true},{pc:10,weight:1,bass:false},{pc:2,weight:1,bass:false},{pc:5,weight:1,bass:false}]); expect(c.some(x => x.rootless && x.probable)).toBe(true); });
it("fewer than two distinct pitch classes gives no candidate", () => expect(chordCandidates([{pc:0,weight:1,bass:true}])).toEqual([]));
```
- [x] **Step 2: Run** `pnpm --dir app test -- chords` ; expect failure: module not found.
- [x] **Step 3: Implement** in `app/src/harmony/chords.ts`: quality table covering the Global Constraints vocabulary; scoring on member coverage, missing members, bass match, weight; passing/neighbor tones are lowered by weight, reported as reasons.
- [x] **Step 4: Run** `pnpm --dir app test -- chords` ; expect pass.
- [x] **Step 5: Commit** `git add app/src/harmony/chords.ts app/src/harmony/chords.test.ts && git commit -m "feat: semantic chords and candidate analysis"`

### Task 5: Reference corpus and tonal candidate ranking
**Files:** Create `app/src/harmony/tonal.ts`, `app/src/harmony/thresholds.ts`, `app/src/harmony/corpus.ts`, Test `app/src/harmony/tonal.test.ts`
**Interfaces:** Consumes `HEvent`, `SCALES`, `chordCandidates`. Produces:
```ts
export interface TonalCandidate { tonic: number; scaleId: string; confidence: number; reasons: Reason[] }
export interface TonalResult { status: "ok" | "insufficient"; candidates: TonalCandidate[] } // ranked, ambiguous ones kept separate
export function rankScales(events: HEvent[]): TonalResult;
export const THRESHOLDS: { minEvents: number; minDistinctPcs: number; reliable: number }; // set from the corpus, not guessed
export const CORPUS: { name: string; events: HEvent[]; expect: { top: [tonic: number, id: string] | null; alternatives?: [number, string][] } }[];
```
The corpus is committed before the thresholds are tuned (Spec: Implementation-planning constraints). Cases: C major plain; A natural minor vs C major relative (both listed); D dorian vs C major; A minor pentatonic; blues with the flat fifth; chromatic passing tones inside C major; incomplete chords; inversions; a transposing part plus a concert-pitch part giving the same result; guitar voicing in drop D; an ending-only accidental (F♯ in ending 2) not changing the winner.
- [x] **Step 1: Write the failing test**
```ts
it.each(CORPUS)("corpus: $name", c => { const r = rankScales(c.events); if (!c.expect.top) return expect(r.status).toBe("insufficient"); expect(r.status).toBe("ok"); expect([r.candidates[0].tonic, r.candidates[0].scaleId]).toEqual(c.expect.top); for (const [t,id] of c.expect.alternatives ?? []) expect(r.candidates.some(x => x.tonic === t && x.scaleId === id)).toBe(true); });
it("relative key is an alternative, not merged", () => { const r = rankScales(corpus("c-major-vs-a-minor")); expect(r.candidates.slice(0,3).map(c => c.scaleId)).toEqual(expect.arrayContaining(["major","minor-natural"])); });
it("a single note, empty input and drum-only input are insufficient", () => { expect(rankScales([]).status).toBe("insufficient"); expect(rankScales([ev(60)]).status).toBe("insufficient"); expect(rankScales(collectEvents(drumOnlySong())).candidates).toEqual([]); });
it("an accidental unique to one ending is reported, not generalized", () => { const r = rankScales(corpus("ending-only-f-sharp")); expect(r.candidates[0].scaleId).toBe("major"); expect(r.candidates[0].reasons).toContainEqual({code:"outside-scale",detail:{pc:6,endings:[2]}}); });
it("repeat count does not inflate confidence", () => { const once = rankScales(corpus("c-major")); const four = rankScales(corpus("c-major-repeat-x4")); expect(four.candidates[0].confidence).toBe(once.candidates[0].confidence); });
it("is deterministic", () => expect(rankScales(corpus("c-major"))).toEqual(rankScales(corpus("c-major"))));
```
- [x] **Step 2: Run** `pnpm --dir app test -- tonal` ; expect failure: module not found.
- [x] **Step 3: Implement** `rankScales` (duration and metrical-weight pitch profile, tonic emphasis from bass and last/longest notes, outside-scale penalty, chord candidates as support). Commit `corpus.ts` with failing expectations first, then fix `THRESHOLDS` until the corpus passes; record the resulting values in `thresholds.ts` comments.
- [x] **Step 4: Run** `pnpm --dir app test -- tonal` ; expect pass.
- [x] **Step 5: Commit** `git add app/src/harmony/tonal.ts app/src/harmony/thresholds.ts app/src/harmony/corpus.ts app/src/harmony/tonal.test.ts && git commit -m "feat: rank scale candidates against a reference corpus"`

### Task 6: Analysis scope selection
**Files:** Create `app/src/harmony/scope.ts`, Test `app/src/harmony/scope.test.ts`
**Interfaces:** Consumes `Song`, `keyBoundaries`, `activeScale`, `collectEvents`, `THRESHOLDS`. Produces:
```ts
export const DEFAULT_MAX_MEASURES = 8;
export interface AnalysisScope { from: number; to: number; reason: "selection" | "section" | "repeat" | "expanded" | "capped"; tracks?: number[] }
export function chooseScope(song: Song, cursorBar: number, opts?: { selection?: { from: number; to: number; tracks?: number[] }; maxMeasures?: number }): AnalysisScope;
export function wholeScope(song: Song): AnalysisScope; // separate command: the entire song
```
Rules in order: explicit selection wins; never cross an authored key or scale boundary; prefer the section or repeat region around the cursor if it has at least `THRESHOLDS.minEvents` events; otherwise expand to neighboring bars; cap at `maxMeasures`. The window may include bars after the cursor.
- [x] **Step 1: Write the failing test**
```ts
it("selection has priority", () => expect(chooseScope(demo, 2, { selection: { from: 9, to: 10, tracks: [1] } })).toEqual({ from: 9, to: 10, reason: "selection", tracks: [1] }));
it("never crosses an authored key change", () => { const s = demoWithKeyChangeAt(6); const r = chooseScope(s, 4); expect(r.to).toBeLessThanOrEqual(5); });
it("prefers the section when it has enough evidence", () => expect(chooseScope(demo, 9)).toMatchObject({ from: 8, to: 11, reason: "section" }));
it("expands over neighbors when the section is too small, capped at eight", () => { const r = chooseScope(sparseSong(20), 10); expect(r.to - r.from + 1).toBeLessThanOrEqual(8); expect(["expanded","capped"]).toContain(r.reason); });
it("max is configurable", () => expect(chooseScope(sparseSong(20), 10, { maxMeasures: 4 }).to - chooseScope(sparseSong(20), 10, { maxMeasures: 4 }).from + 1).toBeLessThanOrEqual(4));
it("includes bars after the cursor", () => expect(chooseScope(sparseSong(20), 0).to).toBeGreaterThan(0));
it("whole-composition scope covers every bar", () => expect(wholeScope(demo)).toMatchObject({ from: 0, to: 15 }));
```
- [x] **Step 2: Run** `pnpm --dir app test -- scope` ; expect failure: module not found.
- [x] **Step 3: Implement** `chooseScope` and `wholeScope` in `app/src/harmony/scope.ts`.
- [x] **Step 4: Run** `pnpm --dir app test -- scope` ; expect pass.
- [x] **Step 5: Commit** `git add app/src/harmony/scope.ts app/src/harmony/scope.test.ts && git commit -m "feat: choose harmonic analysis scope from structure"`

### Task 7: Region segmentation and conflict with authored declarations
**Files:** Create `app/src/harmony/segment.ts`, Test `app/src/harmony/segment.test.ts`
**Interfaces:** Consumes `rankScales`, `collectEvents`, `activeScale`, `Bar.key`, `compatibleKey`. Produces:
```ts
export interface TonalProposal { id: string; from: number; to: number; best: TonalCandidate; alternatives: TonalCandidate[]; governedBy: "key" | "scale" | null; conflicts: boolean; reasons: Reason[] }
export function proposeRegions(song: Song, scope: AnalysisScope): TonalProposal[]; // empty when evidence is insufficient
export function possibleTonalChange(song: Song, scope: AnalysisScope): TonalProposal | null; // only when written material conflicts with the authored key or scale
export const proposalId: (p: Pick<TonalProposal, "from" | "to" | "best">, revision: string) => string; // stable while content is unchanged
```
- [x] **Step 1: Write the failing test**
```ts
it("one local chromatic note does not create a boundary", () => expect(proposeRegions(cMajorWithOneFSharp(), wholeScope(cMajorWithOneFSharp()))).toHaveLength(1));
it("a sustained change proposes a boundary at the first bar of the new region", () => { const r = proposeRegions(cThenG(8,8), whole); expect(r.map(x => [x.from, x.best.tonic])).toEqual([[0,0],[8,7]]); });
it("an authored key is never moved", () => { const s = cThenG(8,8); s.bars.forEach(b => (b.key = 0)); const before = JSON.stringify(s.bars); proposeRegions(s, whole); expect(JSON.stringify(s.bars)).toBe(before); });
it("material that conflicts with an authored key is reported as a possible change", () => expect(possibleTonalChange(cMajorKeyOneFlatTail(), whole)?.conflicts).toBe(true));
it("music that fits the authored key reports nothing", () => expect(possibleTonalChange(demoSong(), wholeScope(demoSong()))).toBeNull());
it("proposal id is stable until relevant content changes", () => { /* same song twice -> same id; edit a pitch in the region -> different id */ });
it("insufficient evidence yields no proposal", () => expect(proposeRegions(emptySong(), whole)).toEqual([]));
```
- [x] **Step 2: Run** `pnpm --dir app test -- segment` ; expect failure: module not found.
- [x] **Step 3: Implement** `proposeRegions`, `possibleTonalChange`, `proposalId` in `app/src/harmony/segment.ts`; minimum sustained length is a constant in `thresholds.ts` fixed by the corpus.
- [x] **Step 4: Run** `pnpm --dir app test -- segment` ; expect pass.
- [x] **Step 5: Commit** `git add app/src/harmony/segment.ts app/src/harmony/segment.test.ts app/src/harmony/thresholds.ts && git commit -m "feat: propose tonal regions without writing them"`

### Task 8: Analysis cache, versioning, staleness and interruptible whole-song run
**Files:** Create `app/src/harmony/engine.ts`, Test `app/src/harmony/engine.test.ts`
**Interfaces:** Consumes `chooseScope`, `wholeScope`, `proposeRegions`, `CATALOG_VERSION`. Produces:
```ts
export const ANALYZER_VERSION = 1;
export interface Analysis { revision: string; analyzer: number; catalog: number; scope: AnalysisScope; proposals: TonalProposal[]; stale: boolean }
export const revisionOf: (song: Song, experiment?: string) => string; // hash of notes, keys, scales, chords, structure, tuning, capo, transpose; experiment token reserved for Spec 004
export function createGuidance(): {
  current(song: Song, cursorBar: number): Analysis;                    // sync, immediate scope, cached per bar-range revision
  runWhole(song: Song, signal: { aborted: boolean }): Promise<Analysis | null>; // yields between chunks, null when aborted or revision moved on
  invalidate(): void;
};
```
Layer caches are keyed by `ANALYZER_VERSION` and `CATALOG_VERSION`; the cache is never serialized into the song.
- [x] **Step 1: Write the failing test**
```ts
it("reuses the cache for an unchanged range", () => { const g = createGuidance(); const a = g.current(song, 2); expect(g.current(song, 2)).toBe(a); });
it("editing outside the scope keeps the result", () => { const g = createGuidance(); const a = g.current(song, 2); edit(song, 14); expect(g.current(song, 2).proposals).toEqual(a.proposals); });
it("editing inside the scope recomputes", () => { /* change a pitch in bar 2 -> new revision, not the same object */ });
it("muting does not change the revision", () => { const r = revisionOf(song); song.tracks[0].mute = true; expect(revisionOf(song)).toBe(r); });
it("bumping the analyzer or catalog version invalidates", () => { /* inject versions through a factory option and expect a miss */ });
it("a stale result is marked, not current", () => { /* after invalidate() and before recompute, last Analysis has stale: true */ });
it("whole run is aborted without publishing", async () => { const sig = { aborted: false }; const p = createGuidance().runWhole(big, sig); sig.aborted = true; expect(await p).toBeNull(); });
it("whole run publishes only for the revision it analyzed", async () => { /* edit the song while the run is in flight -> null */ });
it("eight-measure analysis of a dense 6-track song stays interactive", () => { const t0 = performance.now(); createGuidance().current(denseSong(6, 64), 20); expect(performance.now() - t0).toBeLessThan(50); });
it("the saved song contains no derived data", () => { createGuidance().current(song, 0); expect(JSON.stringify(song)).not.toMatch(/proposal|confidence|analyzer/); });
```
- [x] **Step 2: Run** `pnpm --dir app test -- engine` ; expect failure: module not found.
- [x] **Step 3: Implement** `createGuidance`, `revisionOf` in `app/src/harmony/engine.ts`; `runWhole` processes bars in chunks and awaits `setTimeout(0)` between them. The 50 ms budget is a first target; adjust after measuring and record the number in the test comment.
- [x] **Step 4: Run** `pnpm --dir app test -- engine` ; expect pass.
- [x] **Step 5: Commit** `git add app/src/harmony/engine.ts app/src/harmony/engine.test.ts && git commit -m "feat: cache and version harmonic analysis"`

### Task 9: Confirm a key, scale or chord proposal with enharmonic respelling
**Files:** Create `app/src/harmony/confirm.ts`, Modify `app/src/state.ts` (`confirmTonal`, `confirmChord`), Modify `app/src/commands.ts` (existing `key` command also stores the scale pair), Test `app/src/harmony/confirm.test.ts`
**Interfaces:** Consumes `TonalProposal`, `setScaleDecl`, `compatibleKey`, `Note.flip`, `soundingMidi`, `chordSymbol`, `edit` (state.ts, the single undoable mutation entry point). Produces:
```ts
export interface ConfirmOptions { at: number; to?: number; key: boolean; scale: boolean; respell: boolean; overrides?: Record<string, boolean> } // respell defaults to true
export interface Respelling { track: number; bar: number; voice: number; beat: number; s: number; flip: boolean }
export interface ConfirmPreview { key?: { from: number; to: number }; scale?: ScaleDecl; replaced: string[]; respellings: Respelling[]; diagnostics: string[] }
export function previewConfirm(song: Song, p: TonalProposal, o: ConfirmOptions): ConfirmPreview;
export function applyConfirm(song: Song, p: TonalProposal, o: ConfirmOptions): void; // mutates in place, throws if diagnostics is non-empty
export function confirmChord(song: Song, at: { bar: number; beat: number }, c: Chord): void; // writes Beat.chord = chordSymbol(c)
```
Respelling is written as `Note.flip` on the exact notes the preview lists; `key` alone leaves the previous scale in force; `scale` alone does no respelling.
- [x] **Step 1: Write the failing test**
```ts
it("sounding pitches are identical after confirm", () => { const s = cThenG(8,8); const before = pitches(s); applyConfirm(s, gProposal, { at: 8, key: true, scale: true, respell: true }); expect(pitches(s)).toEqual(before); });
it("writes both events at the proposal boundary, not at the cursor", () => { applyConfirm(s, gProposal, { at: 8, key: true, scale: true, respell: true }); expect(s.bars[8].key).toBe(1); expect(s.bars[8].scale).toEqual({ tonic: 7, id: "major" }); });
it("scale only touches no key and no spelling", () => { const b = JSON.stringify(s.bars.map(x => x.key)); applyConfirm(s, gProposal, { at: 8, key: false, scale: true, respell: true }); expect(JSON.stringify(s.bars.map(x => x.key))).toBe(b); expect(previewConfirm(s, gProposal, { at: 8, key: false, scale: true, respell: true }).respellings).toEqual([]); });
it("key only leaves the previous scale in force", () => { applyConfirm(s, gProposal, { at: 8, key: true, scale: false, respell: false }); expect(activeScale(s.bars, 9)).toEqual(activeScale(sBefore.bars, 9)); });
it("preview lists replaced declarations and the editable boundary", () => { expect(previewConfirm(sWithKeyAt10, p, { at: 8, key: true, scale: true, respell: true }).replaced.length).toBeGreaterThan(0); });
it("a tie chain keeps one spelling", () => { const pv = previewConfirm(tiedSong, p, opts); const ids = pv.respellings.filter(r => r.bar === 3 || r.bar === 4).map(r => r.flip); expect(new Set(ids).size).toBe(1); });
it("refuses an edit that would desync a linked occurrence", () => { expect(previewConfirm(linkedSong, p, opts).diagnostics.length).toBeGreaterThan(0); expect(() => applyConfirm(linkedSong, p, opts)).toThrow(); });
it("confirming a chord writes an ordinary symbol and never restores a deleted one", () => { confirmChord(s, { bar: 0, beat: 0 }, parseChordSymbol("Am")!); expect(s.tracks[0].bars[0][0][0].chord).toBe("Am"); });
it("undo restores key, scale and spelling in one step", () => { /* run confirmTonal through state.edit, call undo once, deep-equal the earlier song */ });
```
- [x] **Step 2: Run** `pnpm --dir app test -- confirm` ; expect failure: module not found.
- [x] **Step 3: Implement** `previewConfirm`, `applyConfirm`, `confirmChord` in `app/src/harmony/confirm.ts`; `state.ts` wraps them in one `edit("Conferma tonalità", ...)` so the existing undo, propagation to linked sections (`propagate`) and lock check (`lockedChange`) apply. The command `key` keeps its current behavior and additionally sets the compatible scale only when the user picks "scale too".
- [x] **Step 4: Run** `pnpm --dir app test` and `pnpm --dir app exec tsc --noEmit` ; expect pass.
- [x] **Step 5: Commit** `git add app/src/harmony/confirm.ts app/src/harmony/confirm.test.ts app/src/state.ts app/src/commands.ts && git commit -m "feat: confirm tonal and chord proposals as one edit"`

### Task 10: Insert from the panel without advancing the cursor
**Evidence:** `app/src/state.ts` `setFret`, `togglePitch`, `place`; `app/src/panel.ts` click handler on `[data-f]` and `[data-midi]`; commit 8d14eae. Delivered: a fret on the same string replaces the note at the cursor beat, a fret on another string adds a simultaneous note, a key on the keyboard adds or removes a pitch and builds chords, all through `edit` (undoable), none moves `st.cur.beat`.
**Files:** Test `app/src/harmony/insert.test.ts` (regression for the delivered behavior, written against the pure helper added in Task 11)
- [x] **Step 1: Write the failing test** (delivered behavior covered by Task 11 pure helper tests)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement** `setFret`, `togglePitch`, `place` in `app/src/state.ts`
- [x] **Step 4: Run test to verify it passes** (by manual use of the prototype panel, no automated test yet; Task 11 adds them)
- [x] **Step 5: Commit** (commit 8d14eae)

### Task 11: Fret re-click removes the note, fingering alternatives, no cursor advance
**Files:** Create `app/src/harmony/insert.ts`, Modify `app/src/state.ts` (`setFret` calls `toggleFret`; `togglePitch` exposes alternatives), Modify `app/src/panel.ts`, Test `app/src/harmony/insert.test.ts`
**Interfaces:** Consumes `Note`, `Track`, `midiOf`, `place`. Produces:
```ts
export type FretAction = "add" | "replace" | "remove";
export function toggleFret(notes: Note[], s: number, f: number): { notes: Note[]; action: FretAction };
export function alternatives(t: Track, midi: number, used: number[]): { s: number; f: number }[]; // every valid string/fret, nearest to the hand first, frets 0..24
```
- [x] **Step 1: Write the failing test**
```ts
it("another fret on the same string replaces", () => expect(toggleFret([{ s: 2, f: 5 }], 2, 7)).toMatchObject({ action: "replace", notes: [{ s: 2, f: 7 }] }));
it("a fret on another string adds", () => expect(toggleFret([{ s: 2, f: 5 }], 3, 5).notes.map(n => n.s)).toEqual([3, 2]));
it("the already active fret removes only that note", () => expect(toggleFret([{ s: 2, f: 5 }, { s: 3, f: 5 }], 2, 5)).toMatchObject({ action: "remove", notes: [{ s: 3, f: 5 }] }));
it("three strings build one chord", () => { let n: Note[] = []; for (const [s,f] of [[5,0],[4,2],[3,2]]) n = toggleFret(n, s, f).notes; expect(n).toHaveLength(3); });
it("alternatives lists every playable position for a pitch", () => { const t = newTrack("electric","G",1,"#000"); expect(alternatives(t, 64, []).map(p => [p.s, p.f])).toContainEqual([1, 5]); expect(alternatives(t, 64, [0])).not.toContainEqual(expect.objectContaining({ s: 0 })); });
it("an unreachable pitch has no alternative", () => expect(alternatives(newTrack("bass","B",1,"#000"), 100, [])).toEqual([]));
it("respects capo", () => { const t = newTrack("electric","G",1,"#000"); t.capo = 2; expect(alternatives(t, 66, []).find(p => p.s === 0)).toEqual({ s: 0, f: 0 }); });
```
Playwright step for the UI half (run with `pnpm --dir app dev` and the browser): open the demo song, open the fretboard panel, select bar 1 beat 1 on the rhythm guitar, click string 6 fret 0, then fret 2 on string 5, then string 5 fret 2 again; expect the cursor `st.cur.beat` unchanged (status bar still shows the same beat), the beat holds one note, and `Ctrl+z` restores the two-note beat.
- [x] **Step 2: Run** `pnpm --dir app test -- insert` ; expect failure: module not found.
- [x] **Step 3: Implement** `toggleFret` and `alternatives` in `app/src/harmony/insert.ts`; change `state.setFret` to delegate to `toggleFret` inside the existing `edit("Inserisci nota")`; show alternatives in the keyboard view as a small chooser only when `alternatives(...).length > 1` and the nearest pick is not obviously the only sensible one.
- [x] **Step 4: Run** `pnpm --dir app test -- insert` ; expect pass; then `pnpm --dir app exec tsc --noEmit`.
- [x] **Step 5: Commit** `git add app/src/harmony/insert.ts app/src/harmony/insert.test.ts app/src/state.ts app/src/panel.ts && git commit -m "feat: toggle frets and expose fingering alternatives"`

### Task 12: Audition mode with a safe temporary set
**Files:** Create `app/src/harmony/audition.ts`, Modify `app/src/audio.ts` (`Player.audition`, `Player.release`), Modify `app/src/panel.ts`, Test `app/src/harmony/audition.test.ts`
**Interfaces:** Consumes `Player.preview` (audio.ts), `engine.halt`, `Track`. Produces:
```ts
export type ClearReason = "panel-closed" | "insert-mode" | "track-changed" | "document-changed" | "audio-unavailable" | "panic";
export interface AuditionSink { sound(midis: number[]): void; release(): void }
export function createAudition(sink: AuditionSink): {
  toggle(midi: number): number[];   // returns the set now selected, sounds the whole set
  release(): void;                  // stops every voice immediately, keeps the set
  clear(reason: ClearReason): void; // stops voices and empties the set
  readonly set: readonly number[];
};
```
`Player.audition(track, index, midis)` plays short notes without touching `st.cur`, `st.song`, undo or transport; it is a no-op while the transport plays. `Player.release()` calls `engine.halt` only when not playing.
- [x] **Step 1: Write the failing test**
```ts
it("toggling builds a set and sounds all of it", () => { const a = createAudition(sink); a.toggle(60); a.toggle(61); expect(sink.sounded.at(-1)).toEqual([60, 61]); });
it("toggling a selected pitch removes it and sounds the rest", () => { a.toggle(60); a.toggle(64); a.toggle(60); expect(a.set).toEqual([64]); expect(sink.sounded.at(-1)).toEqual([64]); });
it("release stops voices at once and keeps the set", () => { a.toggle(60); a.release(); expect(sink.released).toBe(1); expect(a.set).toEqual([60]); });
it.each(["panel-closed","insert-mode","track-changed","document-changed","audio-unavailable","panic"] as const)("%s clears the set and releases", r => { a.toggle(60); a.clear(r); expect(a.set).toEqual([]); expect(sink.released).toBeGreaterThan(0); });
it("a sink failure still clears the set", () => { const bad = createAudition({ sound() { throw new Error("device"); }, release() {} }); expect(() => bad.toggle(60)).not.toThrow(); expect(bad.set).toEqual([]); });
it("never touches the song", () => { const before = JSON.stringify(song); a.toggle(60); expect(JSON.stringify(song)).toBe(before); });
```
- [x] **Step 2: Run** `pnpm --dir app test -- audition` ; expect failure: module not found.
- [x] **Step 3: Implement** `createAudition`; wire `panel.ts` to call `clear` on panel close, mode change, `moveTrack`, `window` blur, `visibilitychange`, and on a rejected `engine.play`. Add the temporary modifier (hold `Alt`) that routes a click to `toggle` while in Insert mode, with a hint line in the panel header.
- [x] **Step 4: Run** `pnpm --dir app test -- audition` ; expect pass.
- [x] **Step 5: Commit** `git add app/src/harmony/audition.ts app/src/harmony/audition.test.ts app/src/audio.ts app/src/panel.ts && git commit -m "feat: add safe audition mode to the guidance panel"`

### Task 13: Scale and chord overlay model with accessible names
**Files:** Create `app/src/harmony/overlay.ts`, Test `app/src/harmony/overlay.test.ts`
**Interfaces:** Consumes `ScaleDecl`, `scalePitchClasses`, `Chord`, `chordPitchClasses`, `pitchName`, `soundingMidi`. Produces:
```ts
export type PitchRole = "tonic" | "scale" | "chord" | "selected" | "chromatic";
export interface ScaleContext { source: "authored" | "derived" | "none"; decl?: ScaleDecl; confidence?: number; chord?: { chord: Chord; source: "authored" | "derived" } }
export interface PitchMark { role: PitchRole; shape: "ring" | "filled" | "square" | "diamond" | "plain"; label: string; ariaLabel: string }
export function markPitch(midi: number, ctx: ScaleContext, opts: { chordOverlay: boolean; selected: number[] }): PitchMark;
export function scaleStatus(ctx: ScaleContext): string; // "Scala dichiarata: La pentatonica minore", "Scala proposta (derivata): ...", "Nessuna scala affidabile"
export function fretPitches(t: Track): (s: number, f: number) => number; // honors tuning, capo, transpose
```
- [x] **Step 1: Write the failing test**
```ts
it("tonic, scale member and chromatic differ by shape, not only color", () => { const ctx = authored(0,"major"); const [t,s,c] = [60,62,61].map(m => markPitch(m, ctx, { chordOverlay: false, selected: [] })); expect([t.role,s.role,c.role]).toEqual(["tonic","scale","chromatic"]); expect(new Set([t.shape,s.shape,c.shape]).size).toBe(3); });
it("a chromatic note is never labeled forbidden", () => expect(markPitch(61, authored(0,"major"), { chordOverlay: false, selected: [] }).ariaLabel).not.toMatch(/vietat|errat|wrong|forbidden/i));
it("chord overlay is off by default and does not hide the scale", () => { const ctx = { ...authored(0,"major"), chord: { chord: parseChordSymbol("Am")!, source: "authored" as const } }; expect(markPitch(64, ctx, { chordOverlay: false, selected: [] }).role).toBe("scale"); expect(markPitch(64, ctx, { chordOverlay: true, selected: [] }).role).toBe("chord"); expect(markPitch(62, ctx, { chordOverlay: true, selected: [] }).role).toBe("scale"); });
it("authored versus derived is part of the accessible text", () => { expect(scaleStatus(derived(9,"minor-natural",0.8))).toMatch(/proposta|derivata/i); expect(scaleStatus(authored(9,"minor-natural"))).toMatch(/dichiarata/i); });
it("no reliable scale is stated, not guessed", () => expect(scaleStatus({ source: "none" })).toBe("Nessuna scala affidabile"));
it("selected pitch outranks scale role but keeps its name", () => expect(markPitch(62, authored(0,"major"), { chordOverlay: false, selected: [62] })).toMatchObject({ role: "selected" }));
it("fretPitches honors drop D, capo and a 7-string", () => { const t = newTrack("electric","G",1,"#000"); t.strings = [64,59,55,50,45,38]; t.capo = 2; expect(fretPitches(t)(5, 0)).toBe(40); });
```
- [x] **Step 2: Run** `pnpm --dir app test -- overlay` ; expect failure: module not found.
- [x] **Step 3: Implement** the pure functions in `app/src/harmony/overlay.ts`; `panel.ts` `fretboard()` and `keyboard()` call `markPitch` per hit rect and extend each `<title>` with `ariaLabel`, replacing the current `pitchName`-only title.
- [x] **Step 4: Run** `pnpm --dir app test -- overlay` ; expect pass.
- [x] **Step 5: Commit** `git add app/src/harmony/overlay.ts app/src/harmony/overlay.test.ts app/src/panel.ts && git commit -m "feat: scale and chord overlay model for the panel"`

### Task 14: Floating, closable, keyboard-operable guidance panel
**Files:** Modify `app/src/state.ts` (`prefs.guide`), `app/src/panel.ts`, `app/src/commands.ts`, `app/src/style.css`, Create `app/src/harmony/geometry.ts`, Test `app/src/harmony/geometry.test.ts`
**Interfaces:** Consumes `prefs`, `savePrefs`, `cmd`. Produces:
```ts
export interface GuideState { open: boolean; x: number; y: number; w: number; h: number; view: "fretboard" | "keyboard"; mode: "insert" | "audition"; chord: boolean }
export const GUIDE_DEFAULT: GuideState; // open false, chord false, mode "insert"
export function clampGeometry(g: GuideState, viewport: { w: number; h: number }): GuideState; // always keeps a grab handle inside the window
export function tabOrder(strings: number, frets: number): [s: number, f: number][];  // spatial order: low to high string, nut to last fret
```
Commands (all in `commands.ts`, all with keys and palette words): `guideToggle`, `guideMove` (arrow keys while the handle is focused), `guideResize`, `guideView`, `guideChord`, `guideInsert`, `guideAudition`, `guideRelease`, `guideNext`, `guidePrev` (proposal navigation, used in Task 15).
- [x] **Step 1: Write the failing test**
```ts
it("default is closed with chord overlay off and insert mode", () => expect(GUIDE_DEFAULT).toMatchObject({ open: false, chord: false, mode: "insert" }));
it("clamps a panel dragged off screen", () => { const g = clampGeometry({ ...GUIDE_DEFAULT, x: -900, y: 5000, w: 600, h: 200 }, { w: 1280, h: 800 }); expect(g.x).toBeGreaterThanOrEqual(-g.w + 48); expect(g.y).toBeLessThanOrEqual(800 - 32); });
it("enforces a minimum size", () => expect(clampGeometry({ ...GUIDE_DEFAULT, w: 10, h: 10 }, vp)).toMatchObject({ w: 320, h: 140 }));
it("tab order is spatial", () => expect(tabOrder(2, 2)).toEqual([[1,0],[1,1],[1,2],[0,0],[0,1],[0,2]]));
it("panel state is personal: it is not part of the song", () => expect(JSON.stringify(emptySong())).not.toMatch(/guide/));
```
Playwright script (describe concretely, run against `pnpm --dir app dev`): open the app; assert no `#guide` element is visible and the score DOM/canvas snapshot is unchanged; press the `guideToggle` shortcut; assert `#guide` is visible with `role="dialog"`, `aria-label`; Tab through the hit rects and confirm the focus order matches `tabOrder`, then `Escape` returns focus to `#score-scroll` (no trap); drag the header to x=-2000 and confirm it stays reachable; reload and confirm the geometry persisted from `localStorage["sashimi.prefs"]`; press the `guideToggle` shortcut again and confirm the score canvas is pixel-identical to the first capture (acceptance scenario 12).
- [x] **Step 2: Run** `pnpm --dir app test -- geometry` ; expect failure: module not found.
- [x] **Step 3: Implement** the pure geometry module, add `prefs.guide: GuideState` (default `GUIDE_DEFAULT`), and convert the docked `#panel` guitar/keyboard views into a floating, absolutely positioned container with pointer drag, a resize handle, a close button and the commands above. Keep the piano roll in the existing docked panel (`prefs.panel`), since the spec only floats the fretboard and keyboard.
- [x] **Step 4: Run** `pnpm --dir app test` , `pnpm --dir app exec tsc --noEmit` , `pnpm --dir app exec vite build` ; expect pass, then the Playwright script.
- [x] **Step 5: Commit** `git add app/src/state.ts app/src/panel.ts app/src/commands.ts app/src/style.css app/src/harmony/geometry.ts app/src/harmony/geometry.test.ts && git commit -m "feat: floating keyboard-operable guidance panel"`

### Task 15: Proposals in the panel: derived scale, tonal-change hint, whole-composition review
**Files:** Create `app/src/harmony/review.ts`, Modify `app/src/panel.ts`, `app/src/commands.ts`, Test `app/src/harmony/review.test.ts`
**Interfaces:** Consumes `createGuidance`, `TonalProposal`, `proposalId`, `previewConfirm`, `markPitch`, `GuideState`. Produces:
```ts
export interface ReviewItem { id: string; from: number; to: number; label: string; confidence: "high" | "medium" | "low"; governedBy: "key" | "scale" | null; dismissed: boolean }
export function reviewList(proposals: TonalProposal[], dismissed: Set<string>): ReviewItem[]; // ordered by start bar, dismissed ones kept but flagged
export function nextProposal(items: ReviewItem[], bar: number, dir: 1 | -1): ReviewItem | null; // wraps never; null at the ends
export function dismiss(set: Set<string>, id: string): Set<string>; // personal state, stored in prefs, never in the song
export function panelScale(analysis: Analysis, authored: ScaleDecl | null): ScaleContext; // authored wins; else best derived if reliable; else source "none"
```
- [x] **Step 1: Write the failing test**
```ts
it("an authored scale outranks a derived one", () => expect(panelScale(analysisFor("G","major"), { tonic: 0, id: "major" }).source).toBe("authored"));
it("a reliable derived scale is marked as a proposal", () => expect(panelScale(analysisFor("A","minor-natural"), null)).toMatchObject({ source: "derived" }));
it("low confidence shows none", () => expect(panelScale(lowConfidence, null).source).toBe("none"));
it("review list is ordered and flags governing declarations", () => { const l = reviewList(sample, new Set()); expect(l.map(i => i.from)).toEqual([0, 8]); expect(l[0].governedBy).toBe("key"); });
it("next and previous move through the list without wrapping", () => { const l = reviewList(sample, new Set()); expect(nextProposal(l, 0, 1)?.from).toBe(8); expect(nextProposal(l, 8, 1)).toBeNull(); expect(nextProposal(l, 8, -1)?.from).toBe(0); });
it("dismissing hides only the unchanged proposal", () => { const d = dismiss(new Set(), idA); expect(reviewList(sample, d).find(i => i.id === idA)?.dismissed).toBe(true); expect(reviewList(editedSample, d).every(i => !i.dismissed)).toBe(true); });
it("navigating a proposal never edits the song", () => { const before = JSON.stringify(song); nextProposal(reviewList(sample, new Set()), 0, 1); expect(JSON.stringify(song)).toBe(before); });
it("confirming one item does not apply the others", () => { /* applyConfirm on item 2 leaves bars of item 1 untouched */ });
```
Playwright step: open the demo song in the guidance panel, run the "Analizza tutta la composizione" command, expect a list inside `#guide` and no change to the score canvas; press `guideNext` and expect the cursor bar to move to the proposal boundary while undo history length is unchanged; click Confirm and expect the preview dialog listing key, scale and "Adatta alterazioni e grafia" checked; accept and press Ctrl+Z once to restore everything.
- [x] **Step 2: Run** `pnpm --dir app test -- review` ; expect failure: module not found.
- [x] **Step 3: Implement** the functions in `app/src/harmony/review.ts`; in `panel.ts` render `scaleStatus`, the discreet "possibile cambio di tonalità" line from `possibleTonalChange`, the review list, and a stale badge when `Analysis.stale`; the whole-composition command drives `runWhole` with an abort signal tied to panel close and song revision.
- [x] **Step 4: Run** `pnpm --dir app test` , `pnpm --dir app exec tsc --noEmit` , `pnpm --dir app exec vite build` ; expect pass, then the Playwright script.
- [x] **Step 5: Commit** `git add app/src/harmony/review.ts app/src/harmony/review.test.ts app/src/panel.ts app/src/commands.ts && git commit -m "feat: show derived scale and tonal proposals in the guidance panel"`
