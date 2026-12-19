# Playback, MIDI, and Tempo-Map Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Compile the score into a destination-neutral performance plan, drive transport and playback from it, and export it as multitrack Standard MIDI File type 1 and as a note-free tempo map, with a pre-export loss report and atomic output.
**Architecture:** A new pure TypeScript module `app/src/perfplan.ts` turns the in-memory `Song` into a `PlayPlan` (unrolled occurrences, integer ticks, tempo/meter/key/marker/section events, notes, diagnostics). The existing `Player` in `app/src/audio.ts` and new exporters in `app/src/midi.ts`, `app/src/midimap.ts` and `app/src/exportmidi.ts` are renderers of that plan; the final file write goes through a Rust atomic writer. The prototype model is TypeScript in memory (`app/src/model.ts`); plan types stay free of MIDI vocabulary so a later move to the Rust core (Spec 001) only replaces the compiler.
**Tech Stack:** TypeScript + Vitest (`pnpm --dir app test`), Tauri 2 commands, Rust (`crates/formats`, `crates/audio`), Standard MIDI File type 1 at 960 ticks per quarter.
**Spec:** docs/specs/007-playback-midi-and-tempo-map-export.md

## Global Constraints

- Export format is Standard MIDI File type 1; export always compiles the Original, never unconsolidated experiments (Multitrack MIDI export).
- Default export is the complete linear performance: every repeat, ending, section occurrence and linked occurrence unrolled exactly as heard; there is no mode that silently ignores repeats in a complete-song export.
- One musical MIDI track per Sashimi track, subject to additional technical channel or port allocation.
- The file ends at the complete performance duration; tempo-map end-of-track position equals the complete unrolled duration.
- Selected-range export: a note active at the range start is reattacked for its remaining in-range duration; every note or controller tail crossing the range end is truncated and cleaned up at that boundary.
- Playback from the middle reconstructs tempo, configuration, dynamics, articulations, controllers; an active note is reattacked for its remaining duration; no hidden preroll (fixed behavior, not a preference).
- Pickup: export inserts the missing leading silence so the first complete measure aligns to the external bar grid; written composition untouched; precount and count-in are not exported.
- Single-point markers keep their original names; a range marker exports only its start as one ordinary marker with the original name; section occurrences keep the original name with no automatic numeric suffixes.
- Tempo supports instantaneous events and linear ramps only, with an explicit metronomic unit; MIDI export approximates a ramp with sufficiently spaced tempo events and preserves exact endpoints and structural positions; first release has global tempo only (identifiers must not preclude polytempo).
- MIDI 1.0 bounded allocator: primary channel per track; temporary channels borrowed only for simultaneous per-note expression; released channels return to the pool; percussion conventions preserved under General MIDI; additional logical ports for further channel groups; never a silent channel-wide bend on unrelated notes.
- Humanization: deterministic, disabled by default, one amount from zero to one hundred percent, never moves structural boundaries or destroys intended simultaneity; MIDI export applies it only when explicitly requested.
- `Space` with a selection starts at its beginning and continues; `Shift+Space` plays only the selected interval and stops at its end; without a selection playback starts at the explicit playback cursor; a selection never implicitly solos tracks; pause resumes from the current position; stop returns to the launch position; a separate command goes to composition start; navigation never moves the insertion cursor silently.
- Several performance occurrences: choose the first compatible occurrence initially, the nearest compatible one inside an established structural context; pass number visible and changeable; no blocking question.
- Loop is explicit, never enabled merely because a selection exists; at the end boundary send release, sustain-off and controller cleanup, truncate all tails, restore loop entry state, restart cleanly.
- Metronome and precount are distinct; metronome has independent level and sound; accents follow simple, compound and irregular groupings; precount length is numeric and may be zero or multiple measures; a pickup does not create a false written measure.
- Overfull measures keep excess notes visible but skip them in playback; underfull measures add silence to the next boundary; no toast, flash or repeated warning for measure errors; temporal-fill symbols for underfull used voices are non-musical, not printed or exported, convertible to real rests by explicit command; unused voices show none.
- Sound resolution layers: General MIDI emergency mapping, user personal mappings, composition per-track assignments and profile; a missing bank never blocks opening; only catalog entries are auto-downloaded and a file-provided URL is never downloaded.
- Practice mode is separate from playback: initial and maximum tempo multiplier, BPM or percentage increment, completed repetitions per increment, optional precount and pause; advances by completed loops only.
- Latency profiles are machine-local and never enter the composition or its revision history.
- Material export losses need confirmation; informational transformations (repeat expansion) do not; output follows verified temporary file and atomic replacement; export failure never replaces a previously valid destination file.
- Persistence boundary: banks, routes, latency, personal mappings, practice state, caches never enter `.score`.

## Review Focus

1. Alternate endings after a repeat (pass-dependent bars) when computing the unrolled duration and end-of-track: Task 4 test `unrolls endings and keeps end-of-track equal to the sum of occurrences`.
2. A tied note that crosses a range start or a repeat boundary must be reattacked once, with its summed remaining length: Task 5 test `reattacks a tied note crossing the range start for its remaining length`.
3. A pickup bar inside a repeat must produce leading silence once at the file start, not on every pass: Task 4 test `pickup silence applies once before the first occurrence`.
4. A tempo ramp located in a bar that plays twice (repeat) must be sampled on both passes with exact endpoints: Task 9 test `ramp inside a repeated bar is sampled on both passes`.
5. More than 16 channels or a chord with one bent string must never fall back to a channel-wide bend: Task 11 test `exhausted pool reports a loss instead of bending the shared channel`.

## Realignment (2026-12-19, after Plans 001 to 006)
Execution order: Tasks 3, 4, 5, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, then Task 20. Tasks 1 and 2 are delivered and checked.
- **The rational core exists.** `app/src/core/` (Plan 001) already has `rational.ts` (`Rat`, `lengthOf`), `measures.ts` (`performed`, `nominal`, pickup as `kind: "pickup"` with `declared`), `flow.ts:expandFlow` (repeats and endings, `order: {index, pass}`), `tempo.ts:secondsFor` (closed form, linear ramp in position) and `playback.ts:toOccurrences(song)` (song-wide flow in seconds, used by `audio.ts:performance_`, the performance view and experiments `safeAnchor`). Task 4 builds `perfplan.ts` on `expandFlow`, `performed` and `secondsFor`. It does not re-implement unrolling or ramp integration, and it does not go through `core/fromSong.ts` and `core/compile.ts`, because those build one flow per section while the prototype repeats across sections. Notes and techniques come from `Song`, since the core note model has no techniques.
- **Name clash.** `core/compile.ts` already exports `PerformancePlan`. This plan's type is `PlayPlan` and its compiler `compilePlay`. `performance_` and `toOccurrences` keep their names and signatures, and both derive from the new plan, so `playback.test.ts`, `safeAnchor` and the performance view keep working.
- **Effective tempo rule (Task 3, 4, 9).** A bar's own `tempo` wins. Otherwise the tempo is carried in written order from the nearest earlier bar: its `tempoRamp` target if it has one, else its `tempo`. A ramp runs from the effective tempo at the bar start to `tempoRamp` at the bar end. Each pass of a repeated bar restarts from the bar's explicit tempo. Default 120.
- **Task 3 also extends `experiments/parse.ts:BAR_FIELDS`.** It is a whitelist with a validator per field. Without `tempoUnit`, `tempoRamp`, `pickup`, `marker` and `markerEnd`, an experiment containing them is rejected. Snapshots and `.score` already carry new `Bar` fields (the file stores the song as opaque text).
- **Pickup.** `barContentTicks` returns the longest voice for a pickup bar. In the plan it maps to `core/measures.performed`: lead silence is nominal minus content, applied once at the file start. Occurrence length uses the content length.
- **Task 6 reuses what Plan 006 delivered.** `Player.paused`, `pause()`, `resume()`, the `pause` command, `afterStop` (stopping never moves the insertion cursor) and the output badge exist. Task 6 adds only what is missing: `resolveLaunch`, `Shift+Space` interval play, stop returns to the launch position, `panic`, and the `playStart` and cursor jump wiring. It does not add a second pause path.
- **Task 15 reuses `crates/formats/src/fsio.rs:write_atomic`.** Signature `write_atomic(dest, bytes, expected: Option<Fingerprint>, verify: &dyn Fn(&[u8]) -> Result<(), String>) -> Result<Fingerprint, WriteError>`, already used by `pdf.rs`. The verify closure checks the `MThd` header. Delete the plan's own `write_atomic` steps. Rust tests for the replace and keep-on-failed-verify behavior already exist for `fsio`; the new test is `check_midi`.
- **Task 8, 10, 14 read tempo through Task 4.** The existing `tempo` command (form "Velocita", 20 to 400) and the tempo lane (`automation.ts:tempoSegments`, `setTempo`, `MIN_BPM`, `MAX_BPM`) store only `Bar.tempo`. Ramps and units reach the user through the new Task 20.
- **Task 20 (added).** Without a way to author the new fields they would exist only in tests. Task 20 extends the `tempo` form with unit and ramp target, adds pickup and marker commands, and shows ramps and units in the tempo lane. Strings go through `t()` with keys in `locales/en.json` and `locales/it.json`.
- **Strings.** New user-visible text goes through `t()`. Command labels in `commands.ts` keep Italian literals as the existing ones do. Tests assert the English catalog.
- **Status table.** Rows updated below: unrolling now goes through the core flow and has `playback.test.ts`; pause exists; the tempo lane exists; `fsio.rs` is the atomic writer.

## Status

| Spec requirement area | State | Evidence |
| --- | --- | --- |
| Repeat and ending unrolling | done, tested | `app/src/core/playback.ts:toOccurrences`, `app/src/core/flow.ts:expandFlow`, `app/src/core/playback.test.ts` |
| Internal sound without setup | partial: built-in plucked/drum synth only, no sample engine, no SF2/SF3, no catalog | `crates/audio/src/synth.rs:render`, `crates/audio/src/lib.rs:Engine` |
| Semantic performance plan | partial: `perfplan.ts` compiles occurrences, tempo, meters, keys, marks and notes; the player still schedules notes from `Song` | `app/src/perfplan.ts:compilePlay`, `app/src/audio.ts:scheduleBar` |
| Sound banks, fallback, profiles, routing, latency | partial: three-layer resolution contract in `sound.ts`; latency compensation and machine-local latency profiles in `latency.ts` (Task 19); routing and calibration UI open | `app/src/sound.ts:resolveSound,isDownloadable`, `app/src/latency.ts:compensate,secondsToAudible` |
| Humanization | done for playback and for export (explicit `humanizePct`, reported) | `app/src/humanize.ts`, `exportmidi.ts:ExportOptions.humanizePct`, `audio.ts:Player.humanize`, command `humanize` |
| Balance (master absent, per-track volume/pan/mute/solo, metronome toggle) | partial: no master volume, no metronome level, no preset choice | `app/src/audio.ts:Player.mix`, `model.ts:Track.volume/pan/mute/solo` |
| Transport: play/stop, Ctrl+Space from start, Esc stop | partial: pause and resume exist (Plan 006); no selection start, no Shift+Space, stop does not return to launch | `app/src/commands.ts` ids `play`, `pause`, `playStart`; `audio.ts:Player.paused` |
| Mid-start state reconstruction and reattack | done for notes, tempo, dynamics; no controllers exist in the model | `app/src/perfplan.ts:boundPlan,stateAt`, `app/src/audio.ts:Player.play,reattack` |
| Looping on bars (explicit F9, section, bar) | done for bar ranges; cleanup partial (native fade `Command::Halt` on stop only) | `commands.ts` ids `loop`, `loopSection`, `loopBar`; `crates/audio/src/mixer.rs:Command::Halt` |
| Metronome and precount | done: grouped accents, numeric precount per song, independent level; sound choice stays the built-in click | `app/src/metronome.ts`, `audio.ts:Player.precount,clickGain` |
| Practice mode, MIDI input monitoring, panic command | partial | practice mode done (Task 18); MIDI input monitoring out of scope; panic from Task 6 |
| Overfull skipped, underfull silent | done | `audio.ts:scheduleBar` (`t < cap`) |
| Temporal-fill symbols | done: dashed outlines on screen, left out of print, tooltip, command to convert into rests | `app/src/fill.ts`, `render.ts:drawStrip`, `view.ts`, command `fillToRests` |
| Tempo: instantaneous per bar | done: tempo lane (Plan 006), ramps and units play, compile, export and are authored (Task 20) | `model.ts:Bar.tempo`, `commands.ts` ids `tempo`, `tempoRamp`, `barfields.ts:setTempoRamp,setTempoUnit`, `automation.ts:tempoSegments` |
| Pickup, markers (apart from section names) | done: fields play, export and are authored (Task 20) | `barfields.ts:setPickup,setMarker`, commands `pickup`, `marker` |
| Multitrack MIDI export, tempo-map export, report | done: `exportmidi.ts` composes export and loss report, `fsio::check_midi` verifies the atomic write, commands `midi` and `tempoMap` confirm material losses | `app/src/exportmidi.ts`, `app/src/midiexport.ts`, `crates/formats/src/fsio.rs:check_midi`, `commands.ts` ids `midi`, `tempoMap` |
| Atomic output | partial: `fsio::write_atomic` exists (verified temp file, fingerprint check); no `export_file` command | `crates/formats/src/fsio.rs:write_atomic`, `crates/formats/src/pdf.rs` |
| Sync validity of independent structures | not started, blocked on the group model of Spec 001 | no symbol |

Out of scope for this plan, to be planned after the validation work in the spec's "Remaining design and validation work": embedding a sample engine and packaging a default bank, catalog download UI, routing and latency calibration UI, MIDI input monitoring, publishing profiles through review. Tasks 16 to 18 plan only their pure, testable logic.

---

### Task 1: Repeat and ending unrolling
**Evidence:** `app/src/audio.ts:performance_`, commit 2dfa2de
**Files:** Modify `app/src/audio.ts` (existing)
**Interfaces:** Produces `performance_(song: Song): Occurrence[]` with `Occurrence { bar; start; dur; spq }` (seconds).
- [x] **Step 1: Write the failing test** (delivered behavior: `repeatStart`, `repeatEnd`, `ending`)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `performance_` in `app/src/audio.ts`** (bounded at 5000 occurrences)
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (2dfa2de)

Characterization tests for it arrive with Task 4, which moves the logic.

### Task 2: Native playback transport basics
**Evidence:** `app/src/audio.ts:Player` (`play`, `stop`, `mix`, `loop`, `metronome`, `countIn`, `speed`), `app/src/commands.ts` ids `play`/`loop`/`metro`, `crates/audio/src/lib.rs:Engine.play/halt`, `crates/audio/src/mixer.rs:Command::Halt`, commit 2dfa2de
**Files:** Modify `app/src/audio.ts`, `app/src/commands.ts`, `crates/audio/src/*.rs` (existing)
**Interfaces:** Produces `Player.play(bar: number, tick: number): Promise<void>`, `Player.stop(): void`, `Player.mix(): void`, `Player.loop: [number, number] | null`.
- [x] **Step 1: Write the failing test** (Rust `crates/audio/examples/latency.rs`, `robustness.rs` exist as examples; no Vitest)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `Player.play` in `app/src/audio.ts`** (overfull notes skipped by `t < cap`, underfull leaves silence, solo/mute/volume/pan folded into per-track gains)
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (2dfa2de)

### Task 3: Model fields for ramps, tempo unit, pickup and markers
**Files:** Modify `app/src/model.ts`; Create `app/src/model.test.ts`
**Interfaces:** Produces on `Bar`: `tempoUnit?: { d: Duration; dots?: 0 | 1 }` (default quarter, applies to `tempo`), `tempoRamp?: number` (linear ramp from the effective tempo at bar start to this value at the bar end), `pickup?: true` (bar holds only its content length, nominal `ts` still names the grid), `marker?: string`, `markerEnd?: number` (index of the bar where a range marker ends). Produces `quarterBpm(bpm: number, unit?: Bar["tempoUnit"]): number`, `barContentTicks(song: Song, bar: number): number`.
- [x] **Step 1: Write the failing test**
```ts
it("normalizes a dotted-quarter unit", () => expect(quarterBpm(80, { d: 4, dots: 1 })).toBe(120));
it("defaults to the quarter unit", () => expect(quarterBpm(96)).toBe(96));
it("pickup content is the longest voice, not the nominal bar", () => {
  const s = emptySong(); s.bars[0].pickup = true;
  s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }]];
  expect(barContentTicks(s, 0)).toBe(Q);
});
it("a non-pickup bar uses its nominal length", () => expect(barContentTicks(emptySong(), 1)).toBe(4 * Q));
```
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- model` -> `quarterBpm is not a function`.
- [x] **Step 3: Implement `quarterBpm` and `barContentTicks` in `app/src/model.ts`**, add the four optional `Bar` fields; spec 001 is the authority for how pickups are stored, so keep the field isolated behind `barContentTicks`.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/model.ts app/src/model.test.ts`; `feat: add tempo ramp, tempo unit, pickup and marker fields to the bar model`
**Evidence:** `app/src/model.ts:quarterBpm,barContentTicks,Bar`, `app/src/experiments/parse.ts:BAR_FIELDS`, `app/src/loss.ts:BAR_LOSS`, `app/src/model.test.ts`

### Task 4: Performance plan compiler
**Files:** Create `app/src/perfplan.ts`, `app/src/perfplan.test.ts`; Modify `app/src/audio.ts` (use plan occurrences instead of `performance_`)
**Interfaces:** Consumes `Song`, `barTicks`, `quarterBpm`, `barContentTicks`. Produces:
```ts
export const PPQ = 960;                       // SMF resolution; tick -> PPQ = Math.round(t * PPQ / Q)
export interface PlanOccurrence { bar: number; pass: number; start: number; len: number } // ticks on the unrolled timeline
export interface TempoSeg { at: number; len: number; bpm: number; rampTo?: number; unit: { d: number; dots?: number } }
export interface PlanMark { at: number; name: string; kind: "marker" | "section" }
export interface PlanNote { track: number; occ: number; at: number; len: number; midi: number; vel: number; src: { bar: number; voice: number; beat: number; s: number }; reattack?: boolean }
export interface Diagnostic { code: string; scope: string; material: boolean; text: string }
export interface PlayPlan {
  occurrences: PlanOccurrence[]; tempo: TempoSeg[]; meters: { at: number; ts: [number, number] }[]; keys: { at: number; key: number }[];
  marks: PlanMark[]; notes: PlanNote[]; durationTicks: number; leadTicks: number; diagnostics: Diagnostic[];
}
export function compilePlay(song: Song): PlayPlan;
export function secondsAt(plan: PlayPlan, tick: number): number; // integrates ramps in closed form
```
Occurrence start and `len` are integers so positions stay exact; ticks `Q = 20160` are the prototype's rational positions (every beat length in `beatTicks` is integral except 11- and 13-tuplets, which `voiceTicks` already rounds).
- [x] **Step 1: Write the failing test** (`demoSong()` has 16 bars, repeat on bars 4-7 twice, tempo 108 then 116 at bar 8)
```ts
it("unrolls the demo song to 20 occurrences in written order", () => {
  const p = compilePlay(demoSong());
  expect(p.occurrences.map(o => o.bar)).toEqual([0,1,2,3,4,5,6,7,4,5,6,7,8,9,10,11,12,13,14,15]);
  expect(p.occurrences.map(o => o.pass).slice(4, 12)).toEqual([1,1,1,1,2,2,2,2]);
  expect(p.durationTicks).toBe(20 * 4 * Q);
});
it("secondsAt follows the tempo change", () => {
  const p = compilePlay(demoSong());
  expect(secondsAt(p, 12 * 4 * Q)).toBeCloseTo(12 * 4 * 60 / 108, 6);
  expect(secondsAt(p, p.durationTicks)).toBeCloseTo(12 * 4 * 60 / 108 + 8 * 4 * 60 / 116, 6);
});
it("unrolls endings and keeps end-of-track equal to the sum of occurrences", () => {
  const s = emptySong(); setRepeat(s.bars, 0, 3, 2); s.bars[2].ending = [1]; s.bars[3].ending = [2];
  const p = compilePlay(s);
  expect(p.occurrences.map(o => o.bar)).toEqual([0,1,2,0,1,3,4,5,6,7]);
  expect(p.durationTicks).toBe(p.occurrences.reduce((a, o) => a + o.len, 0));
});
it("section names repeat without numeric suffixes", () => {
  const p = compilePlay(demoSong());
  expect(p.marks.filter(m => m.kind === "section").map(m => m.name)).toEqual(["Intro","Strofa","Strofa","Ritornello","Solo"]);
});
it("pickup silence applies once before the first occurrence", () => {
  const s = emptySong(); s.bars[0].pickup = true; s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }]];
  setRepeat(s.bars, 0, 1, 2);
  const p = compilePlay(s);
  expect(p.leadTicks).toBe(3 * Q);
  expect(p.occurrences[2].start).toBe(Q + 4 * Q);   // second pass is not preceded by silence
});
it("overfull bar notes are skipped and flagged without a toast", () => {
  const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }, { d: 4, notes: [{ s: 0, f: 1 }] }]];
  const p = compilePlay(s);
  expect(p.notes.filter(n => n.src.bar === 0)).toHaveLength(1);
  expect(p.diagnostics.map(d => d.code)).toContain("bar.overfull");
});
it("a range marker produces a single start mark", () => {
  const s = emptySong(); s.bars[1].marker = "Hook"; s.bars[1].markerEnd = 3;
  expect(compilePlay(s).marks.filter(m => m.name === "Hook")).toHaveLength(1);
});
```
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- perfplan` -> `Failed to resolve import "./perfplan"`.
- [x] **Step 3: Implement `compilePlay` and `secondsAt` in `app/src/perfplan.ts`**: move the pass-tracking loop from `audio.ts:performance_` (same pass/ending semantics), effective tempo carried forward from the last `tempo`, `bar.tempoRamp` produces a `TempoSeg` with `rampTo` over the bar, notes carry `vel` from `DYN` and tied notes are merged into the first note's `len` (same rule as `scheduleBar`), `leadTicks = pickup ? barTicks(bar0) - barContentTicks(bar0) : 0` applied once. `audio.ts` imports `compilePlay` and maps `PlanOccurrence` to its seconds-based `Occurrence`; delete `performance_`.
- [x] **Step 4: Run test to verify it passes**: `pnpm --dir app test -- perfplan`; `pnpm --dir app exec tsc --noEmit`.
- [x] **Step 5: Commit** `git add app/src/perfplan.ts app/src/perfplan.test.ts app/src/audio.ts`; `feat: compile a destination-neutral performance plan`
**Evidence:** `app/src/perfplan.ts:compilePlay,timeline,secondsAt,occLen`, `app/src/core/playback.ts:toOccurrences,tickSeconds`, `app/src/audio.ts:scheduleBar`, tests `perfplan.test.ts`, `audio.ramp.test.ts`, `core/playback.test.ts`

### Task 5: Bounded plan for mid-start, selection and range export
**Files:** Modify `app/src/perfplan.ts`, `app/src/perfplan.test.ts`
**Interfaces:** Consumes `compilePlay`. Produces `boundPlan(plan: PlayPlan, from: number, to: number): PlayPlan` (ticks on the unrolled timeline; positions re-based so `from` becomes 0, `leadTicks` set to 0) and `stateAt(plan: PlayPlan, tick: number): { bpm: number; ts: [number, number]; key: number; dyn: Record<number, number> }`.
- [x] **Step 1: Write the failing test**
```ts
it("reattacks a tied note crossing the range start for its remaining length", () => {
  const s = emptySong();
  s.tracks[0].bars[0] = [[{ d: 2, notes: [{ s: 0, f: 3 }] }, { d: 2, notes: [{ s: 0, f: 3, tie: true }] }]];
  const p = boundPlan(compilePlay(s), Q, 4 * Q);   // starts at the tied second half
  const n = p.notes.filter(x => x.src.bar === 0);
  expect(n).toHaveLength(1);
  expect(n[0]).toMatchObject({ at: 0, len: 3 * Q, reattack: true });
});
it("truncates a tail crossing the range end at the boundary", () => {
  const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }]];
  const p = boundPlan(compilePlay(s), 0, 2 * Q);
  expect(p.notes[0].len).toBe(2 * Q);
  expect(p.durationTicks).toBe(2 * Q);
});
it("reconstructs tempo and dynamics before the start", () => {
  const p = compilePlay(demoSong());
  const st = stateAt(p, 12 * 4 * Q);             // first bar of Ritornello
  expect(st.bpm).toBe(116);
  expect(st.dyn[0]).toBeGreaterThan(0);
});
it("an empty range yields a plan with zero notes and zero duration", () => {
  expect(boundPlan(compilePlay(emptySong()), 5, 5).durationTicks).toBe(0);
});
```
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- perfplan` -> `boundPlan is not a function`.
- [x] **Step 3: Implement `boundPlan` and `stateAt` in `app/src/perfplan.ts`**: notes that start before `from` and end after it are kept with `at = 0`, `reattack = true`, `len = end - from`; notes ending after `to` are cut to `to`; tempo/meter/key/mark events before `from` collapse into one event at 0 (state reconstruction); `Player.play` uses `boundPlan` for launch positions instead of only skipping tied notes.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/perfplan.ts app/src/perfplan.test.ts app/src/audio.ts`; `feat: bound a performance plan with reattack and truncation`
**Evidence:** `app/src/perfplan.ts:boundPlan,stateAt,PlanDyn`, `app/src/audio.ts:Player.play,reattack,scheduleBar`, tests `perfplan.test.ts`, `audio.launch.test.ts`

### Task 6: Launch resolution and transport commands
**Files:** Create `app/src/transport.ts`, `app/src/transport.test.ts`; Modify `app/src/commands.ts`, `app/src/audio.ts`, `app/src/main.ts`
**Interfaces:** Consumes `st.anchor`, `st.cur`, `player`. Produces:
```ts
export type Launch = { from: { bar: number; tick: number }; to: { bar: number; tick: number } | null };
export function resolveLaunch(sel: { start: Pos; end: Pos } | null, playCursor: Pos, mode: "continue" | "selectionOnly"): Launch;
export class Transport { launch: Launch | null; position: number; pause(): number; resume(): void; stop(): Launch["from"]; }
```
New commands: `playSelection` key `Shift+ ` (selection only), `pause`, `panic`. Existing `play` key `" "` uses `resolveLaunch(..., "continue")`; `Escape` and stop return the playback cursor to `launch.from` and never touch `st.cur`.
- [x] **Step 1: Write the failing test**
```ts
it("space with a selection starts at its beginning and continues", () =>
  expect(resolveLaunch({ start: { bar: 2, tick: 0 }, end: { bar: 3, tick: 0 } }, { bar: 9, tick: 0 }, "continue"))
    .toEqual({ from: { bar: 2, tick: 0 }, to: null }));
it("shift+space stops at the selection end", () =>
  expect(resolveLaunch({ start: { bar: 2, tick: 0 }, end: { bar: 3, tick: 0 } }, { bar: 9, tick: 0 }, "selectionOnly").to).toEqual({ bar: 3, tick: 0 }));
it("without a selection it starts at the playback cursor", () =>
  expect(resolveLaunch(null, { bar: 5, tick: 40 }, "continue").from).toEqual({ bar: 5, tick: 40 }));
it("a selection never solos tracks", () => { const s = demoSong(); resolveLaunch({ start: { bar: 0, tick: 0 }, end: { bar: 1, tick: 0 } }, { bar: 0, tick: 0 }, "continue"); expect(s.tracks.some(t => t.solo)).toBe(false); });
it("pause resumes from the paused position and stop returns to launch", () => {
  const t = new Transport(); t.launch = { from: { bar: 2, tick: 0 }, to: null }; t.position = 123.4;
  expect(t.pause()).toBe(123.4); expect(t.stop()).toEqual({ bar: 2, tick: 0 });
});
```
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- transport` -> missing module.
- [x] **Step 3: Implement `resolveLaunch` and `Transport` in `app/src/transport.ts`**; `Player.play(bar, tick, until?)` gains the optional end `Launch["to"]` and stops there; `panic` calls `engine.halt()`; add the commands to `app/src/commands.ts` (remappable through the existing `customize.ts` key table) and to the transport toolbar group in `app/src/main.ts`.
- [x] **Step 4: Run test to verify it passes**; Playwright script step: open `app/dist` via `pnpm --dir app exec vite preview`, select bars 3-4 with Shift+click, press `Shift+Space`, assert `#pos` shows bar 4 then returns to bar 3 and `st.cur` is unchanged.
- [x] **Step 5: Commit** `git add app/src/transport.ts app/src/transport.test.ts app/src/commands.ts app/src/audio.ts app/src/main.ts`; `feat: selection playback, pause, stop-to-launch and panic`
**Evidence:** transport.ts, Player until/panic, commands playSelection and panic; 1996 tests green, keyboard e2e ok.

### Task 7: Occurrence choice for repeated written material
**Files:** Modify `app/src/perfplan.ts`, `app/src/perfplan.test.ts`, `app/src/audio.ts`
**Interfaces:** Consumes `PlayPlan`. Produces `pickOccurrence(plan: PlayPlan, bar: number, context?: { pass?: number; fromOcc?: number }): number` (index into `plan.occurrences`) and a visible pass indicator `Player.onPass: (pass: number, of: number) => void`.
- [x] **Step 1: Write the failing test**
```ts
it("starting inside a repeat picks the first occurrence", () => expect(pickOccurrence(compilePlay(demoSong()), 5)).toBe(5));
it("with a structural context it picks the nearest occurrence", () => expect(pickOccurrence(compilePlay(demoSong()), 5, { fromOcc: 9 })).toBe(9));
it("an explicit pass overrides both", () => expect(pickOccurrence(compilePlay(demoSong()), 5, { pass: 2 })).toBe(9));
it("a bar that is never played yields -1", () => expect(pickOccurrence(compilePlay(songWithEnding()), 3, { pass: 1 })).toBe(-1));
```
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- perfplan` -> `pickOccurrence is not a function`.
- [x] **Step 3: Implement `pickOccurrence` in `app/src/perfplan.ts`**; `Player.play` calls it instead of `findIndex(o => o.bar === bar)` (`audio.ts`) and publishes the pass number to the LCD in `main.ts` (`#pos`), no dialog.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/perfplan.ts app/src/perfplan.test.ts app/src/audio.ts app/src/main.ts`; `feat: choose and show the performance pass`
**Evidence:** `app/src/perfplan.ts:pickOccurrence,PlanOccurrence.of`, `app/src/audio.ts:Player.play,onPass,passNow`, `app/src/main.ts:drawClock`, `app/src/commands.ts` id `playPass`, tests `perfplan.test.ts`, `audio.launch.test.ts`

### Task 8: Metronome accents and numeric precount
**Files:** Create `app/src/metronome.ts`, `app/src/metronome.test.ts`; Modify `app/src/audio.ts`, `app/src/commands.ts`, `app/src/state.ts` (local precount per song, not in the document)
**Interfaces:** Produces `meterGroups(ts: [number, number]): number[]` (beat counts per accent group), `clicksForBar(ts: [number, number], ticksInBar: number): { at: number; accent: "strong" | "medium" | "weak" }[]`, `precountBars(song: Song, bars: number, startBar: number): { at: number; accent: ... }[]`. `Player.countIn: boolean` becomes `Player.precount: number` (bars, 0 allowed) and `Player.clickGain: number` (independent level).
- [x] **Step 1: Write the failing test**
```ts
it("4/4 groups as 4 simple beats", () => expect(meterGroups([4, 4])).toEqual([1, 1, 1, 1]));
it("6/8 is compound: two groups of three", () => expect(meterGroups([6, 8])).toEqual([3, 3]));
it("7/8 is irregular and defaults to 2+2+3", () => expect(meterGroups([7, 8])).toEqual([2, 2, 3]));
it("accents: strong on group 1, medium on later groups", () =>
  expect(clicksForBar([6, 8], 6 * (Q / 2)).map(c => c.accent)).toEqual(["strong","weak","weak","medium","weak","weak"]));
it("precount of zero bars is silent", () => expect(precountBars(emptySong(), 0, 0)).toEqual([]));
it("two precount bars give two bars of clicks", () => expect(precountBars(emptySong(), 2, 0)).toHaveLength(8));
it("a pickup precount uses the written meter, not a false measure", () => {
  const s = emptySong(); s.bars[0].pickup = true;
  expect(precountBars(s, 1, 0)).toHaveLength(4);
});
```
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- metronome` -> missing module.
- [x] **Step 3: Implement `meterGroups`, `clicksForBar`, `precountBars` in `app/src/metronome.ts`**; replace `Player.click` strong-only-on-beat-1 and the boolean `countIn` in `audio.ts`; `commands.ts` id `countIn` opens a numeric form (existing `form` helper); the per-song override is kept in `state.ts` local state keyed by song title, never in `Song`. Sound selection for the click stays the built-in `click` voice (`crates/audio/src/synth.rs`); a medium accent uses the existing gain field of `Sound`.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/metronome.ts app/src/metronome.test.ts app/src/audio.ts app/src/commands.ts app/src/state.ts`; `feat: metrically grouped metronome and numeric precount`
**Evidence:** `app/src/metronome.ts`, `Player.precount`, `Player.clickGain`, commands `countIn` and `clickLevel`; 2042 tests green.

### Task 9: Standard MIDI File writer and tempo-ramp sampling
**Files:** Create `app/src/smf.ts`, `app/src/smf.test.ts`
**Interfaces:** Consumes `PPQ`, `TempoSeg`, `secondsAt`. Produces:
```ts
export type MidiEvent = { at: number } & (
  | { type: "tempo"; usPerQuarter: number } | { type: "meter"; num: number; den: number } | { type: "key"; sf: number }
  | { type: "marker"; text: string } | { type: "trackName"; text: string } | { type: "program"; ch: number; value: number }
  | { type: "cc"; ch: number; cc: number; value: number } | { type: "bend"; ch: number; value: number }
  | { type: "on"; ch: number; key: number; vel: number } | { type: "off"; ch: number; key: number } | { type: "end" });
export function encodeSmf(tracks: MidiEvent[][], ppq?: number): Uint8Array;   // format 1, track 0 is the conductor track
export function sampleRamp(seg: TempoSeg, maxErrorSeconds: number): { at: number; usPerQuarter: number }[]; // first and last point are exact
export function parseSmf(bytes: Uint8Array): { format: number; ppq: number; tracks: MidiEvent[][] }; // test helper
```
- [x] **Step 1: Write the failing test**
```ts
it("writes MThd format 1 with 960 ppq", () => {
  const b = encodeSmf([[{ at: 0, type: "end" }]]);
  expect(Array.from(b.slice(0, 14))).toEqual([0x4d,0x54,0x68,0x64, 0,0,0,6, 0,1, 0,1, 0x03,0xc0]);
});
it("encodes variable-length delta times", () => {
  const p = parseSmf(encodeSmf([[{ at: 0, type: "on", ch: 0, key: 60, vel: 90 }, { at: 200, type: "off", ch: 0, key: 60 }, { at: 200, type: "end" }]]));
  expect(p.tracks[0].map(e => e.at)).toEqual([0, 200, 200]);
});
it("a 120 bpm tempo is 500000 us per quarter", () => expect(tempoEvent(120).usPerQuarter).toBe(500000));
it("ramp sampling keeps exact endpoints", () => {
  const pts = sampleRamp({ at: 0, len: 4 * Q, bpm: 100, rampTo: 140, unit: { d: 4 } }, 0.002);
  expect(pts[0]).toEqual({ at: 0, usPerQuarter: 600000 });
  expect(pts.at(-1)!.usPerQuarter).toBe(Math.round(60e6 / 140));
});
it("ramp sampling stays within the stated timing error against the continuous ramp", () => {
  const seg = { at: 0, len: 8 * Q, bpm: 60, rampTo: 180, unit: { d: 4 } };
  const pts = sampleRamp(seg, 0.002);
  expect(maxTimingError(seg, pts)).toBeLessThanOrEqual(0.002);
});
it("ramp inside a repeated bar is sampled on both passes", () => {
  const s = emptySong(); s.bars[0].tempo = 100; s.bars[0].tempoRamp = 140; setRepeat(s.bars, 0, 0, 2);
  const ev = tempoMapEvents(compilePlay(s));
  expect(ev.filter(e => e.at === 0 || e.at === PPQ * 4).map(e => e.usPerQuarter)).toEqual([600000, 600000]);
});
it("marker text is preserved byte for byte", () => expect(parseSmf(encodeSmf([[{ at: 0, type: "marker", text: "Ritornello" }, { at: 0, type: "end" }]])).tracks[0][0]).toMatchObject({ text: "Ritornello" }));
```
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- smf` -> missing module.
- [x] **Step 3: Implement `encodeSmf`, `sampleRamp`, `parseSmf`, `tempoMapEvents` in `app/src/smf.ts`**; the timing-error bound is a builder decision: 2 ms accumulated against the closed-form `secondsAt`; sorting is stable by `at` with `end` last; conductor track (tempo, meter, key, markers) is track 0.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/smf.ts app/src/smf.test.ts`; `feat: standard midi file writer with bounded tempo ramp sampling`
**Evidence:** `app/src/smf.ts` (encodeSmf, parseSmf, sampleRamp, maxTimingError, tempoMapEvents); 2086 tests green, all mutants killed except the equivalents in the ledger.

### Task 10: Tempo-map-only export
**Files:** Create `app/src/tempomap.ts`, `app/src/tempomap.test.ts`
**Interfaces:** Consumes `PlayPlan`, `encodeSmf`, `tempoMapEvents`. Produces `exportTempoMap(plan: PlayPlan): Uint8Array`.
- [x] **Step 1: Write the failing test**
```ts
it("contains no notes and one track", () => {
  const p = parseSmf(exportTempoMap(compilePlay(demoSong())));
  expect(p.format).toBe(1);
  expect(p.tracks).toHaveLength(1);
  expect(p.tracks[0].some(e => e.type === "on" || e.type === "off")).toBe(false);
});
it("ends exactly at the unrolled duration", () => {
  const plan = compilePlay(demoSong());
  const t = parseSmf(exportTempoMap(plan)).tracks[0];
  expect(t.at(-1)).toMatchObject({ type: "end", at: Math.round((plan.leadTicks + plan.durationTicks) * PPQ / Q) });
});
it("contains tempo, meter, key and section markers at performance positions", () => {
  const t = parseSmf(exportTempoMap(compilePlay(demoSong()))).tracks[0];
  expect(t.filter(e => e.type === "tempo").map(e => e.usPerQuarter)).toEqual([555556, 517241]);
  expect(t.filter(e => e.type === "marker").map(e => e.text)).toEqual(["Intro","Strofa","Strofa","Ritornello","Solo"]);
  expect(t.find(e => e.type === "key")).toMatchObject({ sf: 1 });
});
it("a pickup shifts everything by the missing silence", () => {
  const s = emptySong(); s.bars[0].pickup = true; s.bars[1].marker = "A"; s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }]];
  const t = parseSmf(exportTempoMap(compilePlay(s))).tracks[0];
  expect(t.find(e => e.type === "marker")!.at).toBe(4 * PPQ); // 3 quarters silence + 1 quarter pickup
});
it("a range marker exports only its start", () => {
  const s = emptySong(); s.bars[1].marker = "Hook"; s.bars[1].markerEnd = 3;
  expect(parseSmf(exportTempoMap(compilePlay(s))).tracks[0].filter(e => e.type === "marker")).toHaveLength(1);
});
```
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- tempomap` -> missing module.
- [x] **Step 3: Implement `exportTempoMap` in `app/src/tempomap.ts`** (one conductor track: tempo and sampled ramps, time signatures, key signatures, markers, `end` at `leadTicks + durationTicks` converted to PPQ).
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/tempomap.ts app/src/tempomap.test.ts`; `feat: export a note-free tempo map`
**Evidence:** `app/src/tempomap.ts` (conductorEvents, exportTempoMap); 2096 tests green, mutants killed.

### Task 11: MIDI 1.0 channel and port allocator
**Files:** Create `app/src/midialloc.ts`, `app/src/midialloc.test.ts`
**Interfaces:** Consumes `Track`, `PlanNote`. Produces:
```ts
export interface ChannelSlot { port: number; ch: number }           // ch 0..15, drums at ch 9 on each port
export interface Allocation { primary: ChannelSlot[]; borrow(track: number, at: number, until: number): ChannelSlot | null; release(slot: ChannelSlot, at: number): void; losses: Diagnostic[] }
export function allocate(tracks: Track[], opts: { maxPorts: number }): Allocation;
```
- [x] **Step 1: Write the failing test**
```ts
it("gives drums channel 10 (index 9) and skips it for pitched tracks", () => {
  const a = allocate([newTrack("electric","G",1,"#000"), newTrack("drums","D",1,"#000")], { maxPorts: 1 });
  expect(a.primary[1]).toEqual({ port: 0, ch: 9 });
  expect(a.primary[0].ch).not.toBe(9);
});
it("seventeen pitched tracks spill to a second port when allowed", () => {
  const tr = Array.from({ length: 17 }, () => newTrack("electric","G",1,"#000"));
  expect(allocate(tr, { maxPorts: 2 }).primary.at(-1)!.port).toBe(1);
});
it("a borrowed channel returns to the pool after release", () => {
  const a = allocate([newTrack("electric","G",1,"#000")], { maxPorts: 1 });
  const s = a.borrow(0, 0, 100)!; a.release(s, 100);
  expect(a.borrow(0, 100, 200)).toEqual(s);
});
it("exhausted pool reports a loss instead of bending the shared channel", () => {
  const tr = Array.from({ length: 15 }, () => newTrack("electric","G",1,"#000"));
  const a = allocate(tr, { maxPorts: 1 });
  expect(a.borrow(0, 0, 100)).toBeNull();
  expect(a.losses.some(l => l.code === "midi.channels.exhausted" && l.material)).toBe(true);
});
```
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- midialloc` -> missing module.
- [x] **Step 3: Implement `allocate` in `app/src/midialloc.ts`** (greedy interval pool, 15 pitched channels per port, drum channel reserved per port; heuristic is a builder decision).
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/midialloc.ts app/src/midialloc.test.ts`; `feat: bounded midi 1.0 channel and port allocator`
**Evidence:** `app/src/midialloc.ts` (allocate), `smf.ts` port event; 2100+ tests green, mutants killed.

### Task 12: Track rendering to MIDI with technique mapping
**Files:** Create `app/src/midirender.ts`, `app/src/midirender.test.ts`
**Interfaces:** Consumes `PlayPlan`, `Allocation`, `MidiEvent`, `Track`. Produces `renderTracks(plan: PlayPlan, song: Song, alloc: Allocation): { tracks: MidiEvent[][]; diagnostics: Diagnostic[] }` and `GM_PROGRAM: Record<string, number>` for `Track.kind` and `Track.instrument`.
Mapping (a documented approximation table): bend -> pitch-bend on the note's own (possibly borrowed) channel, range plus/minus 2 semitones; vibrato -> CC1; slide shift/legato -> pitch bend glide; dead note -> short note; palm mute -> shortened length; hairpin -> CC11 ramp; track volume -> CC7, pan -> CC10 at the start; unsupported (harmonics other than octave shift, trill, tap) -> approximated, reported as `technique.approximated`.
- [x] **Step 1: Write the failing test**
```ts
it("emits one midi track per sashimi track with program, volume and pan", () => {
  const song = demoSong(), plan = compilePlay(song);
  const { tracks } = renderTracks(plan, song, allocate(song.tracks, { maxPorts: 1 }));
  expect(tracks).toHaveLength(song.tracks.length);
  expect(tracks[0].find(e => e.type === "program")).toBeDefined();
  expect(tracks[0].find(e => e.type === "cc" && e.cc === 7)).toBeDefined();
});
it("notes on and off pair up and the drum track uses channel 10", () => {
  const song = demoSong(), plan = compilePlay(song);
  const { tracks } = renderTracks(plan, song, allocate(song.tracks, { maxPorts: 1 }));
  const drums = tracks[4].filter(e => e.type === "on");
  expect(drums.every(e => e.type === "on" && e.ch === 9)).toBe(true);
  for (const t of tracks) expect(t.filter(e => e.type === "on").length).toBe(t.filter(e => e.type === "off").length);
});
it("a bend on one string of a chord goes to a borrowed channel, not to the chord", () => {
  const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 5, bend: 4 }, { s: 1, f: 5 }] }]];
  const song = s, { tracks } = renderTracks(compilePlay(s), s, allocate(s.tracks, { maxPorts: 1 }));
  const on = tracks[0].filter(e => e.type === "on") as { ch: number }[];
  expect(new Set(on.map(e => e.ch)).size).toBe(2);
});
it("a harmonic other than an octave shift is reported as approximated", () => {
  const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 5, trill: true }] }]];
  expect(renderTracks(compilePlay(s), s, allocate(s.tracks, { maxPorts: 1 })).diagnostics.map(d => d.code)).toContain("technique.approximated");
});
it("every note off precedes the end of the track", () => {
  const song = demoSong(), plan = compilePlay(song);
  const { tracks } = renderTracks(plan, song, allocate(song.tracks, { maxPorts: 1 }));
  const end = Math.round((plan.leadTicks + plan.durationTicks) * PPQ / Q);
  for (const t of tracks) expect(Math.max(...t.map(e => e.at))).toBeLessThanOrEqual(end);
});
```
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- midirender` -> missing module.
- [x] **Step 3: Implement `renderTracks` in `app/src/midirender.ts`**; pitch uses `PlanNote.midi` (already includes capo and harmonic shift from `audio.ts:harmonicShift`, moved into `perfplan.ts`).
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/midirender.ts app/src/midirender.test.ts app/src/perfplan.ts`; `feat: render plan tracks to midi with documented technique fallbacks`
**Evidence:** `app/src/midirender.ts` (renderTracks, GM_PROGRAM), `PlanOccurrence.cut`; 2183 tests green, survivors only the ledgered equivalents.

### Task 13: Deterministic humanization
**Files:** Create `app/src/humanize.ts`, `app/src/humanize.test.ts`; Modify `app/src/audio.ts` (playback honors the local amount)
**Interfaces:** Produces `humanize(plan: PlayPlan, amountPct: number, seed?: string): PlayPlan` (`amountPct` 0 to 100, default 0 returns the same plan object).
- [x] **Step 1: Write the failing test**
```ts
it("amount 0 returns the input unchanged", () => { const p = compilePlay(demoSong()); expect(humanize(p, 0)).toBe(p); });
it("is deterministic for identical content and amount", () => {
  const p = compilePlay(demoSong());
  expect(humanize(p, 50)).toEqual(humanize(p, 50));
});
it("keeps simultaneous notes of a chord simultaneous", () => {
  const p = humanize(compilePlay(demoSong()), 100);
  const byAt = new Map<string, Set<number>>();
  for (const n of p.notes.filter(x => x.src.bar === 8 && x.track === 0)) { const k = `${n.src.beat}`; (byAt.get(k) ?? byAt.set(k, new Set()).get(k)!).add(n.at); }
  for (const set of byAt.values()) expect(set.size).toBe(1);
});
it("never moves occurrence boundaries or the duration", () => {
  const p = compilePlay(demoSong()), h = humanize(p, 100);
  expect(h.occurrences).toEqual(p.occurrences); expect(h.durationTicks).toBe(p.durationTicks);
});
it("variation is bounded", () => {
  const p = compilePlay(demoSong()), h = humanize(p, 100);
  p.notes.forEach((n, i) => { expect(Math.abs(h.notes[i].at - n.at)).toBeLessThanOrEqual(Q / 32); expect(Math.abs(h.notes[i].vel - n.vel)).toBeLessThanOrEqual(0.15); });
});
```
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- humanize` -> missing module.
- [x] **Step 3: Implement `humanize` in `app/src/humanize.ts`** (seeded integer hash of track, bar, beat; timing bound `Q / 32` and velocity bound 0.15 at 100 percent, scaled linearly; drums keep timing).
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/humanize.ts app/src/humanize.test.ts app/src/audio.ts`; `feat: deterministic humanization amount`
**Evidence:** `app/src/humanize.ts`, `Player.humanize`, command `humanize`; 2224 tests green, mutants killed except ledgered equivalents.

### Task 14: Export orchestration and loss report
**Files:** Create `app/src/exportmidi.ts`, `app/src/exportmidi.test.ts`
**Interfaces:** Consumes `compilePlay`, `boundPlan`, `humanize`, `allocate`, `renderTracks`, `encodeSmf`, `exportTempoMap`. Produces:
```ts
export interface ExportOptions { range?: { fromBar: number; toBar: number }; humanizePct?: number; maxPorts?: number }
export interface ExportReport { items: { code: string; scope: string; material: boolean; text: string }[]; materialCount: number }
export function exportMidi(song: Song, opts?: ExportOptions): { bytes: Uint8Array; report: ExportReport };
export function analyzeExport(song: Song, opts?: ExportOptions): ExportReport;  // same report without encoding, for the confirmation dialog
```
Report items required by the spec: unsupported techniques or controllers, channel or port exhaustion, bank-specific articulation loss (none until banks exist), humanization inclusion, range-marker end loss, pickup silence with offset, excluded active experiments (always 0 until Spec 004 lands; the field is reported as informational).
- [x] **Step 1: Write the failing test**
```ts
it("complete export is type 1, unrolled, and ends at the plan duration", () => {
  const song = demoSong(), plan = compilePlay(song);
  const p = parseSmf(exportMidi(song).bytes);
  expect(p.format).toBe(1);
  expect(p.tracks).toHaveLength(1 + song.tracks.length);   // conductor + one per track
  expect(Math.max(...p.tracks.flat().map(e => e.at))).toBe(Math.round(plan.durationTicks * PPQ / Q));
});
it("range export reattacks and truncates", () => {
  const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }]];
  const p = parseSmf(exportMidi(s, { range: { fromBar: 0, toBar: 0 } }).bytes);
  expect(p.tracks[1].filter(e => e.type === "off").every(e => e.at <= 4 * PPQ)).toBe(true);
});
it("humanization is off unless requested and then reported", () => {
  expect(analyzeExport(demoSong()).items.map(i => i.code)).not.toContain("humanize.included");
  expect(analyzeExport(demoSong(), { humanizePct: 30 }).items.map(i => i.code)).toContain("humanize.included");
});
it("reports a range marker end loss and the pickup offset", () => {
  const s = emptySong(); s.bars[0].pickup = true; s.bars[1].marker = "Hook"; s.bars[1].markerEnd = 3;
  const codes = analyzeExport(s).items.map(i => i.code);
  expect(codes).toContain("marker.range.end.lost"); expect(codes).toContain("pickup.offset");
});
it("material losses are counted, repeat expansion is informational", () => {
  const r = analyzeExport(demoSong());
  expect(r.items.find(i => i.code === "repeats.expanded")!.material).toBe(false);
});
it("two exports of the same song are byte-identical", () => expect(exportMidi(demoSong()).bytes).toEqual(exportMidi(demoSong()).bytes));
```
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- exportmidi` -> missing module.
- [x] **Step 3: Implement `exportMidi` and `analyzeExport` in `app/src/exportmidi.ts`** (range bars map to unrolled ticks with the first compatible occurrence, `pickOccurrence` from Task 7; range export drops the pickup lead only when the range does not start at bar 0).
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/exportmidi.ts app/src/exportmidi.test.ts`; `feat: midi export orchestration with pre-export loss analysis`
**Evidence:** `app/src/exportmidi.test.ts` 31 tests, RED by missing module, 28 mutants checked.

### Task 15: Atomic file output and export commands
**Files:** Create `crates/formats/src/fsio.rs`; Modify `crates/formats/src/lib.rs`, `app/src-tauri/src/lib.rs`, `app/src/commands.ts`, `app/src/dialogs.ts`, `app/src/main.ts`; Test in `crates/formats/src/fsio.rs`
**Interfaces:** Produces Rust `pub fn write_atomic(path: &Path, bytes: &[u8], verify: impl Fn(&[u8]) -> bool) -> Result<(), String>` (write temp in the same directory, `sync_all`, read back and verify, rename), Tauri command `export_file(path: PathBuf, bytes: Vec<u8>) -> Result<(), String>` (verifies the `MThd` header), commands `midi` (replaces the `soon` stub) and `tempoMap` in `app/src/commands.ts`, and a report dialog `confirmExport(report: ExportReport): Promise<boolean>` in `app/src/dialogs.ts` (modal only when `report.materialCount > 0`, otherwise a summary line).
If the plan for Spec 003 already provides `write_atomic`, reuse it and delete this file; the `library_save` pattern (`app/src-tauri/src/lib.rs`, commit ca054a5) is the model.
- [x] **Step 1: Write the failing test**
```rust
#[test] fn replaces_atomically_and_keeps_old_file_on_failed_verify() {
    let d = std::env::temp_dir().join(format!("sashimi-fsio-{}", std::process::id())); std::fs::create_dir_all(&d).unwrap();
    let p = d.join("out.mid"); std::fs::write(&p, b"MThd-old").unwrap();
    assert!(write_atomic(&p, b"garbage", |b| b.starts_with(b"MThd")).is_err());
    assert_eq!(std::fs::read(&p).unwrap(), b"MThd-old");
    assert!(std::fs::read_dir(&d).unwrap().all(|e| !e.unwrap().file_name().to_string_lossy().ends_with(".tmp")));
    write_atomic(&p, b"MThd-new", |b| b.starts_with(b"MThd")).unwrap();
    assert_eq!(std::fs::read(&p).unwrap(), b"MThd-new");
}
```
- [x] **Step 2: Run test to verify it fails**: `cargo test` in `crates/formats` -> `cannot find function write_atomic`.
- [x] **Step 3: Implement `write_atomic` in `crates/formats/src/fsio.rs`**, the `export_file` command in `app/src-tauri/src/lib.rs` (registered in the `invoke_handler`), and the two commands with a save dialog; on any error show a non-modal message through `st.hint` and leave the old file. Playwright step: with the app in the browser (no Tauri), `midi` shows "Disponibile solo nell'app" instead of silently doing nothing.
- [x] **Step 4: Run test to verify it passes**: `cargo test` in `crates/formats`; `pnpm --dir app exec tsc --noEmit`; `pnpm --dir app exec vite build`.
- [x] **Step 5: Commit** `git add crates/formats/src/fsio.rs crates/formats/src/lib.rs app/src-tauri/src/lib.rs app/src/commands.ts app/src/dialogs.ts app/src/main.ts`; `feat: atomic midi and tempo-map file output`
**Evidence:** `crates/formats/tests/check_midi.rs` 5 tests, `app/src/midiexport.test.ts` 18, `commands.midiexport.test.ts` 12, `dialogs.confirmexport.test.ts` 4, `e2e/midiexport.mjs`; RED by missing `check_midi`.

### Task 16: Temporal-fill symbols
**Files:** Create `app/src/fill.ts`, `app/src/fill.test.ts`; Modify `app/src/render.ts`, `app/src/commands.ts`, `app/src/style.css`
**Interfaces:** Produces `fillOf(song: Song, track: number, bar: number, voice: number): { at: number; len: number } | null` (missing ticks of a used voice up to the bar length, `null` for an unused voice or a full bar) and command `fillToRests` (explicit conversion into real rests via `S.edit`).
- [x] **Step 1: Write the failing test**
```ts
it("an underfull used voice reports the missing tail", () => {
  const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 2, notes: [{ s: 0, f: 0 }] }]];
  expect(fillOf(s, 0, 0, 0)).toEqual({ at: 2 * Q, len: 2 * Q });
});
it("a completely unused voice shows no fill", () => expect(fillOf(emptySong(), 0, 0, 0)).toBeNull());
it("a full bar shows no fill", () => {
  const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 1, notes: [] }]];
  expect(fillOf(s, 0, 0, 0)).toBeNull();
});
it("the fill is not part of the performance plan", () => {
  const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 2, notes: [{ s: 0, f: 0 }] }]];
  expect(compilePlay(s).notes).toHaveLength(1);
});
it("converting to rests makes the voice full", () => {
  const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 2, notes: [{ s: 0, f: 0 }] }]];
  convertFillToRests(s, 0, 0, 0);
  expect(fillOf(s, 0, 0, 0)).toBeNull();
});
```
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- fill` -> missing module.
- [x] **Step 3: Implement `fillOf` and `convertFillToRests` in `app/src/fill.ts`**; `render.ts` draws reduced-opacity outlined symbols with a `<title>` tooltip "Silenzio in riproduzione" and skips them in the print path; they are not selectable (no hit target). Playwright step: open a score with a half-filled voice, assert the fill glyph count equals 1 and clicking it does not change `st.cur`.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/fill.ts app/src/fill.test.ts app/src/render.ts app/src/commands.ts app/src/style.css`; `feat: non-musical temporal-fill symbols for underfull voices`
**Evidence:** `app/src/fill.test.ts` 21, `fill.render.test.ts` 10, `commands.fill.test.ts` 10, `e2e/fill.mjs`; RED by missing module.

### Task 17: Sound resolution and missing-bank fallback logic
**Files:** Create `app/src/sound.ts`, `app/src/sound.test.ts`
**Interfaces:** Produces `SoundIntent { bank: string; preset: string; category: string }` (stored per track in the document later), `LocalSounds { installed: Set<string>; personal: Record<string, SoundIntent>; catalog: Set<string> }`, `resolveSound(intent: SoundIntent | undefined, track: Track, local: LocalSounds): { use: SoundIntent; layer: "composition" | "personal" | "gm"; missing?: { bank: string; downloadable: boolean } }`, `isDownloadable(bank: string, catalog: Set<string>): boolean`.
- [x] **Step 1: Write the failing test**
```ts
it("composition assignment wins when the bank is installed", () => expect(resolveSound(i("A","p1"), t(), L({ installed: ["A"] })).layer).toBe("composition"));
it("a missing bank falls back to the personal mapping, then to GM", () => {
  expect(resolveSound(i("X","p"), t(), L({ personal: { electric: i("B","q") }, installed: ["B"] })).layer).toBe("personal");
  expect(resolveSound(i("X","p"), t(), L({})).layer).toBe("gm");
});
it("opening never throws for a missing bank and reports it once", () => expect(resolveSound(i("X","p"), t(), L({})).missing).toEqual({ bank: "X", downloadable: false }));
it("only curated catalog ids are downloadable, never a url", () => {
  expect(isDownloadable("https://evil.example/x.sf2", new Set(["gm-lite"]))).toBe(false);
  expect(isDownloadable("gm-lite", new Set(["gm-lite"]))).toBe(true);
});
it("a track with no intent resolves to the GM emergency program for its kind", () => expect(resolveSound(undefined, bassTrack(), L({})).use.preset).toBe("gm:33"));
```
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- sound` -> missing module.
- [x] **Step 3: Implement `resolveSound` and `isDownloadable` in `app/src/sound.ts`** (pure; no engine, no network). Engine integration of a sample-based synthesizer and SF2/SF3 loading waits for the license and packaging validation named in the spec; this task only fixes the resolution contract and its security rule.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/sound.ts app/src/sound.test.ts`; `feat: three-layer sound resolution with safe fallback`
**Evidence:** `app/src/sound.test.ts` 24 tests, RED by missing module, 24 mutants checked.

### Task 18: Practice mode state machine
**Files:** Create `app/src/practice.ts`, `app/src/practice.test.ts`
**Interfaces:** Produces `PracticeConfig { start: number; max: number; stepPct?: number; stepBpm?: number; loopsPerStep: number; precountBars: number; pauseSeconds: number }` and `class Practice { constructor(cfg: PracticeConfig, baseBpm: number); onLoopComplete(): { speed: number; done: boolean }; previous(): number; pause(): void; resume(): void; speed: number }`. State is local only.
- [x] **Step 1: Write the failing test**
```ts
it("advances only after the configured number of completed loops", () => {
  const p = new Practice({ start: 0.6, max: 1, stepPct: 10, loopsPerStep: 2, precountBars: 0, pauseSeconds: 0 }, 100);
  expect(p.onLoopComplete().speed).toBeCloseTo(0.6, 6);
  expect(p.onLoopComplete().speed).toBeCloseTo(0.7, 6);
});
it("a bpm step is converted against the base tempo", () => {
  const p = new Practice({ start: 0.5, max: 1, stepBpm: 5, loopsPerStep: 1, precountBars: 0, pauseSeconds: 0 }, 100);
  p.onLoopComplete(); expect(p.speed).toBeCloseTo(0.55, 6);
});
it("never exceeds the maximum and reports done", () => {
  const p = new Practice({ start: 0.9, max: 1, stepPct: 50, loopsPerStep: 1, precountBars: 0, pauseSeconds: 0 }, 100);
  p.onLoopComplete(); expect(p.speed).toBe(1); expect(p.onLoopComplete().done).toBe(true);
});
it("previous level goes back one step and pause does not count a loop", () => {
  const p = new Practice({ start: 0.5, max: 1, stepPct: 10, loopsPerStep: 1, precountBars: 0, pauseSeconds: 0 }, 100);
  p.onLoopComplete(); p.onLoopComplete(); p.pause(); p.previous(); expect(p.speed).toBeCloseTo(0.6, 6);
});
```
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- practice` -> missing module.
- [x] **Step 3: Implement `Practice` in `app/src/practice.ts`**; wiring to `Player.speed` and a practice panel (keyboard accessible, text status) is the UI follow-up inside this task: a panel opened from the `Suono` menu with a Playwright step that fills the fields, starts a loop of bars 1-2 and asserts `#speedv` increases after `loopsPerStep` loops.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/practice.ts app/src/practice.test.ts app/src/main.ts app/src/commands.ts`; `feat: practice mode with loop-count tempo progression`
practice.test.ts 23, audio.loophook.test.ts 6, practicemode.test.ts 20, commands.practice.test.ts 14, e2e/practice.mjs OK, mutants killed

### Task 19: Destination latency compensation
**Files:** Create `app/src/latency.ts`, `app/src/latency.test.ts`
**Interfaces:** Produces `Destination { id: string; latencyMs: number; calibrated: boolean }` and `compensate(dests: Destination[], at: number): Map<string, number>` (per destination send time so audible results align to the slowest; faster destinations are delayed), `secondsToAudible(dests: Destination[]): number` used by the cursor and metronome so they share one reference. Profiles are stored in local application data only.
- [x] **Step 1: Write the failing test**
```ts
it("delays faster destinations to align with the slowest", () => {
  const m = compensate([{ id: "int", latencyMs: 10, calibrated: true }, { id: "usb", latencyMs: 40, calibrated: true }], 1.0);
  expect(m.get("usb")).toBeCloseTo(1.0, 6); expect(m.get("int")).toBeCloseTo(1.03, 6);
});
it("the metronome and cursor use the slowest latency as the reference", () => expect(secondsToAudible([{ id: "a", latencyMs: 5, calibrated: false }, { id: "b", latencyMs: 25, calibrated: true }])).toBeCloseTo(0.025, 6));
it("an uncalibrated destination is still scheduled", () => expect(compensate([{ id: "a", latencyMs: 20, calibrated: false }], 2).get("a")).toBeCloseTo(2, 6));
it("no destinations yields an empty map", () => expect(compensate([], 1).size).toBe(0));
```
- [x] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- latency` -> missing module.
- [x] **Step 3: Implement `compensate` and `secondsToAudible` in `app/src/latency.ts`**; the single-destination path replaces the fixed `0.015` offset in `Player.play` (`audio.ts`) with the value from this module; visible "not calibrated" text in the Track panel is a follow-up of the routing UI, outside this plan.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** `git add app/src/latency.ts app/src/latency.test.ts app/src/audio.ts`; `feat: latency compensation across destinations`
latency.test.ts 17, audio.latency.test.ts 3, mutants killed

### Task 20: Authoring the new bar fields
**Files:** Modify `app/src/commands.ts`, `app/src/automation.ts`, `app/src/locales/en.json`, `app/src/locales/it.json`; Create `app/src/barfields.ts`, `app/src/barfields.test.ts`
**Interfaces:** Consumes `Bar.tempoUnit`, `Bar.tempoRamp`, `Bar.pickup`, `Bar.marker`, `Bar.markerEnd` (Task 3), `S.edit`, `automation.ts:tempoSegments`. Produces `setTempoRamp(song, from, to, target): void` (bar `from` gets `tempoRamp = target`, validated with `MIN_BPM` and `MAX_BPM`), `setTempoUnit(song, bar, unit)`, `setPickup(song, bar, on)` (only bar 0 or the first bar of a section, never inside the middle of a repeat), `setMarker(song, bar, name, endBar?)` (empty name clears, `endBar` at or after `bar`), and commands `tempoRamp`, `pickup`, `marker`.
- [x] **Step 1: Write the failing test** (each setter, validation, undo through `S.edit`, tempo lane shows ramp and unit)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement** the setters in `app/src/barfields.ts`, the three commands, a ramp arrow and unit glyph on the tempo lane segment, catalog keys in both locales
- [x] **Step 4: Run test to verify it passes**; e2e check in the existing keyboard script that `Shift+Space`, the tempo form and the marker command do not break navigation
- [x] **Step 5: Commit** `feat: author tempo ramps and units, pickup bars and markers`
barfields.test.ts 49, commands.barfields.test.ts 25, automation.test.ts extended, e2e/barfields.mjs and keyboard.mjs OK, mutants killed

## Open questions and ambiguities

- Pickups are not in the prototype model; `Bar.pickup` (Task 3) is a placeholder that must follow the representation decided in Spec 001.
- Marker and range-marker fields (`Bar.marker`, `Bar.markerEnd`) are a prototype placeholder; Spec 001 owns the event model.
- The sync-validity refusal for independent structure groups cannot be planned until the group model exists; `exportMidi` compiles the single global structure and the report has no group item yet.
- The spec leaves the SMF resolution open; this plan uses 960 per quarter (`Q = 20160` divides it exactly except for 11- and 13-tuplets, which round, an accepted sub-tick error).
