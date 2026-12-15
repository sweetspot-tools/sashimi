# DAW Link and Synchronization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an open score follow a linked DAW (transport, position, tempo, meter, section labels) through an explicit, reviewable, optional link.
**Architecture:** Pure TypeScript modules under `app/src/link/` own timeline mapping, alignment, regions, the link state machine and the three-way review (Vitest-testable, no I/O). A new Rust crate `crates/link` owns the MIDI sync codec, the MIDI endpoint and the adapter-neutral `ProjectAdapter` trait, exposed to the app through Tauri commands and events. The dedicated per-DAW adapter is a later deliverable behind that trait; its target is chosen in private research, so this plan proves the boundary with an in-memory fake DAW.
**Tech Stack:** TypeScript (Vitest), Rust (`midir`, `serde`), Tauri 2 commands/events, ALSA sequencer (Linux first).
**Spec:** docs/specs/012-daw-link-and-synchronization.md

## Global Constraints

- "The link is optional. The score and its ordinary editing and playback workflows remain available on their own." (Intent)
- "The musician explicitly connects an open composition to a DAW endpoint." No silent start. (Connection and capabilities)
- "For a project-aware connection, the musician selects or confirms the target DAW project before any write."
- Transport shows exactly one of: disconnected, connected, synchronized, diverged.
- "The first complete measure of the reference grid is the score alignment point. It maps to bar 1 in an empty DAW project by default." Alternative: any DAW bar (example: bar 5 after four bars of pre-roll). "A pickup occupies the time immediately before the alignment point"; if the destination cannot place it, offer a later valid bar and show the alignment before confirmation.
- Shared structure provides the DAW grid; independent structures need a reference group chosen at connection, "fixed for the link as the musician changes active tracks"; changing it is an explicit realignment with a preview.
- "Tempo is global and the selected group contributes only the external meter and measure grid."
- A combined link needs a valid compiled performance; report the first incompatible anchor. Unrepresentable grid, ramp or exceptional measure is a compatibility difference shown before writing.
- "Project-data exchange links the Original." Incoming changes target the Original explicitly.
- Live: cursor moves in either application move the peer; play, pause, stop follow the linked transport; "Recording is controlled in the DAW"; "Live position follows the playback cursor, leaving the insertion cursor under the editor's ordinary controls."
- Clock: the DAW supplies it for the project-aware link; the basic link picks a source from endpoint capabilities.
- Peer-caused updates are recognized to avoid seek ping-pong; uncertain alignment shows the position as unmapped.
- Regions: one region per song-section occurrence spanning its complete performed duration (4 written measures performed 4 times = one 16-bar region, all four passes addressable); an independently placed occurrence gets its own region even if it shares a linked definition.
- "Only section labels are exchanged as linked project metadata." Notes, comments, free markers and annotations are never exchanged.
- Moving or resizing a DAW region is a divergence; offer restoring derived bounds. Renaming a shared definition previews all affected regions.
- Review: show destination, affected positions or sections and resulting values; compare with the last confirmed state; same fact changed on both sides shows the original value and both candidates. Unconfirmed changes stay pending. DAW tempo changes apply to the shared plan; DAW meter changes apply to the reference group and are checked against other groups at shared anchors.
- A write is offered "only when it can determine and present" consequences to DAW clips, automation and markers (including beyond the linked interval) "or preserve the affected objects' positions and durations". Replacing an unlinked DAW region needs an explicit association.
- Each apply checks the destination still matches the reviewed state. "The first release applies map and region updates with transport stopped."
- With only elapsed time and a tempo divergence, following suspends at the first uncertain point until alignment is confirmed again.
- "Sashimi follows the score silently by default"; reference audio during linked transport (including recording) is explicit opt-in.
- "The first release is scoped to the Linux-first workflow." Spec 007 tempo-map file export stays an independent path.

## Review Focus

1. A performed instant exactly on a repeat boundary or ending must resolve to the new pass and the right written bar, not the previous pass (owned by Task 2).
2. A peer position update arriving while the local cursor also moves must not be echoed back as a seek (owned by Task 7).
3. A section containing an alternate ending has fewer performed bars than written bars times passes; the region length must follow performed bars (owned by Task 5).
4. A score edited while disconnected must not apply stale project data when the pair is reopened; the pair is compared first (owned by Task 6).
5. Position beyond the performed end, or before the alignment point (pre-roll), must read as unmapped, not clamp to bar 1 or the last bar (owned by Task 7).

## Status

| Spec requirement area | State | Evidence |
| --- | --- | --- |
| Linear unrolled performance with absolute seconds | done | `app/src/audio.ts:performance_`, `Occurrence`, commit 8d14eae |
| Local playback cursor, loop, silent-capable clock | partial | `Player.onPosition`, `Player.loop` in `app/src/audio.ts`; no external drive, no pass number |
| Section identity and linked occurrences | partial | `app/src/sections.ts:sections`, `Bar.link`; keys are not stable ids (Spec 001) |
| Pickups, tempo ramps, independent groups, experiments | not started | `Bar` in `app/src/model.ts` has only `ts`, `tempo`, `repeatStart`, `repeatEnd`, `ending`; one shared `bars` list |
| MIDI sync transport, position, clock source | not started | no MIDI I/O in `crates/` or `app/src-tauri/src/lib.rs` (only audio and open commands) |
| Link session, states, capabilities | not started | no `link` code anywhere |
| Alignment, regions, project-data review, write guard | not started | none |
| Dedicated project adapter | not started | blocked on private research for the DAW target |

### Task 1: Linear performance with absolute times
**Evidence:** `app/src/audio.ts:performance_` and `Occurrence {bar,start,dur,spq}`, commit 8d14eae
**Files:** Modify `app/src/audio.ts` (no change needed here); Test `app/src/model.test.ts` (existing)
**Interfaces:** Produces `performance_(song: Song): Occurrence[]` (repeat start/end, endings, bar-start tempo changes, cap 5000 occurrences).
- [x] **Step 1: Write the failing test** (repeat and ending expansion exists in the prototype)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `performance_(song: Song): Occurrence[]` in `app/src/audio.ts`**
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit**

### Task 2: Pass numbers and position mapping (performance seconds <-> written bar, pass, tick)
**Files:** Create `app/src/link/timeline.ts`, `app/src/link/timeline.test.ts`; Modify `app/src/audio.ts` (add `pass: number` to `Occurrence`, set in `performance_`)
**Interfaces:** Consumes `performance_`, `barTicks`, `Q`. Produces:
```ts
export interface PerfPos { bar: number; pass: number; tick: number; beat: number } // beat is 0-based inside the bar
export function secondsToPos(plan: Occurrence[], seconds: number): PerfPos | null   // null outside [0, end)
export function posToSeconds(plan: Occurrence[], bar: number, pass: number, tick: number): number | null // null if that pass of that bar is not performed
export const passesOf = (plan: Occurrence[], bar: number): number[]
```
- [ ] **Step 1: Write the failing test**
```ts
// setRepeat(bars,0,3,4) on a 4-bar 4/4 song at 120 bpm: one bar = 2 s, whole plan = 32 s
test("tenth performed bar is written bar 2 on pass 3 (Scenario 2)", () => {
  const p = secondsToPos(plan, 9 * 2)!;
  expect([p.bar, p.pass, p.tick]).toEqual([1, 3, 0]);
});
test("seek to written bar 2 pass 3 returns the DAW time of the tenth bar", () => {
  expect(posToSeconds(plan, 1, 3, 0)).toBe(18);
});
test("exact repeat boundary belongs to the new pass", () => {          // Review Focus 1
  expect(secondsToPos(plan, 8)).toMatchObject({ bar: 0, pass: 2, tick: 0 });
});
test("six quarters from start is bar 1 beat 2 (0-based)", () => {
  expect(secondsToPos(plan, 3)).toMatchObject({ bar: 1, pass: 1, beat: 2 });
});
test("alternate ending: bar with ending [2] is absent on pass 1", () => {
  expect(posToSeconds(endingPlan, 3, 1, 0)).toBeNull();
});
test("end of plan and negative time are null", () => {
  expect(secondsToPos(plan, 32)).toBeNull(); expect(secondsToPos(plan, -0.1)).toBeNull();
});
```
- [ ] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- link/timeline` fails with "Cannot find module './timeline'".
- [ ] **Step 3: Implement** the three functions in `app/src/link/timeline.ts`; add `pass` to `Occurrence` (the loop in `performance_` already tracks it as the local `pass`).
- [ ] **Step 4: Run test to verify it passes**; also `pnpm --dir app exec tsc --noEmit`.
- [ ] **Step 5: Commit**: `git add app/src/audio.ts app/src/link/timeline.ts app/src/link/timeline.test.ts && git commit -m "feat(link): map performance time to bar, pass and tick"`

### Task 3: Multi-group position and shared-anchor compatibility
**Files:** Create `app/src/link/groups.ts`, `app/src/link/groups.test.ts`
**Interfaces:** Produces (groups are abstract because the prototype has a single shared `bars` list; the Spec 001 independent-structure model plugs in by implementing `GroupGrid`):
```ts
export interface GroupGrid { id: string; meters: [number, number][] } // performed measures in order
export function groupPosAt(g: GroupGrid, quarters: number): { measure: number; beat: number } // 0-based
export interface Anchor { measures: Record<string, number> } // measure index of the anchor start per group
export function firstIncompatibleAnchor(groups: GroupGrid[], anchors: Anchor[]): { anchor: number; group: string; deltaQuarters: number } | null
```
- [ ] **Step 1: Write the failing test**
```ts
const chords = { id: "chords", meters: Array(3).fill([4, 4]) }, drums = { id: "drums", meters: Array(4).fill([3, 4]) };
test("six quarters: 4/4 is measure 1 beat 2, 3/4 is measure 2 beat 0 (spec example)", () => {
  expect(groupPosAt(chords, 6)).toEqual({ measure: 1, beat: 2 });
  expect(groupPosAt(drums, 6)).toEqual({ measure: 2, beat: 0 });
});
test("3 bars of 4/4 and 4 bars of 3/4 agree at the anchor", () => {
  expect(firstIncompatibleAnchor([chords, drums], [{ measures: { chords: 3, drums: 4 } }])).toBeNull();
});
test("DAW meter change breaks the shared anchor (Scenario 3)", () => {
  const edited = { ...chords, meters: [[4, 4], [5, 4], [4, 4]] as [number, number][] };
  expect(firstIncompatibleAnchor([edited, drums], [{ measures: { chords: 3, drums: 4 } }]))
    .toEqual({ anchor: 0, group: "drums", deltaQuarters: -1 });
});
```
- [ ] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- link/groups`, module not found.
- [ ] **Step 3: Implement** `groupPosAt` and `firstIncompatibleAnchor` in `app/src/link/groups.ts`; the delta is computed against the first group listed (the reference).
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**: `git add app/src/link/groups.* && git commit -m "feat(link): group position mapping and anchor compatibility"`

### Task 4: Alignment point, pre-roll and pickup
**Files:** Create `app/src/link/alignment.ts`, `app/src/link/alignment.test.ts`
**Interfaces:** Produces:
```ts
export interface Alignment { dawBar: number; offsetQuarters: number; pickupQuarters: number } // dawBar is 1-based
export interface AlignmentProposal extends Alignment { requestedBar: number; moved: boolean }
export function proposeAlignment(dawBarQuarters: (bar: number) => number, requestedBar: number, pickupQuarters: number): AlignmentProposal
export const scoreToDawQuarters = (a: Alignment, scoreQuarters: number) => number
```
- [ ] **Step 1: Write the failing test**
```ts
const four = () => 4;
test("empty project, no pickup: first complete bar at bar 1 (Scenario 1)", () =>
  expect(proposeAlignment(four, 1, 0)).toMatchObject({ dawBar: 1, offsetQuarters: 0, moved: false }));
test("pre-roll: bar 5 starts at 16 quarters, pickup sits before it", () => {
  const a = proposeAlignment(four, 5, 1);
  expect(a).toMatchObject({ dawBar: 5, offsetQuarters: 16, moved: false });
  expect(scoreToDawQuarters(a, -1)).toBe(15);
});
test("pickup cannot precede bar 1: later valid bar offered, requested bar kept for display", () =>
  expect(proposeAlignment(four, 1, 1)).toMatchObject({ requestedBar: 1, dawBar: 2, moved: true }));
test("pickup longer than a bar skips as many bars as needed", () =>
  expect(proposeAlignment(four, 1, 5)).toMatchObject({ dawBar: 3, moved: true }));
```
- [ ] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- link/alignment`.
- [ ] **Step 3: Implement** `proposeAlignment` and `scoreToDawQuarters` in `app/src/link/alignment.ts`. The prototype has no pickup marker on `Bar`; pickup length arrives as a parameter until Spec 001 pickups exist.
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**: `git add app/src/link/alignment.* && git commit -m "feat(link): alignment point with pre-roll and pickup"`

### Task 5: Section regions
**Files:** Create `app/src/link/regions.ts`, `app/src/link/regions.test.ts`
**Interfaces:** Consumes `blocks`/`sections` (`app/src/sections.ts`), `performance_`, `barTicks`. Produces:
```ts
export interface Region { key: string; name: string; link?: string; startQ: number; lenQ: number; passes: { bar: number; pass: number; startQ: number }[] }
export function deriveRegions(song: Song): Region[]   // one per section occurrence, in performance order
export function affectedByRename(regions: Region[], key: string): Region[] // all regions sharing the occurrence's link
```
`key` is `${link ?? "@" + from}#${nth}` (stable only until Spec 001 occurrence ids exist; replaced then).
- [ ] **Step 1: Write the failing test**
```ts
test("4 bars repeated 4 times is one 16-bar region with 16 addressable passes (Scenario 2)", () => {
  const [r] = deriveRegions(songWith(4, { repeat: [0, 3, 4], section: "Verse" }));
  expect(r.lenQ).toBe(64); expect(r.passes).toHaveLength(16);
});
test("two linked occurrences give two regions that share a link", () => {
  const rs = deriveRegions(demoLinkedSong());
  expect(rs.map(r => r.name)).toEqual(["Chorus", "Chorus"]); expect(affectedByRename(rs, rs[0].key)).toHaveLength(2);
});
test("alternate ending: length follows performed bars, not written x passes", () => {   // Review Focus 3
  expect(deriveRegions(endingSong())[0].lenQ).toBe(7 * 4);
});
test("unnamed leading bars produce no region", () => expect(deriveRegions(noSectionSong())).toEqual([]));
```
- [ ] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- link/regions`.
- [ ] **Step 3: Implement** `deriveRegions` and `affectedByRename` in `app/src/link/regions.ts` (sum performed occurrences whose bar is in the block).
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**: `git add app/src/link/regions.* && git commit -m "feat(link): derive one region per section occurrence"`

### Task 6: Link session, states, capabilities, clock source, reopen comparison
**Files:** Create `app/src/link/session.ts`, `app/src/link/session.test.ts`
**Interfaces:** Consumes `Alignment`, `ProjectMap` (Task 10). Produces:
```ts
export type LinkState = "disconnected" | "connected" | "synchronized" | "diverged";
export type Dir = "none" | "read" | "write" | "both";
export interface Capabilities { transport: Dir; position: Dir; tempo: Dir; meter: Dir; sections: Dir }
export interface LinkSession { score: string; dawProject?: string; alignment?: Alignment; referenceGroup?: string; caps: Capabilities; lastConfirmed: ProjectMap | null; state: LinkState }
export type LinkEvent = { t: "connect"; caps: Capabilities; dawProject?: string } | { t: "confirmAlignment"; alignment: Alignment; referenceGroup: string; map: ProjectMap } | { t: "diverge" } | { t: "resync"; map: ProjectMap } | { t: "disconnect" }
export function reduce(s: LinkSession, e: LinkEvent): LinkSession
export function chooseClock(local: { sendsClock: boolean }, peer: { sendsClock: boolean; projectAware: boolean }): "daw" | "sashimi"
export function compareOnReopen(saved: ProjectMap, scoreNow: ProjectMap, dawNow: ProjectMap): "synchronized" | "diverged"
export const writable = (c: Capabilities, k: "tempo" | "meter" | "sections") => boolean
```
- [ ] **Step 1: Write the failing test**
```ts
test("state path: disconnected -> connected -> synchronized -> diverged -> disconnected", () => { /* reduce events, assert .state each step */ });
test("connect does not synchronize: no alignment, no write capability used", () =>
  expect(reduce(blank, { t: "connect", caps: basicOnly }).state).toBe("connected"));
test("basic endpoint: tempo/meter/sections are not writable but transport is (Scenario 6)", () => {
  expect(writable(basicCaps, "tempo")).toBe(false); expect(basicCaps.transport).toBe("both");
});
test("disconnect keeps lastConfirmed and clears nothing in the score", () => { expect(reduce(sync, { t: "disconnect" }).lastConfirmed).toEqual(sync.lastConfirmed); });
test("project-aware link: DAW is the clock", () => expect(chooseClock({ sendsClock: true }, { sendsClock: false, projectAware: true })).toBe("daw"));
test("basic link: peer that sends clock is the source, otherwise Sashimi", () => {
  expect(chooseClock({ sendsClock: true }, { sendsClock: true, projectAware: false })).toBe("daw");
  expect(chooseClock({ sendsClock: true }, { sendsClock: false, projectAware: false })).toBe("sashimi");
});
test("score edited while disconnected: pair reopens as diverged, nothing applied", () => expect(compareOnReopen(saved, editedScore, saved)).toBe("diverged"));  // Review Focus 4
```
- [ ] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- link/session`.
- [ ] **Step 3: Implement** the types, `reduce`, `chooseClock`, `compareOnReopen`, `writable` in `app/src/link/session.ts`.
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**: `git add app/src/link/session.* && git commit -m "feat(link): link session states, capabilities and clock source"`

### Task 7: Position controller (mapping through alignment, echo guard, unmapped, suspension)
**Files:** Create `app/src/link/follow.ts`, `app/src/link/follow.test.ts`
**Interfaces:** Consumes `secondsToPos`, `posToSeconds`, `scoreToDawQuarters`, `Alignment`. Produces:
```ts
export type Followed = { kind: "at"; pos: PerfPos } | { kind: "unmapped"; reason: "pre-roll" | "past-end" | "suspended" }
export class PositionLink {
  constructor(plan: Occurrence[], alignment: Alignment, epsilon?: number) // epsilon seconds, default 0.02
  fromDaw(dawSeconds: number, tempoDiverged?: { firstUncertainSecs: number }): Followed
  toDaw(bar: number, pass: number, tick: number): number | null   // marks the value as locally originated
  shouldSend(localSeconds: number, nowMs: number): boolean       // false if equal to a peer value within epsilon in the last 250 ms
  notePeer(seconds: number, nowMs: number): void
}
```
- [ ] **Step 1: Write the failing test**
```ts
test("pre-roll position is unmapped, not bar 1", () =>  // Review Focus 5
  expect(link.fromDaw(4)).toEqual({ kind: "unmapped", reason: "pre-roll" }));   // alignment at DAW bar 5 = 8 s
test("past the performed end is unmapped", () => expect(link.fromDaw(1000)).toEqual({ kind: "unmapped", reason: "past-end" }));
test("DAW cursor maps to written bar and pass through the alignment", () =>
  expect(link.fromDaw(8 + 18)).toMatchObject({ kind: "at", pos: { bar: 1, pass: 3 } }));
test("peer update is not echoed back as a seek (Review Focus 2)", () => {
  link.notePeer(26, 1000); expect(link.shouldSend(26.005, 1100)).toBe(false); expect(link.shouldSend(26.5, 1100)).toBe(true);
  expect(link.shouldSend(26.005, 1400)).toBe(true);
});
test("tempo divergence with elapsed-time only suspends at the first uncertain point (Scenario 8)", () => {
  expect(link.fromDaw(8 + 5, { firstUncertainSecs: 8 + 4 })).toEqual({ kind: "unmapped", reason: "suspended" });
  expect(link.fromDaw(8 + 3, { firstUncertainSecs: 8 + 4 }).kind).toBe("at");
});
test("toDaw returns null for a pass that is not performed", () => expect(link.toDaw(3, 1, 0)).toBeNull());
```
- [ ] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- link/follow`.
- [ ] **Step 3: Implement** `PositionLink` in `app/src/link/follow.ts`.
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**: `git add app/src/link/follow.* && git commit -m "feat(link): position controller with echo guard and unmapped states"`

### Task 8: MIDI sync codec (basic link protocol)
**Files:** Create `crates/link/Cargo.toml` (`sashimi-link`, edition 2024, AGPL-3.0-only, deps `serde`, `midir` optional behind feature `endpoint`), `crates/link/src/lib.rs`, `crates/link/src/midi.rs`
**Interfaces:** Produces:
```rust
#[derive(Debug, PartialEq, Clone, Copy)]
pub enum Sync { Clock, Start, Continue, Stop, SongPosition(u16) } // SongPosition counts MIDI beats (sixteenth notes)
pub fn parse(bytes: &[u8]) -> Option<Sync>;
pub fn encode(s: Sync) -> Vec<u8>;
pub fn sixteenths_to_quarters(n: u16) -> f64;           // 4 sixteenths = 1 quarter
pub fn quarters_to_sixteenths(q: f64) -> Option<u16>;  // None above 16383
```
- [ ] **Step 1: Write the failing test**
```rust
#[test] fn parses_realtime_bytes() { assert_eq!(parse(&[0xF8]), Some(Sync::Clock)); assert_eq!(parse(&[0xFA]), Some(Sync::Start));
  assert_eq!(parse(&[0xFB]), Some(Sync::Continue)); assert_eq!(parse(&[0xFC]), Some(Sync::Stop)); }
#[test] fn song_position_is_14_bit_lsb_first() { assert_eq!(parse(&[0xF2, 0x10, 0x00]), Some(Sync::SongPosition(16)));
  assert_eq!(encode(Sync::SongPosition(16383)), vec![0xF2, 0x7F, 0x7F]); }
#[test] fn sixteenths_are_quarter_fractions() { assert_eq!(sixteenths_to_quarters(16), 4.0); assert_eq!(quarters_to_sixteenths(4.0), Some(16)); assert_eq!(quarters_to_sixteenths(5000.0), None); }
#[test] fn rejects_truncated_and_unrelated_messages() { assert_eq!(parse(&[0xF2, 0x10]), None); assert_eq!(parse(&[0x90, 60, 100]), None); }
```
- [ ] **Step 2: Run test to verify it fails**: `cd crates/link && cargo test` fails to compile (`parse` not found).
- [ ] **Step 3: Implement** `parse`, `encode`, `sixteenths_to_quarters`, `quarters_to_sixteenths` in `crates/link/src/midi.rs`. Position resolution is one sixteenth, so tick-accurate seeks require the project-aware path; document that in the module comment (Validation: "Verify available MIDI transport and position directions for the basic link").
- [ ] **Step 4: Run test to verify it passes**: `cd crates/link && cargo test`.
- [ ] **Step 5: Commit**: `git add crates/link && git commit -m "feat(link): midi sync message codec"`

### Task 9: MIDI endpoint and Tauri bridge
**Files:** Create `crates/link/src/endpoint.rs`; Modify `crates/link/src/lib.rs`, `app/src-tauri/Cargo.toml` (path dep on `sashimi-link` with `endpoint`), `app/src-tauri/src/lib.rs`; Create `app/src/link/bridge.ts`, `app/src/link/bridge.test.ts`
**Interfaces:** Produces Rust `Endpoint::ports() -> Vec<PortInfo>`, `Endpoint::connect(input: &str, output: &str, on: impl Fn(Sync) + Send + 'static) -> Result<Endpoint, String>`, `Endpoint::send(&self, Sync) -> Result<(), String>`, `Endpoint::disconnect(self)`; Tauri commands `link_ports`, `link_connect { input, output }`, `link_send { message }`, `link_disconnect`, event `link://sync`. TS: `export const linkBridge: { ports(): Promise<PortInfo[]>; connect(i: string, o: string): Promise<void>; send(m: SyncMsg): Promise<void>; disconnect(): Promise<void>; onSync(cb: (m: SyncMsg) => void): () => void }`, no-op outside Tauri like `engine` in `app/src/audio.ts`.
- [ ] **Step 1: Write the failing test**
```ts
test("outside Tauri the bridge lists no ports and connect rejects with a readable reason", async () => {
  expect(await linkBridge.ports()).toEqual([]);
  await expect(linkBridge.connect("a", "b")).rejects.toThrow(/only available in the app/i);
});
test("disconnect is idempotent and leaves local playback untouched", async () => { await linkBridge.disconnect(); await linkBridge.disconnect(); });
```
Rust: `#[test] fn connect_to_unknown_port_names_the_port()` asserts `Endpoint::connect("nope","nope",|_|{}).err().unwrap().contains("nope")`.
- [ ] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- link/bridge` (module missing); `cd crates/link && cargo test --features endpoint` (`Endpoint` missing).
- [ ] **Step 3: Implement** the `Endpoint` over `midir` (ALSA sequencer, which also gives a virtual port to connect with `aconnect`), the four Tauri commands registered in `app/src-tauri/src/lib.rs` next to the `audio_*` ones, and `linkBridge` in `app/src/link/bridge.ts`.
- [ ] **Step 4: Run test to verify it passes**; then the manual validation from the spec: create two virtual ports, `aconnect` them, send `Start`, `SongPosition(16)`, `Stop` both directions and record round-trip time in the PR description (Validation: "Test paused seeks, disconnects, and transport updates reflected by the peer").
- [ ] **Step 5: Commit**: `git add crates/link app/src-tauri app/src/link/bridge.* && git commit -m "feat(link): midi endpoint and tauri bridge"`

### Task 10: Project map and three-way comparison
**Files:** Create `app/src/link/projectmap.ts`, `app/src/link/projectmap.test.ts`
**Interfaces:** Consumes `Song`, `performance_`. Produces:
```ts
export interface ProjectMap { tempos: { atQ: number; bpm: number; ramp?: boolean }[]; meters: { atQ: number; ts: [number, number] }[]; sections: { key: string; name: string }[] }
export function mapOf(song: Song): ProjectMap   // unrolled performance; tempo from Bar.tempo, no ramps in the prototype
export type Fact = "tempo" | "meter" | "label";
export interface Change { fact: Fact; at: string; base?: unknown; mine?: unknown; theirs?: unknown; status: "proposal-from-daw" | "proposal-from-score" | "conflict" | "agreed"; target: "original" }
export function threeWay(base: ProjectMap, mine: ProjectMap, theirs: ProjectMap): Change[]
export function compatibility(m: ProjectMap, dest: { ramps: boolean; maxTempo: number; minTempo: number }): { fact: Fact; at: string; why: string }[]
```
- [ ] **Step 1: Write the failing test**
```ts
test("tempo changed only in the DAW is a proposal from the DAW", () =>
  expect(threeWay(base, base, daw(130))).toEqual([expect.objectContaining({ fact: "tempo", status: "proposal-from-daw", theirs: 130 })]));
test("same fact changed on both sides differently: original and both candidates (Scenario 5)", () =>
  expect(threeWay(base, withTempo(100), withTempo(130))[0]).toMatchObject({ status: "conflict", base: 120, mine: 100, theirs: 130 }));
test("both sides moved to the same value: agreed, nothing to resolve", () =>
  expect(threeWay(base, withTempo(100), withTempo(100))[0].status).toBe("agreed"));
test("every change targets the Original", () => expect(threeWay(base, base, daw(130)).every(c => c.target === "original")).toBe(true));
test("a ramp the destination cannot represent is a compatibility difference", () =>
  expect(compatibility(rampMap, { ramps: false, minTempo: 20, maxTempo: 300 })).toEqual([expect.objectContaining({ fact: "tempo", why: "ramp" })]));
test("a tempo outside the destination range is reported", () =>
  expect(compatibility(mapAt(400), { ramps: true, minTempo: 20, maxTempo: 300 })[0].why).toBe("range"));
```
- [ ] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- link/projectmap`.
- [ ] **Step 3: Implement** `mapOf`, `threeWay`, `compatibility` in `app/src/link/projectmap.ts`. Sections compare by `key`, never by position.
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**: `git add app/src/link/projectmap.* && git commit -m "feat(link): project map and three-way comparison"`

### Task 11: Section label and region exchange
**Files:** Create `app/src/link/labels.ts`, `app/src/link/labels.test.ts`
**Interfaces:** Consumes `Region`, `affectedByRename`. Produces:
```ts
export interface ExternalRegion { id: string; name: string; startQ: number; lenQ: number; kind: "section" | "marker" | "note" | "comment"; sashimiKey?: string }
export type RegionDiff =
  | { t: "rename"; key: string; from: string; to: string; affected: string[] }
  | { t: "diverged"; key: string; derived: { startQ: number; lenQ: number }; found: { startQ: number; lenQ: number }; restore: { startQ: number; lenQ: number } }
  | { t: "ambiguous"; ext: string; candidates: string[] }
  | { t: "unlinked"; ext: string }    // external section region with no Sashimi occurrence
export function diffRegions(derived: Region[], external: ExternalRegion[]): RegionDiff[]
```
- [ ] **Step 1: Write the failing test**
```ts
test("renamed linked region proposes a section rename listing every affected region (Scenario 4)", () => {
  const [d] = diffRegions(twoLinkedChoruses, [ext("Refrain", 0, 64, "c#1"), ext("Chorus", 128, 64, "c#2")]);
  expect(d).toMatchObject({ t: "rename", from: "Chorus", to: "Refrain", affected: ["c#1", "c#2"] });
});
test("dragging a boundary is a divergence and offers the derived bounds", () =>
  expect(diffRegions(one, [ext("Verse", 4, 64, "v#1")])[0]).toMatchObject({ t: "diverged", restore: { startQ: 0, lenQ: 64 } }));
test("notes, comments and free markers are never exchanged", () =>
  expect(diffRegions(one, [ext("Verse", 0, 64, "v#1"), { ...ext("fix this", 8, 0), kind: "note" }, { ...ext("take 2", 16, 0), kind: "marker" }])).toEqual([]));
test("two external regions that could match one occurrence need confirmation", () =>
  expect(diffRegions(one, [ext("Verse", 0, 64), ext("Verse", 0, 64)])[0].t).toBe("ambiguous"));
```
- [ ] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- link/labels`.
- [ ] **Step 3: Implement** `diffRegions` in `app/src/link/labels.ts`: match by `sashimiKey` first, then exact name and start; filter `kind !== "section"` before matching.
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**: `git add app/src/link/labels.* && git commit -m "feat(link): section label and region exchange diff"`

### Task 12: Write review and apply guard
**Files:** Create `app/src/link/apply.ts`, `app/src/link/apply.test.ts`
**Interfaces:** Consumes `Change`, `RegionDiff`. Produces:
```ts
export interface Consequence { object: "clip" | "automation" | "marker"; id: string; before: { startQ: number; lenQ: number }; after: { startQ: number; lenQ: number } | "preserved"; beyondLinked: boolean }
export interface WriteReview { changes: Change[]; regionDiffs: RegionDiff[]; consequences: Consequence[] | "unknown"; revisionSeen: string; replaces: { ext: string; associated: boolean }[] }
export type Verdict = { ok: true } | { ok: false; reason: "consequences-unknown" | "stale" | "transport-running" | "unassociated-replace" | "unresolved-conflict" }
export function canApply(r: WriteReview, dest: { revision: string; transport: "stopped" | "playing" | "recording" }): Verdict
export function pendingAfter(all: Change[], confirmed: string[]): Change[]   // changes outside the confirmed review stay pending
```
- [ ] **Step 1: Write the failing test**
```ts
test("consequences the adapter cannot determine block the write (Scenario 8)", () => expect(canApply({ ...ok, consequences: "unknown" }, stopped)).toEqual({ ok: false, reason: "consequences-unknown" }));
test("consequences that preserve positions allow the write", () => expect(canApply({ ...ok, consequences: [preserved] }, stopped)).toEqual({ ok: true }));
test("destination changed since review is stale", () => expect(canApply(ok, { revision: "r2", transport: "stopped" })).toEqual({ ok: false, reason: "stale" }));
test("transport running or recording blocks map and region updates", () => { expect(canApply(ok, { revision: "r1", transport: "recording" })).toEqual({ ok: false, reason: "transport-running" }); });
test("replacing an unlinked DAW region requires association", () => expect(canApply({ ...ok, replaces: [{ ext: "x", associated: false }] }, stopped)).toEqual({ ok: false, reason: "unassociated-replace" }));
test("an unresolved conflict cannot be applied", () => expect(canApply({ ...ok, changes: [conflict] }, stopped)).toEqual({ ok: false, reason: "unresolved-conflict" }));
test("unconfirmed changes remain pending", () => expect(pendingAfter([a, b], ["a"])).toEqual([b]));
```
- [ ] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- link/apply`.
- [ ] **Step 3: Implement** `canApply` and `pendingAfter` in `app/src/link/apply.ts`.
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**: `git add app/src/link/apply.* && git commit -m "feat(link): write review and apply guard"`

### Task 13: Experiment-aware Performance view
**Files:** Create `app/src/link/experiment.ts`, `app/src/link/experiment.test.ts`
**Interfaces:** Depends on the Spec 004 experiment model (not in the prototype); this task consumes an abstract mapping so it is testable now. Produces:
```ts
export type AltMap = Map<string, PerfPos | "ambiguous">  // key `${bar}:${pass}`
export function followInExperiment(orig: PerfPos, active: boolean, alt: AltMap): { performance: PerfPos; written: PerfPos | "unmapped" }
export const importTarget = (_experimentActive: boolean) => "original" as const
```
- [ ] **Step 1: Write the failing test**
```ts
test("Performance view stays on the Original while an experiment is active (Scenario 7)", () =>
  expect(followInExperiment(p, true, alt).performance).toEqual(p));
test("ambiguous alternative position is unmapped, unambiguous is mapped", () => {
  expect(followInExperiment(ambiguousPos, true, alt).written).toBe("unmapped");
  expect(followInExperiment(clearPos, true, alt).written).toEqual(altPos);
});
test("incoming project changes target the Original", () => expect(importTarget(true)).toBe("original"));
test("no experiment: written equals performance", () => expect(followInExperiment(p, false, new Map()).written).toEqual(p));
```
- [ ] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- link/experiment`.
- [ ] **Step 3: Implement** `followInExperiment` and `importTarget` in `app/src/link/experiment.ts`.
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**: `git add app/src/link/experiment.* && git commit -m "feat(link): experiment-aware followed position"`

### Task 14: Player external follow and silent monitoring
**Files:** Modify `app/src/audio.ts` (class `Player`); Create `app/src/link/player-follow.test.ts`
**Interfaces:** Consumes `PositionLink`, `Followed`. Produces on `Player`: `monitor = false` (reference audio opt-in), `followExternal(f: Followed, running: boolean): void`, `externalStop(): void`. `followExternal` calls `onPosition(bar, tick, seconds)` and never calls `engine.play` unless `monitor` is true; the insertion cursor `st.cur` is not touched (only `st.play`).
- [ ] **Step 1: Write the failing test**
```ts
test("silent follow moves the play cursor without scheduling audio (Scenario 9)", () => {
  const p = new Player(() => song), spy = vi.spyOn(p, "play"), pos: number[] = [];
  p.onPosition = (bar) => pos.push(bar);
  p.followExternal({ kind: "at", pos: { bar: 2, pass: 1, tick: 0, beat: 0 } }, true);
  expect(pos).toEqual([2]); expect(spy).not.toHaveBeenCalled(); expect(p.playing).toBe(false);
});
test("monitor on starts local reference audio from the followed position", () => { p.monitor = true; p.followExternal(at(2), true); expect(spy).toHaveBeenCalledWith(2, 0); });
test("unmapped position keeps the cursor where it was", () => { p.followExternal({ kind: "unmapped", reason: "suspended" }, true); expect(pos).toEqual([]); });
test("externalStop halts monitoring audio and calls onStop", () => { /* monitor on, then externalStop: playing false, onStop called once */ });
```
- [ ] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- link/player-follow` (`followExternal` is not a function).
- [ ] **Step 3: Implement** `Player.monitor`, `followExternal`, `externalStop` in `app/src/audio.ts`; reuse `halt()`; native monitoring starts via `play(bar, tick)`.
- [ ] **Step 4: Run test to verify it passes**; run the existing `pnpm --dir app test` to confirm local playback is unchanged.
- [ ] **Step 5: Commit**: `git add app/src/audio.ts app/src/link/player-follow.test.ts && git commit -m "feat(link): silent external follow with optional reference audio"`

### Task 15: Project adapter boundary and fake DAW
**Files:** Create `crates/link/src/adapter.rs`, `crates/link/src/fake.rs`; Modify `crates/link/src/lib.rs`
**Interfaces:** Produces:
```rust
pub trait ProjectAdapter {
    fn capabilities(&self) -> Capabilities;                                   // per-direction, as in the TS type
    fn projects(&self) -> Result<Vec<ProjectInfo>, String>;                   // musician selects or confirms one before any write
    fn read(&self) -> Result<DawState, String>;                               // tempos, meters, regions (kind-tagged), clips, revision
    fn preview(&self, w: &MapWrite) -> Result<WritePreview, String>;         // consequences or Err("cannot determine")
    fn apply(&mut self, w: &MapWrite, expected_revision: u64) -> Result<u64, ApplyError>;
}
pub enum ApplyError { Stale { current: u64 }, TransportRunning, Unsupported(String) }
pub struct FakeDaw; // in-memory implementation used by conformance tests; the real adapter reuses `conformance::run(&mut impl ProjectAdapter)`
```
- [ ] **Step 1: Write the failing test**
```rust
#[test] fn apply_with_stale_revision_is_rejected_and_changes_nothing() { let mut d = FakeDaw::empty(); let r0 = d.read().unwrap().revision;
  d.apply(&tempo_write(130.0), r0).unwrap(); assert!(matches!(d.apply(&tempo_write(90.0), r0), Err(ApplyError::Stale { .. }))); assert_eq!(d.read().unwrap().tempos[0].bpm, 130.0); }
#[test] fn apply_refuses_while_transport_runs() { let mut d = FakeDaw::empty(); d.set_transport(Transport::Playing); assert!(matches!(d.apply(&tempo_write(100.0), 0), Err(ApplyError::TransportRunning))); }
#[test] fn read_returns_only_section_regions_for_exchange() { let d = FakeDaw::with_note_and_marker_and_section(); assert_eq!(d.read().unwrap().exchangeable_regions().len(), 1); }
#[test] fn preview_lists_clip_shift_for_a_meter_change_beyond_the_interval() { let d = FakeDaw::with_clip_after_interval(); assert!(d.preview(&meter_write(5, 4)).unwrap().consequences.iter().any(|c| c.beyond_linked)); }
#[test] fn adapter_that_cannot_determine_consequences_returns_err_from_preview() { assert!(FakeDaw::opaque().preview(&meter_write(5, 4)).is_err()); }
```
- [ ] **Step 2: Run test to verify it fails**: `cd crates/link && cargo test adapter` (types missing).
- [ ] **Step 3: Implement** the trait, `DawState`, `MapWrite`, `WritePreview`, `FakeDaw`, and `conformance::run` in `crates/link/src/`. The real DAW adapter is a follow-up task after private research confirms one target can read and write tempo, meter and section labels and report position both ways (spec Validation); it must pass `conformance::run`. Measure seek and follow accuracy there, comparing grids for pickups, ramps, repeats with endings and polymetric groups.
- [ ] **Step 4: Run test to verify it passes**: `cd crates/link && cargo test`.
- [ ] **Step 5: Commit**: `git add crates/link && git commit -m "feat(link): project adapter boundary with fake daw"`

### Task 16: Link UI, connect flow, review dialog, persistence
**Files:** Create `app/src/link/ui.ts`, `app/src/link/store.ts`, `app/src/link/store.test.ts`; Modify `app/src/commands.ts` (commands `linkConnect`, `linkDisconnect`, `linkReview`, `linkMonitor`), `app/src/main.ts` (state chip in `$("transport")` template), `app/src/style.css`, `app/src-tauri/src/lib.rs` (`link_session_load`/`link_session_save` mirroring `library_load`/`library_save`)
**Interfaces:** Consumes Tasks 2 to 15. Produces `saveSession(scoreKey: string, s: LinkSession)`, `loadSession(scoreKey: string): LinkSession | null` (stored in app data, outside `.score` and revision history as Spec 007 requires for personal setup), `openLinkDialog(): void`, `openReviewDialog(r: WriteReview): void`.
- [ ] **Step 1: Write the failing test**
```ts
test("session round-trips with alignment, reference group, caps and last confirmed state", () => { saveSession("k", s); expect(loadSession("k")).toEqual(s); });
test("a loaded session starts as connected, never synchronized, until compared", () => expect(loadSession("k")!.state).toBe("connected"));
test("unknown score key yields null", () => expect(loadSession("none")).toBeNull());
```
Playwright script (vite dev server, no Tauri): open the app, run command `linkConnect`; assert the dialog shows the capability table (transport, position, tempo, meter, section labels), the alignment preview ("bar 1" for an empty project, a bar chooser) and a disabled Confirm until a project is confirmed; press `linkDisconnect` and assert the chip reads `disconnected` and the score remains editable (type a note, undo).
- [ ] **Step 2: Run test to verify it fails**: `pnpm --dir app test -- link/store`.
- [ ] **Step 3: Implement** `saveSession`, `loadSession`, `openLinkDialog`, `openReviewDialog` and the transport chip. The review dialog lists destination, positions or sections, resulting values, consequences and the three-way candidates; Apply is disabled by `canApply`. Alignment and reference group are chosen in the connect dialog; realignment reuses it with a grid preview.
- [ ] **Step 4: Run test to verify it passes**; `pnpm --dir app exec tsc --noEmit && pnpm --dir app exec vite build`; run the Playwright script.
- [ ] **Step 5: Commit**: `git add app/src app/src-tauri/src/lib.rs && git commit -m "feat(link): connect flow, status chip and review dialog"`
