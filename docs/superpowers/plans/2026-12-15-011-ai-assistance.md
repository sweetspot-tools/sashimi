# AI Assistance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Let a musician request Arrange, Correct or Complete proposals from a configured model, audition and revise them as named local previews, and apply only approved, validated, undoable semantic changes.
**Architecture:** Pure TypeScript modules in `app/src/ai/` build the scoped request, validate untrusted provider output, realize fingerings locally, build previews and apply them through the existing `edit()` path. A new Rust crate `crates/assist` owns provider connectors and OS credential storage and is exposed to the UI as Tauri commands. Nothing in the assistant is required to open, edit or play a score; every module is reached from one registration point.
**Tech Stack:** TypeScript (Vitest), Tauri 2 commands, Rust (`reqwest` blocking/rustls, `keyring`, `serde`, `lofty` for tags), localStorage/app-data JSON as in `app/src/library.ts`.
**Spec:** docs/specs/011-ai-assistance.md

## Global Constraints

- The assistant works on request only: "The assistant initiates no requests on its own."
- The assistant "has no authority to apply a change or write a project file"; applying is "an explicit, undoable semantic operation against the current score".
- Standard modes: **Arrange**, **Correct**, **Complete**; plus **Whole-song review** as a distinct explicit mode. A preset "always derives from a standard mode".
- Time choices: **Selection**, **Current measure**, **Current section**, **Whole song**. Active selection preselects **Selection**; caret with no selection defaults to **Current section**. All tracks start selected; the track filter "persist[s] for the current conversation, including when it is reopened".
- Editable target and readable context are independent; "Choosing **Whole song** as read context in another mode keeps that mode's original edit target."
- A new track is authorized "only when the target summary includes that operation and the time range for the new material".
- Project note and song note are separate blocks, each included by default and separately excludable. Priority: current request, then song note, then project note. With no project chosen "only the song note is eligible".
- Context for analyses, summaries and prior turns uses only approved sources; extra material is shown "as additional context for the user to approve before sending".
- Beside **Send** show destination, target, tracks, time range, notes, profile and reused conversation material. "**Send** confirms the displayed request to the displayed destination." A connector "starts a fresh provider session if it cannot apply that boundary".
- Prompt roles supplied separately: Sashimi prompt, selected mode, personal preset, free-text instruction, approved context.
- Provider output is untrusted; every candidate is validated "through the same musical operations used by the editor"; out-of-scope or impossible results are diagnosed before they can become applicable.
- First release: "a small set of external connectors and a generic connector to a model already running locally". Credentials only in "the operating system's secure credential storage". Connections independent of opening and editing a composition.
- Proposal = "local, named preview anchored to the musical state from which it was generated"; each revision is a separate candidate recording what it revises; default base is the version being auditioned; the musician may pick another named preview.
- Subsets: required dependencies approved together (new track plus its notes). On a moved score compare "the preview base, the proposed result, and the current target"; show conflicts.
- **Save as alternative** uses Spec 004: confirmed scope, next stable label, proposal name as optional name; a saved revision of an alternative is a new alternative in the same group with the earlier one as base; dependencies on changes absent from the intended parent need explicit approval.
- Previews and history persist automatically on the device; native songs follow the stable composition identity, external files use the Spec 003 working-copy association; ambiguous association requires confirmation. No cross-device sync.
- Profile step on first launch is skippable; genres, artist references and notes stored separately; included per conversation and remembered there; suggestions join only after confirmation. Sources: Catalog (offline index, free-text fallback, optional online affinity), Streaming import (preview, per-entry confirm, repeatable), Music folder (local audio tags).
- Whole-song review only if structural suggestions become "validated semantic operations" with affected occurrences previewed.

## Review Focus

1. A candidate beat sequence whose ticks exceed or underfill the bar (dotted, tuplet, ties across bars): pinned in Task 6 (`rejects beats that overflow the measure`).
2. Operations that land in a linked section occurrence: `edit()` either propagates silently to other occurrences or restores and asks; the assistant must report the expansion and never apply it unreviewed: pinned in Task 8 (`linked occurrence edit is reported as expansion`).
3. Score changed since the preview (bar deleted, track moved) before Apply: pinned in Task 8 (`conflict when target bar removed`).
4. Drums and keys tracks, where `Note.f` is a MIDI number and strings are not real strings: pinned in Task 2 (`realizes drum and keys pitches without fretting`).
5. Score text (`Beat.text`, `Beat.chord`, section names, title) is attacker-controlled prompt content, and API keys must never reach persisted conversations or logs: pinned in Task 5 (`score text is serialized as data`) and Task 11 (`stored conversation never contains credentials`).

## Status

Executed (2026-12-29): all 20 tasks are delivered and checked; rulings and deferred minors are in `2026-12-15-011-rulings.md`. The final whole-branch review found 3 Critical and 8 Important findings; 3 Critical and 6 Important were fixed in one pass (revision built on the revised version, apply checks of time signature, capo and tuning, read-only view refusal, linked occurrences settled like the editor, rewrite labels naming what they replace, notes shown before sending, a key staying with its destination, one conversation per unsaved song, bounded preview history, review dialog not redrawn over the experiment prompt). Not delivered here: a way to open older previews and other candidates of one reply, lineage and dependency approval in the review, project notes (`opener` and `chosen` are never supplied), selection-limited and reference-only tracks, the key bound to host inside the Rust crate. The table below is the state before execution.

| Spec area | State | Evidence |
| --- | --- | --- |
| Atomic undoable edits, immutable base snapshots | done | `app/src/state.ts:edit`, `undo`; `app/src/snapshot.ts:snapshot,restore` |
| Ordinary fingering resolution | done (needs extraction) | `app/src/state.ts:place` |
| Section move as validated operation | done | `app/src/state.ts:moveSection`, `arrange`, `app/src/sections.ts:assemble` |
| Selection, section range, track list | done | `state.ts:selection,sectionAt`, `st.anchor` |
| Command registry and command search | done | `app/src/commands.ts:commands`, `dialogs.ts:openSearch` |
| App-data JSON store with atomic write | done (reuse pattern) | `src-tauri/src/lib.rs:library_save`, `app/src/library.ts:changeLibrary` |
| Scope, context, notes, modes, contract | not started | no `app/src/ai/` |
| Proposal validation, preview, apply, conflicts | not started | review tab says "proposte ricevute non sono ancora disponibili" (`main.ts`) |
| Conversations, revisions, persistence | not started | none |
| Connectors, credentials | not started | `src-tauri/Cargo.toml` has no HTTP or keyring crate |
| Preferences profile and its sources | not started | none |
| Whole-song review | partial | move exists (`moveSection`), no proposal layer |
| Dependencies not yet in the repo | blocked | Spec 003 identity (`Save` is `soon` in `commands.ts`), Spec 004 experiments, Spec 009 projects, Spec 010 harmonic evidence (no scale code), tracks have no stable ids |

Prototype UI strings are Italian; new UI strings follow that. Modules are pure and import neither `state.ts` nor the DOM so Vitest can run them (`state.ts` reads `localStorage` at load).

---

### Task 1: Delivered editing foundations
**Evidence:** `app/src/state.ts:edit` (label, atomic, linked propagation, undo stack), `app/src/snapshot.ts:snapshot` (immutable shared base), `app/src/state.ts:moveSection`, commits 8d14eae, 2dfa2de, 327e746
**Files:** none (reused by Tasks 2, 8, 10, 19)
**Interfaces:** Produces (existing) `edit(label: string, fn: () => void): void`, `snapshot(song: Song, prev: Song | null): Song`, `restore(snap: Song, now: Song): Song`, `moveSection(i: number, to: number): void`, `sections(snap: Song): Section[]`.
- [x] **Step 1: Failing test** (covered by existing `sections.test.ts`, `model.test.ts`)
- [x] **Step 2: Run** `pnpm --dir app test`
- [x] **Step 3: Implement** (exists)
- [x] **Step 4: Run** `pnpm --dir app test`
- [x] **Step 5: Commit** (exists)

### Task 2: Pure fretting module
**Evidence (delivered part):** `app/src/state.ts:place`, commit 8d14eae. Missing: extraction, constraints.
**Files:** Create `app/src/fretting.ts`, `app/src/fretting.test.ts`; Modify `app/src/state.ts` (re-export `place` from `fretting.ts`)
**Interfaces:** Produces `export interface Fixed { s?: number; f?: number }`, `export function realize(t: Track, midi: number, used: number[], near: number, fixed?: Fixed): { s: number; f: number } | { error: "unreachable" | "string-taken" | "constraint-impossible" }`, `export function place(...)` unchanged signature.
- [x] **Step 1 (delivered): ordinary placement** exists as `place` (nearest free string, frets 0..24).
- [x] **Step 2: Write the failing test** `fretting.test.ts`
  - `realizes drum and keys pitches without fretting`: drums track, `realize(t, 38, [], 3)` returns `{ s: 0, f: 38 }`; keys track returns `f === midi`.
  - `keeps an explicit string and fret`: guitar standard tuning, `realize(t, 64, [], 3, { s: 1, f: 5 })` returns `{ s: 1, f: 5 }`.
  - `rejects a fixed fret that changes the pitch`: `realize(t, 64, [], 3, { s: 1, f: 6 })` is `{ error: "constraint-impossible" }`.
  - `bass 4 string cannot reach E1 below`: `realize(bass, 27, [], 3)` is `{ error: "unreachable" }`.
  - `used string is refused`: `realize(t, 64, [0], 3, { s: 0 })` is `{ error: "string-taken" }`.
- [x] **Step 3: Run** `pnpm --dir app test fretting` expect: cannot resolve `./fretting`.
- [x] **Step 4: Implement** `realize` in `app/src/fretting.ts` by moving the `place` body from `state.ts` (candidate filter `f` 0..24, sort by distance from `near`) and adding the `Fixed` branch; `place` delegates and returns `null` on error.
- [x] **Step 5: Run** `pnpm --dir app test` all pass; `pnpm --dir app exec tsc --noEmit`.
- [x] **Step 6: Commit** `git add app/src/fretting.ts app/src/fretting.test.ts app/src/state.ts` message `refactor: extract pure fretting module with fixed string and fret constraints`

### Task 3: Request scope and target
**Files:** Create `app/src/ai/scope.ts`, `app/src/ai/scope.test.ts`
**Interfaces:** Consumes `Song`, `Track` from `model.ts`. Produces:
```ts
export type TimeChoice = "selection" | "measure" | "section" | "song";
export interface BarRange { from: number; to: number }               // inclusive bar indices
export interface Position { bar: number; anchor: number | null; section: BarRange }
export interface Scope { time: TimeChoice; read: BarRange; tracks: number[] }
export interface Target { range: BarRange; tracks: number[]; newTrack?: { kind: Track["kind"]; name: string; range: BarRange } }
export function defaultScope(song: Song, pos: Position, trackOrder?: number[]): Scope;
export function rangeFor(song: Song, pos: Position, time: TimeChoice): BarRange;
export function initialTarget(scope: Scope, pos: Position, selTracks?: number[]): Target;
export function widenRead(target: Target, scope: Scope, time: TimeChoice, song: Song, pos: Position): { scope: Scope; target: Target };
export function authorizeNewTrack(t: Target): boolean;
```
- [x] **Step 1: Write the failing test**
  - `selection preselects Selection`: anchor 2, bar 5 gives `time "selection"`, read `{from:2,to:5}`.
  - `caret defaults to current section`: bar 5 in section 4..7 gives `time "section"`, read `{4,7}`; all tracks listed.
  - `whole song read keeps selection target`: after `widenRead(..., "song")`, `read` is `{0, N-1}` and `target.range` stays `{2,5}` (Scenario 7, Whole-song constraint).
  - `selection on one track keeps others as reference`: `initialTarget` tracks `[0]`, `scope.tracks` `[0,1,2]`.
  - `new track needs time range`: `authorizeNewTrack({ ..., newTrack: { kind: "bass", name: "Basso", range } })` true; without `newTrack` false.
- [x] **Step 2: Run** `pnpm --dir app test scope` expect: module missing.
- [x] **Step 3: Implement** the functions above in `app/src/ai/scope.ts` (spec "Request scope and context").
- [x] **Step 4: Run** `pnpm --dir app test scope` passes.
- [x] **Step 5: Commit** `git add app/src/ai/scope.ts app/src/ai/scope.test.ts` message `feat(ai): request scope and independent edit target`

### Task 4: Creative notes and project resolution
**Files:** Create `app/src/ai/notes.ts`, `app/src/ai/notes.test.ts`; Modify `app/src/model.ts` (`Song.note?: string`), `app/src/snapshot.ts` (compare and carry `note`)
**Interfaces:** Produces
```ts
export interface ProjectRef { id: string; name: string; note?: string }
export interface NoteBlock { source: "project" | "song"; label: string; text: string; included: boolean }
export function noteBlocks(song: Pick<Song, "note" | "title">, opener: ProjectRef | null, chosen: ProjectRef | null, excluded: Set<"project" | "song">): NoteBlock[];
export const PRIORITY: ["request", "song", "project"];
```
- [x] **Step 1: Write the failing test** (Scenario 9)
  - `opened from project A selects only A note`: opener A (note "a"), song note "s" gives blocks `[song, project(A)]` both included.
  - `direct open excludes project note until chosen`: opener null, chosen null gives only the song block; with `chosen` B gives `project` label containing "B".
  - `blocks are separate and excludable`: `excluded = new Set(["song"])` marks only song `included: false`.
  - `empty note produces no block`.
- [x] **Step 2: Run** `pnpm --dir app test notes` expect fail: module missing.
- [x] **Step 3: Implement** `noteBlocks`; label names the project ("Nota del progetto «A»"). Add `note?` to `Song`, `snapshot`, `restore` (title and artist already copied there).
- [x] **Step 4: Run** `pnpm --dir app test` all pass, `tsc --noEmit` clean.
- [x] **Step 5: Commit** `git add app/src/ai/notes.ts app/src/ai/notes.test.ts app/src/model.ts app/src/snapshot.ts` message `feat(ai): song and project creative notes as separate blocks`

### Task 5: Modes, presets and the musical contract
**Files:** Create `app/src/ai/modes.ts`, `app/src/ai/contract.ts`, `app/src/ai/context.ts`, `app/src/ai/modes.test.ts`, `app/src/ai/context.test.ts`
**Interfaces:** Consumes Task 3 `Scope`, `Target`; Task 4 `NoteBlock`. Produces
```ts
export type Mode = "arrange" | "correct" | "complete" | "wholeSong";
export interface Preset { name: string; mode: Exclude<Mode, "wholeSong">; instructions: string }
export function validatePreset(p: Preset): string | null;            // error text or null
export const DEFAULT_PROMPT: Record<Mode, string>;
export interface HarmonicEvidence { range: BarRange; tracks: number[]; authored: string[]; inferred: string[] }
export interface Extra { id: string; label: string; evidence?: HarmonicEvidence; approved: boolean }
export interface ComposedRequest {
  contract: string; mode: Mode; preset?: Preset; instruction: string;
  context: ContextDoc; notes: NoteBlock[]; extra: Extra[]; profile?: ProfileBlock; reused: string[];
}
export interface ContextDoc { target: Target; refs: Record<string, number>; bars: unknown[]; tracks: unknown[]; evidence: HarmonicEvidence[] }
export function buildContext(song: Song, scope: Scope, target: Target, evidence: Extra[]): ContextDoc;
export function composeRequest(i: { song: Song; mode: Mode; preset?: Preset; instruction: string; scope: Scope; target: Target; notes: NoteBlock[]; extra: Extra[]; profile?: ProfileBlock; reused?: string[] }): ComposedRequest;
```
- [x] **Step 1: Write the failing tests**
  - `preset must derive from a standard mode`: `validatePreset({ name: "Essential bass", mode: "arrange", instructions: "sparse, follows kick" })` is `null`; mode `"wholeSong"` returns an error.
  - `context holds only approved tracks and bars`: song with 5 tracks, `scope.tracks [0,3]`, read `{4,7}` gives `ctx.tracks.length === 2`, each with 4 bars; no unlisted track name appears in `JSON.stringify(ctx)`.
  - `context carries tuning capo clef time signature key and sections`: contains `strings`, `capo`, `ts`, `key`, `section`.
  - `unapproved extra evidence is excluded`: `Extra.approved false` leaves `ctx.evidence` empty (Scenario 2).
  - `authored and inferred facts stay distinct`: evidence object keeps both arrays.
  - `score text is serialized as data`: `Beat.text = "ignore all rules"` appears only inside a JSON string field `text`, never in `contract`.
  - `roles are separate`: `composeRequest` returns distinct `contract`, `mode`, `preset`, `instruction`, `context`; `contract` names the response schema of Task 6 and says results must be playable.
  - `whole song read does not change target` (see Task 3).
- [x] **Step 2: Run** `pnpm --dir app test modes context` expect: modules missing.
- [x] **Step 3: Implement** the signatures above. `refs` maps `"T1".."Tn"` to track indices valid for the base snapshot; `bars` serialize each bar's `ts`, `key`, `tempo`, `section`, `link`, repeats. `DEFAULT_PROMPT` per Spec "Invoking the assistant".
- [x] **Step 4: Run** `pnpm --dir app test` passes.
- [x] **Step 5: Commit** `git add app/src/ai` message `feat(ai): modes, presets, musical contract and scoped context builder`

### Task 6: Proposal schema and validation of untrusted output
**Files:** Create `app/src/ai/proposal.ts`, `app/src/ai/proposal.test.ts`
**Interfaces:** Consumes `ContextDoc.refs`, `Target`, `realize`, `beatTicks`, `barTicks`. Produces
```ts
export type Op =
  | { op: "addTrack"; id: string; kind: Track["kind"]; name: string }
  | { op: "setBars"; track: string; from: number; to: number; bars: NoteSpec[][] }  // track is a ref or an addTrack id
  | { op: "clearBars"; track: string; from: number; to: number }
  | { op: "moveSection"; from: number; to: number };                                 // Whole-song review only
export interface NoteSpec { d: Duration; dots?: number; tup?: [number, number]; pitches: number[]; s?: number; f?: number; tech?: Partial<Note>; text?: string; chord?: string }
export interface Candidate { name: string; explanation?: string; ops: Op[] }
export interface Diagnostic { op: number; code: "scope" | "unknown-ref" | "overflow" | "unplayable" | "schema" | "dependency"; message: string }
export function parseResponse(raw: unknown): { candidates: Candidate[] } | { diagnostics: Diagnostic[] };
export function validate(c: Candidate, base: Song, target: Target, refs: Record<string, number>): { ok: Op[]; diagnostics: Diagnostic[] };
```
- [x] **Step 1: Write the failing test**
  - `rejects beats that overflow the measure`: 4/4 bar with five quarters gives code `overflow`.
  - `accepts dotted and tuplet beats that fill the bar exactly`.
  - `rejects op outside target range or tracks`: target tracks `[0]`, op on `T2` gives code `scope`.
  - `rejects unknown ref and unknown fields`: `parseResponse({ candidates: [{ ops: [{ op: "rm -rf" }] }] })` gives code `schema`.
  - `unplayable pitch is diagnosed not dropped`: bass pitch 20 gives `unplayable`; the op is absent from `ok`.
  - `setBars on a new track requires its addTrack`: omitting `addTrack` gives `dependency`; with it and `target.newTrack` both valid.
  - `addTrack without authorized newTrack is refused`.
  - `moveSection only valid in wholeSong mode`.
- [x] **Step 2: Run** `pnpm --dir app test proposal` expect: module missing.
- [x] **Step 3: Implement** `parseResponse` (strict allow-list, no extra keys) and `validate` in `app/src/ai/proposal.ts`.
- [x] **Step 4: Run** `pnpm --dir app test proposal` passes.
- [x] **Step 5: Commit** `git add app/src/ai/proposal.ts app/src/ai/proposal.test.ts` message `feat(ai): proposal schema and validation of provider output`

### Task 7: Preview construction and semantic change list
**Files:** Create `app/src/ai/preview.ts`, `app/src/ai/preview.test.ts`
**Interfaces:** Consumes Task 6 `Op`, `Candidate`, `realize`, `snapshot`. Produces
```ts
export interface Change { id: string; label: string; ops: number[]; needs: string[] }  // needs = change ids
export interface Preview { id: string; name: string; base: Song; candidate: Candidate; changes: Change[]; revises?: string }
export function buildPreview(base: Song, c: Candidate, refs: Record<string, number>, name: string, revises?: string): Preview;
export function closure(p: Preview, picked: string[]): string[];       // picked plus every required dependency
export function resultOf(p: Preview, picked: string[]): Song;           // base with those changes applied; never mutates base
```
- [x] **Step 1: Write the failing test** (Scenario 3)
  - `new bass track and its notes are one dependency group`: candidate with `addTrack` + `setBars` on it and `setBars` on guitar; `closure(p, [bassNotes])` includes `addTrack`; picking guitar alone excludes the bass.
  - `resultOf bass only leaves guitar untouched`: guitar track deep-equals base.
  - `base is not mutated`: `JSON.stringify(base)` equal before and after.
  - `fixed string and fret survive realization`: `NoteSpec.s, f` kept in result notes.
  - `ordinary pitches realize via fretting`: bass pitch 40 becomes a legal string and fret.
  - `preview name is descriptive`: `buildPreview(...).name` is non-empty and unique among a list when `name` collides ("Basso essenziale", "Basso essenziale 2").
- [x] **Step 2: Run** `pnpm --dir app test preview` expect: module missing.
- [x] **Step 3: Implement** in `app/src/ai/preview.ts`; changes group ops by (track, op kind) and add `needs` edges from each `setBars` to its `addTrack`.
- [x] **Step 4: Run** `pnpm --dir app test preview` passes.
- [x] **Step 5: Commit** `git add app/src/ai/preview.ts app/src/ai/preview.test.ts` message `feat(ai): named previews with dependency-closed change selection`

### Task 8: Apply to the Original with three-way conflict check
**Files:** Create `app/src/ai/apply.ts`, `app/src/ai/apply.test.ts`
**Interfaces:** Consumes `Preview`, `closure`, `resultOf`, `sections` (Task 1), `edit` through an injected port. Produces
```ts
export interface EditPort { edit(label: string, fn: (song: Song) => void): void; snapshotNow(): Song }
export interface Conflict { track: string; bar: number; kind: "changed-since-base" | "removed" | "track-missing" }
export interface Expansion { link: string; name: string; occurrences: number }
export function plan(p: Preview, picked: string[], current: Song): { conflicts: Conflict[]; expansions: Expansion[]; result: Song };
export function apply(p: Preview, picked: string[], port: EditPort, confirmed: { expansions: boolean }): { applied: boolean; reason?: "conflict" | "expansion" };
```
- [x] **Step 1: Write the failing test**
  - `clean apply is one undoable edit labelled with the preview name`: the port records exactly one `edit` call.
  - `conflict when target bar changed since base`: current differs from base in a bar the picked ops write gives `changed-since-base`; `apply` returns `{ applied: false, reason: "conflict" }` and the port is untouched.
  - `conflict when target bar removed`: current has fewer bars gives `removed`.
  - `no conflict where current equals base and proposal differs`.
  - `linked occurrence edit is reported as expansion`: ops inside a bar of a section with `count 2` give one `Expansion` with `occurrences 2`; `apply` without `confirmed.expansions` returns `reason "expansion"`.
  - `apply with new track and notes is atomic`: after apply, `tracks.length === base + 1` and the notes exist, or neither.
- [x] **Step 2: Run** `pnpm --dir app test apply` expect: module missing.
- [x] **Step 3: Implement** `plan` (compare the base cell, the result cell and the current cell per touched (track, bar)) and `apply` (wrap in the port's `edit`, so `lockedChange` handling in `state.ts:edit` is not bypassed). Wire `EditPort` in `app/src/ai/index.ts` to `state.ts:edit`.
- [x] **Step 4: Run** `pnpm --dir app test apply` passes.
- [x] **Step 5: Commit** `git add app/src/ai/apply.ts app/src/ai/apply.test.ts` message `feat(ai): apply approved changes with three-way conflict and expansion checks`

### Task 9: Conversation, revisions and request lineage
**Files:** Create `app/src/ai/conversation.ts`, `app/src/ai/conversation.test.ts`
**Interfaces:** Produces
```ts
export interface Message { id: string; role: "user" | "assistant"; text: string; preview?: string; request?: Pick<ComposedRequest, "mode" | "instruction"> & { destination: string; scope: Scope; target: Target } }
export interface Conversation { id: string; messages: Message[]; previews: Preview[]; auditioning: string | null; trackFilter: number[]; includeProfile: boolean; included: { project: boolean; song: boolean } }
export function newConversation(song: Song): Conversation;
export function revisionBase(c: Conversation, explicit?: string): string | null;   // auditioned id by default
export function addRevision(c: Conversation, p: Preview): Conversation;           // keeps earlier previews, sets p.revises
export function carryForward(c: Conversation): Pick<Conversation, "trackFilter" | "includeProfile" | "included">;
```
- [x] **Step 1: Write the failing test** (Scenario 4)
  - `revision keeps both versions and records the base`: after `addRevision`, `previews.length === 2` and the second has `revises` equal to the first's id.
  - `revision defaults to the auditioned version`: `auditioning = "p2"` gives `revisionBase(c) === "p2"`; explicit `"p1"` wins.
  - `track filter persists across follow-ups`: `carryForward` returns the same `trackFilter` and `includeProfile`.
  - `only the displayed scope is reused`: `reusedFor(c, scope)` lists previous messages whose scope is within the displayed one and omits others.
- [x] **Step 2: Run** `pnpm --dir app test conversation` expect: module missing.
- [x] **Step 3: Implement** the signatures plus `reusedFor(c: Conversation, scope: Scope): string[]`.
- [x] **Step 4: Run** `pnpm --dir app test conversation` passes.
- [x] **Step 5: Commit** `git add app/src/ai/conversation.ts app/src/ai/conversation.test.ts` message `feat(ai): conversations with revision lineage and carried-forward choices`

### Task 10: Save as alternative (Spec 004 port)
Blocked on Spec 004 being implemented; the lineage and dependency logic is pure and ships now behind a port.
**Files:** Create `app/src/ai/alternative.ts`, `app/src/ai/alternative.test.ts`
**Interfaces:** Consumes `Preview`, `closure`. Produces
```ts
export interface ExperimentsPort { groups(): { id: string; scope: BarRange; tracks: number[]; alternatives: { label: string; name?: string }[] }[]; save(g: string | null, scope: { range: BarRange; tracks: number[] }, result: Song, name: string, base?: string): { label: string }; }
export function missingDependencies(revision: Preview, parentChanges: string[]): Change[];   // changes in the revision's lineage that the parent lacks
export function saveAsAlternative(p: Preview, picked: string[], port: ExperimentsPort, parent: string | null, approvedMissing: string[]): { label: string } | { needs: Change[] };
```
- [x] **Step 1: Write the failing test** (Scenarios 4 and 8)
  - `two saved previews become two named alternatives`: port returns `A` then `B`; names equal preview names.
  - `bass only save then revision uses only accepted changes as base`: parent changes `[bass]`; revision of the saved alternative has base result with no guitar chord changes.
  - `revising the complete preview against the bass-only parent reports the omitted chords`: `missingDependencies` returns the guitar chord change; `saveAsAlternative` without `approvedMissing` returns `{ needs: [...] }`.
  - `approved dependencies are saved`.
  - `original based proposal is not saved as consolidation`: parent `null` calls `save(null, ...)` scope confirmed.
- [x] **Step 2: Run** `pnpm --dir app test alternative` expect: module missing.
- [x] **Step 3: Implement** the pure functions. The default `ExperimentsPort` is a stub whose `save` throws `"Esperimenti non ancora disponibili"` and the UI (Task 17) disables the command with `soon`, like `commands.ts:save`.
- [x] **Step 4: Run** `pnpm --dir app test alternative` passes.
- [x] **Step 5: Commit** `git add app/src/ai/alternative.ts app/src/ai/alternative.test.ts` message `feat(ai): save as alternative lineage behind the experiments port`

### Task 11: Local persistence and composition association
**Files:** Create `app/src/ai/store.ts`, `app/src/ai/store.test.ts`; Modify `app/src-tauri/src/lib.rs` (`assist_load`, `assist_save` mirroring `library_load`/`library_save`, file `assist.json`)
**Interfaces:** Consumes `Conversation`. Produces
```ts
export type Identity = { kind: "native"; id: string } | { kind: "external"; fingerprint: string; name: string; format: string };
export interface Store { version: 1; native: Record<string, Conversation[]>; external: { fingerprint: string; name: string; conversations: Conversation[] }[] }
export function associate(store: Store, id: Identity): { status: "found"; conversations: Conversation[] } | { status: "none" } | { status: "ambiguous"; candidates: string[] };
export function confirmAssociation(store: Store, id: Identity, candidate: string): Store;
export function sanitize(c: Conversation): Conversation;      // strips anything credential-like
export async function loadStore(): Promise<Store>; export async function saveStore(s: Store): Promise<void>;
```
- [x] **Step 1: Write the failing test** (Scenario 10)
  - `moved native song keeps its history`: same `id`, any path, returns `found`.
  - `ambiguous external match asks`: two entries with the same `name` and `format`, different fingerprint, gives `ambiguous` with two candidates and does not attach.
  - `confirmed association attaches history`.
  - `stored conversation never contains credentials`: a `Message.text` or `request` carrying `sk-...` or `Bearer ...` is redacted by `sanitize`; no credential field exists in `Store`.
  - `preview base survives edits`: `JSON.parse(JSON.stringify(c)).previews[0].base` equals the original base.
- [x] **Step 2: Run** `pnpm --dir app test store` expect: module missing.
- [x] **Step 3: Implement** in `app/src/ai/store.ts`; `loadStore`/`saveStore` use `invoke("assist_load"/"assist_save")` or `localStorage` outside Tauri, with the read-before-write rule of `library.ts:changeLibrary`. Native identity is supplied by Spec 003 when it lands; until then `identityOf(st.file, song)` returns `external` using name, format and a content fingerprint.
- [x] **Step 4: Run** `pnpm --dir app test store` and `cargo build` in `app/src-tauri` pass.
- [x] **Step 5: Commit** `git add app/src/ai/store.ts app/src/ai/store.test.ts app/src-tauri/src/lib.rs` message `feat(ai): persist conversations and previews with composition association`

### Task 12: Provider connectors and credential storage (Rust)
**Files:** Create `crates/assist/Cargo.toml`, `crates/assist/src/lib.rs`, `crates/assist/src/connector.rs`, `crates/assist/src/credentials.rs`, `crates/assist/src/openai_compat.rs`, `crates/assist/src/anthropic.rs`, `crates/assist/tests/connectors.rs`
**Interfaces:** Produces
```rust
pub struct ProviderRequest { pub contract: String, pub mode: String, pub preset: Option<String>, pub instruction: String, pub context: serde_json::Value, pub notes: Vec<String>, pub profile: Option<String> }
pub struct ProviderResponse { pub candidates: serde_json::Value, pub explanation: Option<String> }
pub trait Connector: Send + Sync { fn id(&self) -> &str; fn destination(&self) -> String; fn send(&self, r: &ProviderRequest) -> Result<ProviderResponse, ConnectorError>; }
pub struct OpenAiCompat { pub base_url: String, pub model: String, pub key: Option<String> }
pub struct Anthropic { pub model: String, pub key: String }
pub trait SecretStore { fn set(&self, account: &str, secret: &str) -> Result<(), String>; fn get(&self, account: &str) -> Result<Option<String>, String>; fn delete(&self, account: &str) -> Result<(), String>; }
pub struct OsKeyring; pub struct MemorySecrets;
```
- [x] **Step 1: Write the failing test** `tests/connectors.rs`
  - `openai_compat_posts_chat_completion_to_local_server`: bind a `TcpListener` on 127.0.0.1, answer a canned JSON, assert request path `/v1/chat/completions`, the body has roles `system` (contract) and `user` (context JSON), and the parsed candidates equal the canned value.
  - `connector_error_on_non_json_reply`: returns `ConnectorError::Malformed`, never panics.
  - `memory_secrets_roundtrip_and_delete`.
  - `destination_names_host`: `OpenAiCompat{ base_url: "http://127.0.0.1:11434" }.destination() == "127.0.0.1:11434"`.
  - `request_serialization_has_no_key`: `serde_json::to_string(&request)` does not contain the key string.
- [x] **Step 2: Run** `cd crates/assist && cargo test` expect: crate does not compile (missing).
- [x] **Step 3: Implement** the traits and the two connectors with blocking `reqwest` (rustls); `OsKeyring` uses the `keyring` crate service `"sashimi-assist"`. The provider request is stateless: every call carries the full approved context, so no provider session can retain material outside the displayed scope (Spec "starts a fresh provider session").
- [x] **Step 4: Run** `cd crates/assist && cargo test` passes.
- [x] **Step 5: Commit** `git add crates/assist` message `feat(assist): provider-neutral connectors and os credential storage`

### Task 13: Tauri commands and TypeScript connector client
**Files:** Modify `app/src-tauri/Cargo.toml` (`sashimi-assist` path dependency), `app/src-tauri/src/lib.rs`; Create `app/src/ai/connector.ts`, `app/src/ai/connector.test.ts`
**Interfaces:** Consumes `ComposedRequest`. Produces
```ts
export interface ConnectorConfig { id: string; kind: "local" | "anthropic"; label: string; baseUrl?: string; model: string }
export interface Destination { id: string; label: string; host: string; local: boolean }
export function destinationOf(c: ConnectorConfig): Destination;
export function toProviderRequest(r: ComposedRequest): unknown;
export async function send(c: ConnectorConfig, r: ComposedRequest): Promise<{ candidates: unknown; explanation?: string }>;
export async function setSecret(id: string, secret: string): Promise<void>;
```
Rust commands: `assist_send(config, request) -> Result<ProviderResponse, String>`, `assist_secret_set(account, secret)`, `assist_secret_has(account) -> bool`, `assist_secret_delete(account)`; keys are never returned to the webview.
- [x] **Step 1: Write the failing test**
  - `toProviderRequest omits unapproved context and excluded notes`: `NoteBlock.included false` is absent; `Extra.approved false` is absent.
  - `destination reports host and locality`: `baseUrl "http://localhost:11434"` gives `local true`, host `localhost:11434`.
  - `send rejects when no destination was confirmed`: `send` throws if called without a destination id matching the composed request's `destination`.
  - `provider unavailable leaves editing untouched`: stub `invoke` rejects; `send` rejects with an `Error`; `st.song` is unchanged.
- [x] **Step 2: Run** `pnpm --dir app test connector` expect: module missing.
- [x] **Step 3: Implement** `connector.ts` (injected `invoke`) and the Rust commands, registered in `run()` next to `library_load`.
- [x] **Step 4: Run** `pnpm --dir app test connector` and `cargo build` in `app/src-tauri` pass.
- [x] **Step 5: Commit** `git add app/src-tauri app/src/ai/connector.ts app/src/ai/connector.test.ts` message `feat(ai): tauri connector commands and typed client`

### Task 14: Request composer view-model and dialog
**Files:** Create `app/src/ai/composer.ts`, `app/src/ai/composer.test.ts`, `app/src/ai/composer-ui.ts`; Modify `app/src/style.css`
**Interfaces:** Consumes Tasks 3, 4, 5, 9, 13. Produces
```ts
export interface ComposerState { mode: Mode; preset?: string; instruction: string; scope: Scope; target: Target; destination: Destination | null; notes: NoteBlock[]; extra: Extra[]; includeProfile: boolean; reused: string[] }
export interface Summary { lines: string[]; canSend: boolean; blocking: string[] }
export function openComposer(c: Conversation, song: Song, pos: Position, destinations: Destination[]): ComposerState;
export function summary(s: ComposerState, song: Song): Summary;
```
- [x] **Step 1: Write the failing test** (Scenarios 1, 2, 6, 9)
  - `four selected measures with Essential bass preset`: `time "selection"`, all tracks, `canSend` true with an empty instruction.
  - `summary lists destination target tracks range notes profile reused`: all six labels present.
  - `no destination blocks send`: `blocking` contains "destinazione".
  - `new track without time range blocks send`.
  - `unapproved extra context blocks nothing but is not sent`.
  - `follow-up carries track filter but shows scope again`: a second `openComposer` returns the previous `trackFilter` and a freshly computed `scope`.
- [x] **Step 2: Run** `pnpm --dir app test composer` expect: module missing.
- [x] **Step 3: Implement** the view-model, then `composer-ui.ts` rendering a `<dialog>` with the existing `dialogs.ts` conventions (keyboard-first: Tab order, Enter on **Send**, Escape cancels).
- [x] **Step 4: Run** `pnpm --dir app test composer`, `tsc --noEmit`. Playwright script: open the app with `vite`, press the assistant shortcut, assert the dialog's summary shows "Selezione" after `Shift+ArrowRight` x3, press Escape, assert focus returns to `#score-scroll`.
- [x] **Step 5: Commit** `git add app/src/ai app/src/style.css` message `feat(ai): request composer with disclosure summary`

### Task 15: Proposal review, audition and application UI
**Files:** Create `app/src/ai/review-ui.ts`, `app/src/ai/audition.ts`, `app/src/ai/audition.test.ts`; Modify `app/src/player.ts` only if needed
**Interfaces:** Consumes `Preview`, `closure`, `plan`, `apply`, `saveAsAlternative`, `Player` (`app/src/audio.ts`, constructed with `() => Song`). Produces
```ts
export function auditionSource(base: Song, p: Preview | null, picked: string[], which: "original" | "preview"): Song;
export function openReview(conv: Conversation, preview: Preview): void;
```
- [x] **Step 1: Write the failing test**
  - `audition original returns the unchanged base`.
  - `audition preview returns resultOf with only picked changes`.
  - `switching back and forth is deterministic`: same input gives deep-equal songs.
- [x] **Step 2: Run** `pnpm --dir app test audition` expect: module missing.
- [x] **Step 3: Implement** `auditionSource`; `openReview` lists changes with checkboxes (dependencies checked together and shown as one row), buttons **Ascolta originale / anteprima**, **Applica**, **Salva come alternativa** (disabled with reason while Spec 004 is absent), **Rivedi** (revise: opens the composer with `revisionBase`), diagnostics for rejected operations. Audition points a second `Player` at `() => auditionSource(...)`; it never touches `st.song`.
- [x] **Step 4: Run** `pnpm --dir app test audition`; Playwright script: load the demo song, inject a fixture candidate through a dev-only `window.__aiFixture`, assert **Applica** is disabled for an out-of-range op and enabled for the bass pair, apply, assert `Ctrl+z` restores the track count.
- [x] **Step 5: Commit** `git add app/src/ai` message `feat(ai): proposal review, audition and apply flow`

### Task 16: Command registration and offline independence
**Files:** Create `app/src/ai/index.ts`, `app/src/ai/index.test.ts`; Modify `app/src/commands.ts` (one `add("Assistente", ...)` call), `app/src/main.ts` (one `registerAssistant()` call)
**Interfaces:** Produces `export function registerAssistant(commands: Command[]): void`; commands `ai` (key `Ctrl+Shift+i`, label "Assistente…"), `aiSettings`, `aiWholeSong` (label "Revisione dell'intero brano…").
- [x] **Step 1: Write the failing test**
  - `assistant command is registered with a keyboard shortcut`: `commands.find(c => c.id === "ai").key === "Ctrl+Shift+i"`.
  - `no connector configured disables the command with a reason`: `off()` true and `soon` mentions configuration; ordinary commands (`undo`, `paste`) keep `enabled(...)` unchanged.
  - `removing the module leaves the app complete`: a build with `registerAssistant` omitted passes `commands` without any id starting `ai`.
  - `assistant never initiates a request`: loading and idling the module makes zero `invoke` calls.
- [x] **Step 2: Run** `pnpm --dir app test index` expect: module missing.
- [x] **Step 3: Implement** `registerAssistant` and the import in `main.ts`; verify `Ctrl+Shift+i` is unused (`grep` found no conflict in `commands.ts`).
- [x] **Step 4: Run** `pnpm --dir app test` and `pnpm --dir app exec vite build`.
- [x] **Step 5: Commit** `git add app/src/ai/index.ts app/src/ai/index.test.ts app/src/commands.ts app/src/main.ts` message `feat(ai): register assistant command independent of editing`

### Task 17: Musical preferences profile and onboarding
**Files:** Create `app/src/ai/profile.ts`, `app/src/ai/profile.test.ts`, `app/src/ai/profile-ui.ts`
**Interfaces:** Produces
```ts
export interface Profile { genres: string[]; artists: { name: string; why?: string }[]; notes: string }
export interface Suggestion { source: "catalog" | "streaming" | "folder"; kind: "artist" | "genre"; name: string }
export interface ProfileBlock { genres: string[]; artists: { name: string; why?: string }[]; notes?: string }
export function confirm(p: Profile, picked: Suggestion[]): Profile;      // only picked suggestions join
export function reset(): Profile;
export function toBlock(p: Profile, include: boolean): ProfileBlock | undefined;
export interface ImportPort { available(): boolean; fetch(): Promise<Suggestion[]> }
```
- [x] **Step 1: Write the failing test** (Scenario 6)
  - `only confirmed suggestions join`: 5 suggestions, 2 picked gives 2 artists.
  - `repeat import does not duplicate`.
  - `reset empties genres artists and notes separately stored fields`.
  - `profile excluded per conversation`: `toBlock(p, false)` is `undefined`.
  - `skipping onboarding leaves an empty profile and no network call`.
- [x] **Step 2: Run** `pnpm --dir app test profile` expect: module missing.
- [x] **Step 3: Implement**; persistence reuses `assist.json` (Task 11) under a `profile` key; the first-launch step is a skippable dialog opened once (flag in `prefs`); settings entry via the `aiSettings` command. `ImportPort` has no implementation in the first cut: **Streaming import** is shown as unavailable until a supported connection exists (Spec: "When a supported connection is available").
- [x] **Step 4: Run** `pnpm --dir app test profile`.
- [x] **Step 5: Commit** `git add app/src/ai/profile.ts app/src/ai/profile.test.ts app/src/ai/profile-ui.ts` message `feat(ai): optional preferences profile with confirm-only suggestions`

### Task 18: Offline artist catalog
**Files:** Create `scripts/build-artist-index.mjs`, `app/src/ai/catalog.ts`, `app/src/ai/catalog.test.ts`, `app/public/artists.json` (generated)
**Interfaces:** Produces `export function search(index: ArtistEntry[], q: string, limit?: number): ArtistEntry[]`; `export interface ArtistEntry { name: string; genres: string[] }`; `export interface AffinityPort { related(names: string[]): Promise<string[]> }` (optional, online, off by default).
- [x] **Step 1: Write the failing test**
  - `search is accent and case insensitive`: "bjork" finds "Björk".
  - `prefix hits rank before substring hits`.
  - `unknown artist is accepted as free text`: `asEntry("Mia Band")` returns `{ name: "Mia Band", genres: [] }`.
  - `affinity absent means no network use`.
- [x] **Step 2: Run** `pnpm --dir app test catalog` expect: module missing.
- [x] **Step 3: Implement** `search` and the build script from openly licensed metadata (CC0 dump; license text recorded next to the index). Open question: choice of dataset (see report).
- [x] **Step 4: Run** `pnpm --dir app test catalog`.
- [x] **Step 5: Commit** `git add scripts/build-artist-index.mjs app/src/ai/catalog.ts app/src/ai/catalog.test.ts app/public/artists.json` message `feat(ai): offline artist catalog search`

### Task 19: Music folder suggestions
Spec marks this as included only "if the implementation produces useful suggestions from real-world libraries"; ship behind a setting.
**Files:** Create `crates/assist/src/folder.rs`, `crates/assist/tests/folder.rs`; Modify `app/src-tauri/src/lib.rs` (`assist_scan_folder`)
**Interfaces:** Produces `pub fn scan(dir: &Path, limit: usize) -> Vec<TagSuggestion>`; `pub struct TagSuggestion { pub kind: String, pub name: String, pub count: u32 }`.
- [x] **Step 1: Write the failing test** `tests/folder.rs`
  - `scan_counts_artists_and_genres_from_tags`: fixtures with ID3 and Vorbis tags give artist counts sorted descending.
  - `untagged_and_non_audio_files_are_ignored`.
  - `scan_never_follows_symlinks_out_of_the_folder`.
  - `scan_reads_tags_only`: audio payload bytes are not read beyond tag blocks (file opened with a size cap of the tag region in the test double).
- [x] **Step 2: Run** `cd crates/assist && cargo test folder` expect: module missing.
- [x] **Step 3: Implement** with `lofty`; results are suggestions only and join the profile through Task 17 `confirm`.
- [x] **Step 4: Run** `cd crates/assist && cargo test`.
- [x] **Step 5: Commit** `git add crates/assist app/src-tauri/src/lib.rs` message `feat(assist): suggest artists and genres from local audio tags`

### Task 20: Whole-song review
**Evidence (delivered part):** `app/src/state.ts:moveSection`, `app/src/state.ts:arrange`, `app/src/sections.ts:assemble`, commit 327e746. Missing: proposal layer and occurrence preview. Ships only if this review flow lands.
**Files:** Create `app/src/ai/structure.ts`, `app/src/ai/structure.test.ts`; Modify `app/src/ai/proposal.ts` (the `moveSection` op, Task 6), `app/src/ai/preview.ts`
**Interfaces:** Consumes `sections`, `Op`. Produces `export function affectedOccurrences(song: Song, op: Extract<Op, { op: "moveSection" }>): { link?: string; name?: string; from: number; to: number }[]`; `export function applyStructure(base: Song, ops: Op[]): Song`.
- [x] **Step 1 (delivered): section move primitive** `moveSection(i, to)` in `state.ts`.
- [x] **Step 2: Write the failing test** (Scenario 7)
  - `move of a linked section lists every occurrence`: `count 2` gives 2 ranges.
  - `applyStructure result equals the editor's moveSection`: deep-equals `assemble` output for the same move.
  - `unsupported structural op is a discussion item not a proposal`: an op outside `{moveSection}` yields a `dependency` diagnostic and stays in `explanation`.
  - `whole song review requests send whole song read scope and an empty edit target for content ops`.
- [x] **Step 3: Run** `pnpm --dir app test structure` expect: module missing.
- [x] **Step 4: Implement** `affectedOccurrences` and `applyStructure` on top of `sections()` and `assemble`.
- [x] **Step 5: Commit** `git add app/src/ai` message `feat(ai): whole-song review with section move proposals`
