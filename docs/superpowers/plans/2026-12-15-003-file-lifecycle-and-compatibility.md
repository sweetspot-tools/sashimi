# File Lifecycle and Compatibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Sashimi open, save, recover and (optionally) version score files directly, never silently losing or overwriting the author's work.
**Architecture:** Format detection, the `.score` container, atomic verified writes, working-copy and recovery stores and history policy live in `crates/formats` (Rust, untrusted input, bounded). Decisions that depend only on document state (save routing, loss analysis, dirty tracking, opaque-data invalidation) are pure TypeScript in `app/src/` so Vitest can test them; `app/src-tauri/src/lib.rs` is the thin command layer between them.
**Tech Stack:** Rust 2024 (`zip`, `serde`, `serde_json`, `sha2`), Tauri 2 commands, vanilla TypeScript, Vitest (`pnpm --dir app test`, from plan 000).
**Spec:** docs/specs/003-file-lifecycle-and-compatibility.md. Related specs consumed, not re-planned here: 001 (identities, provisional states), 008 (writers, write transaction, closure review), 005 (revision browser), 009 (library, projects, catalog).

## Global Constraints

- Native composition extension is `.score`; portable project export is `.scorep` (interchange and backup only, never authoritative).
- Open detects format from content as well as extension and never rewrites the source merely by opening it.
- A failed write leaves the previous file intact; writes use a verified temporary output and atomic replacement where the platform permits.
- When the source adapter is read-only, the first Save becomes Save As and never overwrites the source.
- The first lossy external write requires semantic review; later saves in the same session are non-blocking.
- Save a Copy never changes the active document; Save As makes the new target active only after verification.
- Compatibility reports distinguish preserved, reinterpreted, invalidated, approximated, omitted, and lost information.
- Saving to another format does not copy opaque data without an explicit, defined mapping.
- Native states containing exclusive changes are never deleted automatically.
- Recovery: three rotating states captured after two minutes of changed work; deleted after a verified clean save and closure; abnormal-termination entries retained 30 days by default; recovery data lives in the persistent application-state area.
- Recovery and clean native working copies share a 512 MB quota by default, numeric value with MB or GB unit, minimum 128 MB; evict oldest clean, regenerable, least recently used first; never remove unrecovered changes, unsynchronized data, or the three active recovery states.
- Three open levels: normal, recovery (saved only to a new file), refused. Sashimi never invents notes, durations, or structural intent.
- Versioned window: current state plus four preceding synchronized automatic revisions; one automatic revision on clean close of a changed composition; identical states never produce duplicate revisions; safety revision before applying remote changes, restoring, converting, or any operation that could replace substantial work.
- A revision is synchronized only after its commit is uploaded and the intended remote reference is verified to resolve to that exact object.
- Unpushed revisions, active branch tips, in-progress merge data, named revisions without a remote copy, and objects marked offline are never removed to satisfy a size target.
- Remotes are private by default, access by explicit invitation; credentials only in OS credential facilities, never in the document; fetch never changes the open score, branch or selection; applying remote changes is always manual.
- Opening the same `.score` concurrently is guarded by an application lock; a second opener is read-only; an external change suspends ordinary replacement.
- Security: archives, adapter payloads, embedded repositories and change objects are untrusted; bound expansion, entity counts, recursion, strings, history objects; reject path traversal and escaping links; never execute hooks, configuration, filters or binaries from an embedded or fetched repository.

## Review Focus

1. Saving through a symlinked or read-only-directory destination replaces the link or fails halfway; pinned by `write_atomic_keeps_symlink_and_updates_target` and `write_atomic_failure_leaves_original` (Task 4).
2. Undo back to the saved state still shows "unsaved" (prototype sets `st.dirty = true` on every undo/redo), so users get false prompts or learn to ignore them; pinned by `dirty_is_false_after_undo_to_saved_snapshot` (Task 9).
3. Both the external file and the native working copy changed, and the app picks one silently; pinned by `both_changed_is_never_resolved_silently` (Task 13).
4. Crash between a verified save and tab closure deletes the recovery states too early; pinned by `entries_survive_until_closure_after_clean_save` (Task 15).
5. Save As to a name without extension, with uppercase `.SCORE`, spaces or non-ASCII characters produces a file Open cannot recognize by extension; pinned by `ensure_extension_*` (Task 9).

## Status

| Spec requirement area | State | Evidence |
| --- | --- | --- |
| Open from content, bounded, source untouched | done | `crates/formats/src/lib.rs:open`, `read`, `MAX_BYTES` |
| Compatibility report on read (approximated / missing) | done | `model.rs:Report`, `Issue`; review pane in `app/src/main.ts` |
| Three handling levels | done for gpif; gp5 is normal or refused | `model.rs:Level`, `gpif.rs` damaged bars, `tests/recovery_open.rs` |
| Dirty tracking, unsaved guard | done | `app/src/save.ts:isDirty`, `open.ts:guard`, window close guard |
| Atomic write | done | `fsio.rs:write_atomic`, `transaction.rs:commit` |
| `.score` container | done | `native.rs` (pack, unpack, save_score, write_doc) |
| Adapter capability profiles | done | `profile.rs` |
| Save / Save As / Save a Copy, source profile | done | `app/src/savefile.ts`, `save.ts` |
| Loss analysis before write | done | `app/src/loss.ts`, `lossdialog.ts` |
| Opaque round trip | done | `app/src/opaque.ts`, `native.rs` |
| Native working copies, recovery, quota | done as policy and stores, quota and working copies not wired to the app | `workcopy.rs`, `quota.rs`, `recovery.rs`, `recoverysession.ts` |
| Application lock, external-change guard | done | `lock.rs`, `savefile.ts:checkExternal` |
| Versioning, detach, remote | done as storage and policy; no app flow yet | `history.rs`, `gitpack.rs`, `detach.rs`, `remote.rs`, `examples/history_proto.rs` |
| Projects, catalog, `.scorep` | delegated | plan for spec 009 |
| Closure review, external writers | delegated | plan for spec 008 (`transaction.rs:Writer` is the hook) |

---

### Task 1: Content-detected, bounded, read-only open
**Evidence:** `crates/formats/src/lib.rs:open`, `MAX_BYTES`, `zip_score`; `crates/formats/tests/robustness.rs:rejects_unknown_content`, `damaged_samples_never_panic`; `app/src-tauri/src/lib.rs:read`, commit a00cda8 (adapters), ca054a5 (open UI)
**Files:** Modify `crates/formats/src/lib.rs`; Test `crates/formats/tests/robustness.rs`
**Interfaces:** Produces `pub fn open(bytes: &[u8]) -> Result<Opened>`, `pub const MAX_BYTES: u64 = 64 * 1024 * 1024`.
- [x] **Step 1: Write the failing test** (`rejects_unknown_content`: empty, truncated and garbage inputs are `Err`)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `open` with signature detection for `.gp`, `.gpx`, `.gp5`**
- [x] **Step 4: Run test to verify it passes** (`cargo test` in `crates/formats`)
- [x] **Step 5: Commit** (a00cda8)

### Task 2: Compatibility report on read
**Evidence:** `crates/formats/src/model.rs:Report`, `Issue`, `Opened.issues`; `app/src/open.ts:Opened`, `load`; `app/src/main.ts` review pane (`data-issue` navigation), commit a00cda8, ca054a5
**Files:** Modify `crates/formats/src/model.rs`, `app/src/main.ts`
**Interfaces:** Produces `Issue { level: "approx" | "missing"; what; count; at: [track, bar][] }`. Task 10 extends this vocabulary to the six spec categories.
- [x] **Step 1: Write the failing test** (report groups repeated findings, caps `at` at 100)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `Report::approx / missing / finish`**
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (a00cda8, ca054a5)

### Task 3: Dirty flag and unsaved-changes guard on open
**Evidence:** `app/src/state.ts:edit` (`st.dirty = true`), `app/src/open.ts:guard`, `confirmDialog`, commit ca054a5. Partial: the guard text still says Sashimi cannot save, there is no window-close guard, and `dirty` is a one-way boolean; both are fixed in Task 9.
**Files:** Modify `app/src/open.ts`
**Interfaces:** Produces `st.dirty: boolean`, `guard(what, go)`.
- [x] **Step 1: Write the failing test** (opening while dirty asks first)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `guard`**
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (ca054a5)

### Task 4: Atomic, verified, fingerprint-checked file replacement
**Evidence (delivered part):** `app/src-tauri/src/lib.rs:library_save` writes a temp file, `sync_all`, renames, removes the temp on failure (ca054a5). That is for `library.json` only, with no verification and no destination check.
**Evidence:** commit b566dd5
**Files:** Create `crates/formats/src/fsio.rs`; Modify `crates/formats/src/lib.rs` (`pub mod fsio;`), `crates/formats/Cargo.toml` (`sha2`); Test `crates/formats/tests/fsio.rs`
**Interfaces:** Produces
```rust
pub type Fingerprint = [u8; 32];
pub fn fingerprint(bytes: &[u8]) -> Fingerprint;                       // sha256
pub fn file_fingerprint(path: &Path) -> io::Result<Option<Fingerprint>>; // None when absent
pub enum WriteError { Verify(String), DestinationChanged, Io(io::Error) }
pub fn write_atomic(dest: &Path, bytes: &[u8], expected: Option<Fingerprint>,
                    verify: &dyn Fn(&[u8]) -> Result<(), String>) -> Result<Fingerprint, WriteError>;
```
- [x] **Step 1 (library part, delivered): library file replaced in one step** (ca054a5)
- [x] **Step 2: Write the failing tests** in `tests/fsio.rs`: `write_atomic_replaces_content_and_returns_fingerprint`; `write_atomic_failure_leaves_original` (verify closure returns Err, assert old bytes and no `*.tmp` left in the directory); `write_atomic_rejects_changed_destination` (`expected` differs from the on-disk fingerprint gives `DestinationChanged`, original untouched); `write_atomic_keeps_symlink_and_updates_target` (destination is a symlink, after write it is still a symlink and the target has the new bytes); `temp_is_created_beside_destination` (same directory, so rename never crosses a filesystem).
- [x] **Step 3: Run test to verify it fails** (`cargo test --test fsio`, expect: unresolved module `fsio`)
- [x] **Step 4: Implement `write_atomic` in `crates/formats/src/fsio.rs`**: resolve symlinks with `canonicalize` first, write temp beside the resolved destination, `sync_all`, re-read and run `verify`, compare `expected`, rename, fsync the directory, return the new fingerprint; remove the temp on every error path.
- [x] **Step 5: Run test to verify it passes** (`cargo test --test fsio`)
- [x] **Step 6: Commit** (`git add crates/formats`; `feat: atomic verified file replacement`)

### Task 5: Adapter capability profiles and format identity
**Evidence:** commit 6eeb3a4
**Files:** Create `crates/formats/src/profile.rs`; Modify `crates/formats/src/lib.rs`; Test `crates/formats/tests/profile.rs`
**Interfaces:** Consumes `open`. Produces
```rust
pub enum Family { Gp5, Gpx, Gp, Score }
pub struct FormatId { pub family: Family, pub version: String }
pub struct Capabilities { pub detect: bool, pub read: bool, pub preserve_unknown: bool,
    pub write_same: bool, pub write_other_version: bool, pub loss_analysis: bool, pub validate_by_reread: bool }
pub fn detect(bytes: &[u8]) -> Option<FormatId>;      // content first
pub fn capabilities(id: &FormatId) -> Capabilities;
```
- [x] **Step 1: Write the failing tests**: `detect_ignores_extension` (gp5 bytes are `Gp5` whatever the path); `existing_readers_are_read_only` (`capabilities` for Gp5, Gpx, Gp has `read && !write_same`); `score_declares_every_capability` (all seven `true`); `unknown_bytes_detect_none`.
- [x] **Step 2: Run test to verify it fails** (`cargo test --test profile`, unresolved import)
- [x] **Step 3: Implement `detect` and `capabilities` in `profile.rs`**, and make `open` call `detect` so there is one signature table. Writers from plan 008 flip `write_same` per family.
- [x] **Step 4: Run test to verify it passes** (also `cargo test` for the whole crate)
- [x] **Step 5: Commit** (`feat: declare adapter capability profiles`)

### Task 6: Native `.score` container (unversioned)
**Spec sections:** Direct file lifecycle; Optional versioning (unversioned document); Security and integrity.
**Evidence:** commit cdcaf10
**Files:** Create `crates/formats/src/native.rs`; Modify `crates/formats/src/lib.rs`, `crates/formats/src/profile.rs` (`Score` signature); Test `crates/formats/tests/native.rs`
**Interfaces:** Consumes `fsio::fingerprint`. Produces
```rust
pub const MAX_ENTRIES: usize = 64;           // archive entries
pub const MAX_JSON_DEPTH: usize = 128;
pub struct NativeDoc { pub id: String, pub schema: u32, pub current: String, // canonical JSON of the song
                       pub opaque: Vec<OpaqueEntry>, pub extra: BTreeMap<String, Vec<u8>> }
pub fn pack(doc: &NativeDoc) -> Result<Vec<u8>>;     // deterministic: same doc, same bytes
pub fn unpack(bytes: &[u8]) -> Result<NativeDoc>;    // bounded, validating
```
The container is a zip with entries `meta.json` (`id`, `schema`), `current.json` (stored, not deflated, so the current state is directly readable) and `opaque.json`. History entries are added by Task 20; the exact container is provisional until that prototype reports.
- [x] **Step 1: Write the failing tests**: `pack_is_deterministic`; `unpack_roundtrips_invalid_provisional_state` (a song whose bar holds more beats than its time signature allows survives byte-identical, per Spec 001); `unpack_rejects_path_traversal` (entry `../evil`, absolute path, and symlink entry give `Err`); `unpack_rejects_expansion_bomb` (declared size above `MAX_BYTES` gives `Err` without allocating it); `unpack_rejects_duplicate_entries_and_too_many_entries`; `unpack_rejects_deep_json` (nesting above `MAX_JSON_DEPTH`); `unpack_rejects_unknown_schema_with_message`.
- [x] **Step 2: Run test to verify it fails** (`cargo test --test native`)
- [x] **Step 3: Implement `pack` and `unpack` in `native.rs`**: sorted entry order, fixed timestamps, `take(MAX_BYTES + 1)` reads like `zip_score`, entry-name allow-list (`meta.json`, `current.json`, `opaque.json`), never extract to disk.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (`feat: native score container with bounded unpack`)

### Task 7: TypeScript score serialization and open of `.score`
**Evidence:** commit a89c9c6
**Files:** Create `app/src/score.ts`; Modify `app/src/open.ts` (`Opened` gains `source`), `app/src-tauri/src/lib.rs` (`read` dispatches on `detect`; `Opened` carries `path`, `fingerprint`, `identity`); Test `app/src/score.test.ts`
**Interfaces:** Consumes `Song` (`model.ts`), `native::unpack`. Produces
```ts
export interface SourceProfile { path: string; format: string; version: string; fingerprint: string; identity: string | null; readOnly: boolean }
export function serializeScore(song: Song): string;      // canonical: sorted keys, undefined dropped
export function parseScore(text: string): Song;          // throws a user-readable Error on bad schema
```
- [x] **Step 1: Write the failing tests**: `serialize_is_canonical` (key order does not change output); `roundtrip_preserves_every_note_and_beat_field` (iterates `keyof Note`, `keyof Beat` as `snapshot.ts` does, so a new field cannot be forgotten); `roundtrip_preserves_links_and_sections` (`Bar.link`, `section`); `parse_rejects_wrong_shape_with_message`.
- [x] **Step 2: Run test to verify it fails** (`pnpm --dir app test -- score`)
- [x] **Step 3: Implement `serializeScore`, `parseScore` in `app/src/score.ts`** and extend `read` in `lib.rs` to return `SourceProfile` fields (`fingerprint` hex from `fsio`, `readOnly` from `capabilities(...).write_same`, so Task 8 can route Save).
- [x] **Step 4: Run test to verify it passes** (`pnpm --dir app test`, `pnpm --dir app exec tsc --noEmit`)
- [x] **Step 5: Commit** (`feat: open native score files with a source profile`)

### Task 8: Save routing (Save, Save As, Save a Copy) as a pure planner
**Spec sections:** Direct file lifecycle; Adapter capability profiles.
**Evidence:** commit caf5cc9
**Files:** Create `app/src/save.ts`; Test `app/src/save.test.ts`
**Interfaces:** Consumes `SourceProfile`, `Capabilities` (TS mirror from Task 5). Produces
```ts
export type SaveOp = "save" | "saveAs" | "saveCopy";
export type SavePlan =
  | { kind: "write"; target: "source" }
  | { kind: "chooseTarget"; offer: ("score" | string)[] }   // read-only source or untitled
  | { kind: "reviewLoss" }                                   // first lossy write this session
  | { kind: "suspended"; reason: "externalChange" | "lockedReadOnly" | "recovery" };
export interface SessionFlags { lossAccepted: boolean; externalChanged: boolean; lockedReadOnly: boolean; recoveryLevel: boolean }
export function planSave(op: SaveOp, file: SourceProfile | null, caps: Capabilities, lossy: boolean, s: SessionFlags): SavePlan;
export function activeAfter(op: SaveOp, file: SourceProfile | null, written: SourceProfile): SourceProfile | null;
```
- [x] **Step 1: Write the failing tests**: `read_only_source_first_save_becomes_choose_target` (offers `score`, never `target: "source"`); `untitled_save_chooses_target`; `save_writes_associated_format_when_writer_exists`; `first_lossy_save_requires_review`; `later_lossy_saves_after_acceptance_are_direct`; `save_as_activates_written_profile`; `save_copy_keeps_active_document` (`activeAfter("saveCopy", f, w) === f`); `external_change_suspends_save`; `recovery_level_document_can_only_save_as`.
- [x] **Step 2: Run test to verify it fails** (`pnpm --dir app test -- save`)
- [x] **Step 3: Implement `planSave` and `activeAfter` in `app/src/save.ts`** (pure, no DOM, no invoke).
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (`feat: plan save routing from capabilities`)

### Task 9: Wire Save, Save As, Save a Copy to native files; honest dirty state
**Spec sections:** Direct file lifecycle (Save As verifies before becoming active; failed write leaves previous file intact).
**Evidence:** commit b1b0791
**Files:** Modify `app/src-tauri/src/lib.rs` (commands `save_score`, `choose_save_path`), `app/src/commands.ts` (remove `soon: IMPORT` from `save`, `saveAs`; add `saveCopy`), `app/src/state.ts` (`savedSnap`, `isDirty`), `app/src/open.ts` (`guard` text, window close guard), `app/src/save.ts`; Test `app/src/save.test.ts`
**Interfaces:** Consumes `planSave`, `serializeScore`, `native::pack`, `fsio::write_atomic`. Produces
```rust
#[tauri::command(async)] fn save_score(path: PathBuf, identity: Option<String>, current: String,
    expected: Option<String>) -> Result<SavedFile, String>;   // SavedFile { fingerprint, path }
```
```ts
export function ensureExtension(name: string, ext?: string): string;       // default ".score"
export function isDirty(song: Song, saved: Song | null): boolean;          // compares snapshot references
export async function runSave(op: SaveOp): Promise<void>;
```
- [x] **Step 1: Write the failing tests**: `ensure_extension_appends_when_missing`; `ensure_extension_accepts_uppercase_score` (`"A.SCORE"` is kept); `ensure_extension_handles_spaces_and_non_ascii` (`"Così com'è"` becomes `"Così com'è.score"`); `dirty_is_false_after_undo_to_saved_snapshot` (edit, save, edit, undo: `isDirty` is false, using `snapshot()` reference equality); `dirty_is_true_after_new_edit_following_save`.
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `ensureExtension`, `isDirty`, `runSave`; add `save_score` in `lib.rs`** (pack, `write_atomic` with `expected` fingerprint, verify closure calls `native::unpack` and compares `current`); on success set `st.file` to the written `SourceProfile` only for Save and Save As and record `savedSnap`; replace `st.dirty` writes with `isDirty`; `guard` text offers Save; register a window-close confirmation using the same guard.
- [x] **Step 4: Run test to verify it passes** (`pnpm --dir app test`, `tsc --noEmit`, `cargo test` in `app/src-tauri` if tests exist there, else `cargo check`). Manual Playwright/Tauri check: edit, Ctrl+S, close and reopen; the title dot disappears after save and returns after the next edit.
- [x] **Step 5: Commit** (`feat: save and save as native score files`)

### Task 10: Write-side loss analysis
**Spec sections:** Loss analysis; Conservative round trip (category vocabulary).
**Evidence:** commit cc8f2d0
**Files:** Create `app/src/loss.ts`; Modify `app/src/state.ts` (`Issue.level` widened); Test `app/src/loss.test.ts`
**Interfaces:** Consumes `Song`, `Note`, `Beat`, `Track` (`model.ts`). Produces
```ts
export type Category = "preserved" | "reinterpreted" | "invalidated" | "approximated" | "omitted" | "lost";
export interface TargetSupport { id: string; notes: Set<keyof Note>; beats: Set<keyof Beat>; bars: Set<keyof Bar>; maxStrings: number; maxTracks: number }
export interface LossEntry { category: Category; feature: string; section: string | null; group: string | null; track: number; bar: number; count: number }
export interface LossReport { entries: LossEntry[]; byFeature(): Map<string, LossEntry[]>; bySection(): Map<string, LossEntry[]>; lossy: boolean }
export function analyzeLoss(song: Song, target: TargetSupport): LossReport;
```
Does not mutate `song` (compiled over a read, not a write; real writers from plan 008 feed the same report type from their re-read comparison).
- [x] **Step 1: Write the failing tests**: `lossless_when_target_supports_everything` (`lossy === false`); `unsupported_note_effect_is_omitted_and_located` (bend on track 1, bar 3 gives entry `{category:"omitted", feature:"bend", track:1, bar:3}`); `groups_by_section_and_feature`; `link_group_carried_into_entries` (`Bar.link` becomes `group`); `extra_strings_are_lost`; `analyze_does_not_mutate_song` (snapshot reference unchanged); `every_note_field_is_classified` (iterates `keyof Note`, so adding a field fails until it is mapped).
- [x] **Step 2: Run test to verify it fails** (`pnpm --dir app test -- loss`)
- [x] **Step 3: Implement `analyzeLoss` in `app/src/loss.ts`**.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (`feat: semantic loss analysis by object and feature`)

### Task 11: Loss review dialog
**Evidence:** commit b488c25
**Files:** Modify `app/src/dialogs.ts` (or create `app/src/lossdialog.ts`), `app/src/main.ts`, `app/src/save.ts` (`lossAccepted` flag); Test `app/src/lossdialog.test.ts` for the pure part
**Interfaces:** Consumes `LossReport`, `planSave`. Produces
```ts
export type LossChoice = "cancel" | "accept" | "saveNative";
export function lossRows(r: LossReport): { label: string; where: string; category: Category; goto: [track: number, bar: number] }[];
export function reviewLoss(r: LossReport): Promise<LossChoice>;
```
- [x] **Step 1: Write the failing tests**: `rows_are_navigable_to_first_occurrence`; `rows_sorted_lost_before_approximated`; `accept_sets_session_flag_so_next_save_is_direct`.
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `lossRows`, `reviewLoss`** reusing the `data-issue` jump from the review pane; `saveNative` runs `runSave("saveAs")` with target `score`.
- [x] **Step 4: Run test to verify it passes**; Playwright step: open a gp5 with a bend, Save, expect the dialog listing "bend" with a bar link, click Annulla and check the source file is byte-identical.
- [x] **Step 5: Commit** (`feat: review semantic loss before a lossy save`)

### Task 12: Opaque round-trip data
**Spec sections:** Conservative round trip.
**Evidence:** commit 763c51e
**Files:** Create `app/src/opaque.ts`; Modify `app/src/model.ts` (`Song.opaque?: OpaqueBlock[]`), `app/src/snapshot.ts`, `app/src/state.ts:edit`; Test `app/src/opaque.test.ts`
**Interfaces:** Produces
```ts
export interface OpaqueBlock { source: string; track: number; bar: number; barHash: string; payload: string; valid: boolean }
export function attachOpaque(song: Song, blocks: Omit<OpaqueBlock, "barHash" | "valid">[]): void;
export function revalidate(song: Song): number;                  // marks stale blocks invalid, returns count
export function emit(song: Song, target: FormatId): OpaqueBlock[]; // same family and compatible version only
```
Prototype has no stable musical identities (Spec 001), so blocks are anchored by `(track, bar)` plus a content hash of that bar at import; move to identity anchors when the Rust core exists.
- [x] **Step 1: Write the failing tests**: `unchanged_bar_keeps_block_valid`; `editing_the_bar_invalidates_block_not_neighbours`; `emit_same_family_returns_valid_blocks_unchanged`; `emit_other_family_returns_empty` (no mapping defined); `invalid_blocks_are_never_emitted`; `deleting_a_bar_invalidates_and_reindexes`; `snapshot_roundtrip_keeps_opaque`.
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement the three functions** and call `revalidate` from `edit` after `tidyLinks`.
- [x] **Step 4: Run test to verify it passes** (also the existing snapshot undo path via `pnpm --dir app test`)
- [x] **Step 5: Commit** (`feat: keep opaque source data until an edit invalidates it`)

### Task 13: Native working copies for external files
**Spec sections:** Native working copies for external files.
**Evidence:** commit fc06016
**Files:** Create `crates/formats/src/workcopy.rs`; Test `crates/formats/tests/workcopy.rs`
**Interfaces:** Consumes `native::NativeDoc`, `fsio::Fingerprint`, `fsio::write_atomic`. Produces
```rust
pub struct Key { pub identity: Option<String>, pub path: PathBuf, pub source_fp: Fingerprint, pub source_rev: Option<String> }
pub enum Protection { Clean, Exclusive }                 // Exclusive: holds changes found nowhere else
pub struct Entry { pub key: Key, pub native_fp: Fingerprint, pub protection: Protection, pub size: u64, pub last_used: SystemTime }
pub enum Relation { Unchanged, NativeNewer, ExternalChanged, BothChanged }
pub struct Store { /* dir under app data, not cache */ }
impl Store { pub fn open(dir: &Path) -> io::Result<Store>;
  pub fn put(&self, key: &Key, doc: &NativeDoc, p: Protection) -> io::Result<()>;
  pub fn find(&self, identity: Option<&str>, path: &Path) -> Option<Entry>;
  pub fn relation(&self, e: &Entry, current_source_fp: Fingerprint) -> Relation;
  pub fn discard(&self, key: &Key, explicit_user_choice: bool) -> Result<(), String>;
  pub fn convert_to_score(&self, key: &Key, dest: &Path) -> Result<(), WriteError>; }
```
- [x] **Step 1: Write the failing tests**: `reopen_offers_native_state_when_source_unchanged` (`relation == NativeNewer`); `restarting_from_external_does_not_delete_entry`; `both_changed_is_never_resolved_silently` (`relation == BothChanged`, and `find` still returns the entry); `exclusive_entry_cannot_be_discarded_without_explicit_choice`; `find_prefers_identity_over_path` (file moved, same identity); `convert_to_score_writes_valid_container`.
- [x] **Step 2: Run test to verify it fails** (`cargo test --test workcopy`)
- [x] **Step 3: Implement `Store`** (one file per entry plus `index.json`, all writes via `write_atomic`).
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (`feat: native working copies for external files`)

### Task 14: Shared storage quota and cleanup policy
**Evidence:** commit 2072baa
**Files:** Create `crates/formats/src/quota.rs`; Test `crates/formats/tests/quota.rs`
**Interfaces:** Consumes `workcopy::Entry` (Task 13); Task 15 adapts its `Slot` to `Candidate`. Produces
```rust
pub const DEFAULT_QUOTA: u64 = 512 * 1024 * 1024;
pub const MIN_QUOTA: u64 = 128 * 1024 * 1024;
pub enum Unit { Mb, Gb }
pub fn parse_quota(value: f64, unit: Unit) -> Result<u64, String>;        // below 128 MB is Err
pub fn plan_eviction(entries: &[Candidate], quota: u64) -> Vec<EntryId>;  // oldest clean, regenerable, LRU first
pub fn usage_report(entries: &[Candidate]) -> Usage;                       // total and per category, size, last use, protection
```
- [x] **Step 1: Write the failing tests**: `default_is_512_mb`; `parse_quota_rejects_below_128_mb` (`parse_quota(127.0, Unit::Mb)` is Err; `0.125` Gb is accepted as exactly 128 MB); `evicts_oldest_clean_first`; `never_evicts_exclusive_unsynchronized_or_active_recovery_states` (quota exceeded temporarily, empty plan); `evicts_regenerable_before_clean_non_regenerable`; `usage_report_sums_by_category`.
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement the four items in `quota.rs`**
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (`feat: quota and eviction policy for application storage`)

### Task 15: Crash recovery states
**Spec sections:** Recovery.
**Evidence:** commit 7adb3ee
**Files:** Create `crates/formats/src/recovery.rs`, `app/src/recovery.ts`; Modify `app/src/state.ts` (hook after `edit`), `app/src/open.ts` (offer on open); Test `crates/formats/tests/recovery.rs`, `app/src/recovery.test.ts`
**Interfaces:** Consumes `fsio::write_atomic`, `native::pack`. Produces
```rust
pub struct Policy { pub interval_s: u64 /* 120 */, pub slots: usize /* 3 */, pub retention_days: u32 /* 30 */ }
pub struct Ring { /* per document key, in app data */ }
impl Ring { pub fn capture(&mut self, doc: &NativeDoc, now: SystemTime) -> io::Result<()>;   // rotates oldest out
  pub fn on_verified_save(&mut self); pub fn on_closure(&mut self);                           // delete only when both happened
  pub fn pending(&self, now: SystemTime) -> Vec<Slot>;                                         // abnormal termination leftovers
  pub fn purge_expired(&mut self, now: SystemTime) -> usize; }
```
```ts
export function shouldCapture(changedSince: number | null, lastCapture: number | null, now: number, intervalMs?: number): boolean; // default 120_000
```
- [x] **Step 1: Write the failing tests**: Rust `keeps_three_rotating_states` (fourth capture drops the oldest); `entries_survive_until_closure_after_clean_save` (save alone keeps them, save plus closure deletes them); `leftovers_are_offered_on_reopen`; `purge_after_30_days_only`; `recovery_is_never_a_revision` (no entry appears in any history listing, trivial until Task 20, asserted on the `Ring` API surface); TS `captures_only_after_two_minutes_of_changed_work` (`shouldCapture(0, null, 119_999)` false, `120_000` true); `no_capture_without_changes`; `no_second_capture_inside_interval`.
- [x] **Step 2: Run test to verify it fails** (`cargo test --test recovery`; `pnpm --dir app test -- recovery`)
- [x] **Step 3: Implement `Ring`, `Policy::default`, `shouldCapture`**; a recovered document is opened with a "recovered" flag consumed by Task 18 (`Kind::Recovered`).
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (`feat: rotating crash recovery in application state`)

### Task 16: Application lock and external-change guard
**Spec sections:** Remote behavior (last paragraph); Native working copies (external source changes).
**Evidence:** commit 9ec2416
**Files:** Create `crates/formats/src/lock.rs`; Modify `app/src-tauri/src/lib.rs`, `app/src/save.ts` (feeds `SessionFlags`); Test `crates/formats/tests/lock.rs`, `app/src/save.test.ts`
**Interfaces:** Produces
```rust
pub enum Access { ReadWrite(Lock), ReadOnly { holder_pid: u32 } }
pub fn acquire(score: &Path, lock_dir: &Path) -> io::Result<Access>;   // Lock releases on Drop; stale lock of a dead pid is taken over
pub fn changed_on_disk(path: &Path, known: Fingerprint) -> io::Result<bool>;
```
- [x] **Step 1: Write the failing tests**: `second_opener_is_read_only`; `lock_released_on_drop`; `stale_lock_of_dead_process_is_taken_over`; `changed_on_disk_detects_foreign_write`; TS `external_change_offers_compare_merge_copy_or_reject` (planner yields `suspended` and the dialog option list has exactly those four choices).
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `acquire`, `changed_on_disk`**; the frontend polls `changed_on_disk` on window focus and before every save.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (`feat: single-writer lock and external change detection`)

### Task 17: Recovery-mode opening (second handling level)
**Spec sections:** Imperfect and damaged inputs. Delivered part: refused level and unsupported-construct reporting (Task 1, 2, `Song::validate`).
**Evidence:** commit 5ea1dae
**Files:** Modify `crates/formats/src/model.rs` (`Opened.level`, `Opened.damaged`), `crates/formats/src/gpif.rs`, `crates/formats/src/gp5.rs`, `app/src/open.ts`; Test `crates/formats/tests/recovery_open.rs`
**Interfaces:** Produces
```rust
pub enum Level { Normal, Recovery, Refused }
// Opened { ..., level: Level, damaged: Vec<[usize; 2]> /* [track, bar] */ }
```
- [x] **Step 1: Write the failing tests**: `bounded_damage_opens_in_recovery_level` (inline gpif XML with one bar referencing a missing voice: `level == Recovery`, `damaged == [[0, 1]]`); `recovery_never_invents_notes` (damaged bar has zero beats, other bars equal the undamaged parse); `unsafe_timing_is_refused` (invalid time signature stays `Err`); `recovery_document_plans_save_as_only` (TS, with Task 8).
- [x] **Step 2: Run test to verify it fails** (`cargo test --test recovery_open`)
- [x] **Step 3: Implement the level plumbing**: parsers report a damaged region instead of aborting only when the bar count and timing remain established; `load` sets `recoveryLevel` and shows the damaged bars in the review pane.
- [x] **Step 4: Run test to verify it passes** (`cargo test`, `robustness.rs` still never panics)
- [x] **Step 5: Commit** (`feat: open locally damaged files in recovery mode`)

### Task 18: Revision policy (pure rules)
**Spec sections:** Optional versioning.
**Evidence:** commit 76f1b57
**Files:** Create `crates/formats/src/history.rs`; Test `crates/formats/tests/history.rs`
**Interfaces:** Produces
```rust
pub struct Revision { pub id: String, pub state_hash: Fingerprint, pub kind: Kind, pub synced: bool, pub offline_pinned: bool }
pub enum Kind { Automatic, Named, Safety, Recovered }
pub struct Window { pub preceding_synchronized: usize /* 4 */ }
pub fn on_clean_close(head: Option<&Revision>, state: Fingerprint, changed: bool) -> Option<Kind>;
pub fn safety_required(op: Op) -> bool;                                 // Op::{ApplyRemote, Restore, Convert, ReplaceSubstantial}
pub fn is_synchronized(commit: &str, remote_ref_target: Option<&str>) -> bool;
pub fn retained(revs: &[Revision], w: &Window, has_remote: bool, tips_and_merge: &[String]) -> BTreeSet<String>;
```
- [x] **Step 1: Write the failing tests**: `clean_close_creates_one_automatic_revision_for_many_saves`; `unchanged_composition_creates_none`; `identical_state_never_duplicates`; `safety_revision_before_remote_apply_restore_convert`; `recovered_revision_is_marked_recovered`; `fetch_or_unconfirmed_push_is_not_synchronized` (`is_synchronized("a", None)`, `is_synchronized("a", Some("b"))` false; equal ids true); `window_keeps_current_plus_four_preceding_synchronized`; `unpushed_branch_tips_and_merge_data_always_retained`; `named_revision_without_remote_retained`; `synced_named_may_be_remote_only_when_remote_exists`; `offline_pinned_always_retained`.
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement the five items in `history.rs`**
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (`feat: revision creation and retention rules`)

### Task 19: Storage prototype for the packed shallow history
**Spec sections:** Remaining decisions; Optional versioning (container). The spec requires this evidence before container mechanics are fixed.
**Evidence:** commit e6b6c4a
**Files:** Create `crates/formats/examples/history_proto.rs`; Test: the example asserts its own budgets and prints a table
**Interfaces:** Consumes `native::pack`, `history::retained`. Produces measured numbers: `.score` size after 200 synthetic edits with window 4 + current, save latency p95, repack-after-push size, corrupt-object rejection.
- [x] **Step 1: Write the failing test**: `cargo run --release --example history_proto` exits non-zero because the example does not exist; budgets coded as `const MAX_SIZE: u64 = 2 * 1024 * 1024` (assumption for "well below several megabytes", to be confirmed) and `const MAX_SAVE_MS: u128 = 200` (assumption).
- [x] **Step 2: Run to verify it fails**
- [x] **Step 3: Implement the prototype**: build a packed shallow repository without executing hooks, config or filters; compare candidates (embedded pack stored versus deflated inside the zip); the output decides whether `native.rs` gains a `history/` entry.
- [x] **Step 4: Run to verify budgets hold; record the numbers and chosen layout in the commit message** and update `native.rs` docs.
- [x] **Step 5: Commit** (`feat: history storage prototype with measured budgets`)

### Task 20: Versioned `.score` and history embedding
**Evidence:** commit fcc5b87
**Files:** Modify `crates/formats/src/native.rs`, `crates/formats/src/history.rs`; Test `crates/formats/tests/native_history.rs`
**Interfaces:** Consumes Task 19 decision, `retained`. Produces `NativeDoc.history: Option<History>` with `pub fn commit(&mut self, state: Fingerprint, kind: Kind) -> RevisionId`, `pub fn compact(&mut self, w: &Window)`.
- [x] **Step 1: Write the failing tests**: `unversioned_document_has_no_history_entry`; `versioned_stays_versioned_on_ordinary_save`; `compact_never_drops_unpushed_work_even_above_size_target`; `corrupt_object_graph_rejected`; `embedded_hooks_and_config_are_ignored` (a fixture with `hooks/` and `config` containing `core.fsmonitor`: unpack succeeds, nothing executed, entries not extracted).
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement history embedding in `native.rs`**
- [x] **Step 4: Run test to verify it passes** (`cargo test`)
- [x] **Step 5: Commit** (`feat: versioned score documents with bounded history`)

### Task 21: Detach and owner deletion of version history
**Spec sections:** Detaching and deleting version history.
**Evidence:** commit c780815
**Files:** Create `crates/formats/src/detach.rs`; Test `crates/formats/tests/detach.rs`
**Interfaces:** Produces
```rust
pub fn detach_local(doc: &NativeDoc, backup: Option<&Path>) -> Result<NativeDoc, String>;      // new identity, no history, no remote
pub fn owner_delete(doc: &NativeDoc, remote: &mut dyn Remote, backup: &Path) -> Result<NativeDoc, String>;
```
- [x] **Step 1: Write the failing tests**: `detach_assigns_new_identity_and_keeps_current_state`; `detach_does_not_touch_remote_or_others` (mock `Remote` records zero calls); `owner_delete_removes_remote_revokes_access_then_unversions` (call order asserted); `backup_is_written_before_destruction`; `failure_midway_leaves_original_document` (mock fails at revoke, file unchanged); `reenabling_versioning_starts_unrelated_history` (new root id differs).
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement both functions** over `write_atomic`; the confirmation text states already downloaded copies cannot be recalled.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (`feat: detach and delete document history atomically`)

### Task 22: Remote policy and automatic fetch
**Spec sections:** Remote behavior. Provider guided connections, invitations and collaborator permissions need a provider decision and are left to plan 005.
**Evidence:** commit b9f4239
**Files:** Create `crates/formats/src/remote.rs`; Test `crates/formats/tests/remote.rs`
**Interfaces:** Produces
```rust
pub enum Visibility { Private }                       // no Public variant exists
pub struct RemoteConfig { pub url: String, pub visibility: Visibility, pub credential: CredentialRef } // CredentialRef { service, account }
pub enum FetchTrigger { Open, Periodic, Reconnect, BeforePush, Explicit }
pub struct Incoming { pub authors: Vec<String>, pub revisions: Vec<String>, pub areas: Vec<[usize; 2]> }
pub trait Remote { fn fetch(&mut self) -> io::Result<Incoming>; fn resolve_ref(&self, name: &str) -> io::Result<Option<String>>; }
pub fn fetch(doc: &NativeDoc, r: &mut dyn Remote, why: FetchTrigger) -> io::Result<(Incoming, NativeDoc)>;
```
- [x] **Step 1: Write the failing tests**: `fetch_returns_incoming_and_leaves_document_equal` (returned doc `==` input doc); `config_serialization_has_no_secret_field` (serialized JSON keys are exactly `url`, `visibility`, `credential.service`, `credential.account`); `non_private_url_scheme_is_rejected` (`http://`, `file://` give Err); `all_five_triggers_are_accepted`; `push_counts_as_synchronized_only_when_ref_resolves_to_commit` (uses Task 18 `is_synchronized`); `apply_is_never_called_by_fetch`.
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `remote.rs`**; OS keyring access sits behind `CredentialRef` in the Tauri layer and is not exercised here.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (`feat: private remote policy and non-mutating fetch`)

### Task 23: Final-write transaction wiring for external writers
**Spec sections:** Direct file lifecycle; Adapter capability profiles (validate by re-reading). Consumes the writers delivered by plan 008.
**Evidence:** commit 1602dcd
**Files:** Modify `app/src-tauri/src/lib.rs` (`save_document` generalizing `save_score`), `app/src/save.ts`; Test `crates/formats/tests/transaction.rs`
**Interfaces:** Consumes `write_atomic`, `Capabilities`, `LossReport`. Produces `pub trait Writer { fn serialize(&self, song: &Song) -> Result<Vec<u8>>; fn reread(&self, bytes: &[u8]) -> Result<Song>; }` and `pub fn commit(w: &dyn Writer, song: &Song, dest: &Path, expected: Option<Fingerprint>) -> Result<Fingerprint, WriteError>`.
- [x] **Step 1: Write the failing tests**: `reread_mismatch_aborts_and_keeps_destination`; `source_fingerprint_changed_during_transaction_is_not_overwritten`; `success_returns_fingerprint_of_final_destination`.
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `commit`** using a fake `Writer` in tests; real gp writers register through the same trait in plan 008.
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (`feat: verified write transaction for all writers`)
