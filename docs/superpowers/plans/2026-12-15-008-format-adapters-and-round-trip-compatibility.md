# Format Adapters and Round-Trip Compatibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the read-only prototype adapters into the spec's shared pipeline: detect, read, write through a verified transaction, report semantic loss, and keep an external-target session without losing native-only work.
**Architecture:** Rust (`crates/formats`) owns detection, adapters, the interchange document, the write transaction and re-read verification. Pure TypeScript modules in `app/src` own the semantic loss comparison, the direct-save session state machine, markers, close check and target chooser, so Vitest can test them without the UI. Tauri commands in `app/src-tauri/src/lib.rs` join the two.
**Tech Stack:** Rust 2024 (`roxmltree`, `zip`, `serde`, add `sha2`), Tauri 2, vanilla TypeScript, Vitest (`pnpm --dir app test`), `cargo test` in `crates/formats`.
**Spec:** docs/specs/008-format-adapters-and-round-trip-compatibility.md

## Global Constraints

- Opening uses ordinary Open; no Import command (Goals). Content signatures before extensions; an extension may guide but never override contradictory content (Format detection).
- Detection performs bounded reads and never expands an archive fully (Format detection).
- Capability levels are independent: detect, read, read in recovery, preserve unknown, write same version, write another version, loss analysis, validate by re-reading, validate with an independent parser, validate in the original target application (Supported capability levels).
- Certainty classes: exact, interpreted, approximated, unknown, damaged, inferred (Provenance-bearing interchange model).
- Opening is Normal, Recovery (read-only until saved under a new supported target) or Refused; Sashimi never invents missing notes, durations, structure or intent (Normal, recovery, and refused opening).
- A recognized future version opens only after bounded analysis, permits only Save As or Save a Copy, and is never overwritten (same section).
- The source is never rewritten by opening; an adapter crash or timeout creates no partial document (Read pipeline).
- No "never show again" state may suppress any loss or approximation (Imported approximations and unknown data).
- Ordinary Save targets the opened format and version when a verified writer exists; lossless candidates write without a decision; the first material incompatibility opens the semantic loss comparison; read-only source makes first Save become Save As; experimental writers are never selected implicitly (Direct external editing and Save).
- After the first accepted lossy save: no more blocking loss questions that session; new incompatibilities are marked and added to the final report without interrupting composition (same section).
- Before the first accepted lossy save nothing is grayed or marked (Session-only compatibility markers).
- Final consolidation runs only when the tab closes or the application closes; never on opening another document, switching tabs, saving, comparing or navigating. Options: Save As `.score`, return, close and explicitly discard (Closing a rich external session).
- Save As makes the target active after verification; Save a Copy leaves target, tab and session unchanged and requires acceptance of its own current comparison on every invocation with material losses; Export is only PDF, image, MIDI, audio (Save As and Save a Copy).
- Target chooser: stable order by format family then descending version; least destructive suitable destination gets Recommended; read-only versions never appear as writable (same section).
- Write transaction has nine stages: freeze, convert, serialize to private temporary, re-read with a fresh adapter, validate, compare, obtain decision, atomic replace, verify fingerprint; failure leaves the previous destination intact; an externally changed target is never overwritten silently (Write transaction and verification).
- Opaque payloads attach to stable identities with validity conditions; edits invalidate only payloads whose conditions fail; cross-family writes never copy opaque payloads without a declared mapping (Conservative round trip).
- `.score` does not contain the complete original by default; archival is explicit and shows the exact size increase; large audio or attachments are not silently embedded (Source retention).
- Experimental writers hidden by default, need a deliberate advanced preference, never implicit or Recommended; external adapters run out of process with no network, credentials or unrelated-file access, stay experimental until certified; unsigned only in developer mode; incompatible adapters are disabled without blocking startup (Official, experimental, and external adapters; Adapter permissions and isolation).
- Resource ceilings: wall time, memory, output size, archive expansion, entity count, recursion, diagnostic volume (Adapter permissions and isolation).
- A writer is not advertised as writable merely because a serializer exists; certification needs evidence (Certification policy).
- Cache keys include source fingerprint, adapter identity/version, interchange schema, conversion options; a hit revalidates the fingerprint; cancellation leaves no destination change (Performance and caching).
- Every compatibility state has text and accessible names, not color alone; reports, chooser, filters, navigation are keyboard operable (Accessibility).
- Modal interaction only for: ambiguity, fundamental recovery decisions, first lossy external-save choice, explicit experimental activation, final consolidation (same section).

## Review Focus

1. A lossless save must not open the blocking dialog because of equivalent serialization (note order within a beat, key order): pinned in Task 11 (`equivalent_serialization_is_not_a_loss`).
2. Save a Copy right after an accepted lossy Save must still demand acceptance: pinned in Task 14 (`save_copy_never_inherits_acceptance`).
3. Destination edited by another program between candidate and replace must not be overwritten: pinned in Task 12 (`commit_refuses_changed_destination`).
4. Extension says one format, content says another: pinned in Task 4 (`extension_never_overrides_content`).
5. Zip bomb that stays under the 64 MiB entry cap but expands 1000x: pinned in Task 5 (`rejects_expansion_ratio_bomb`).

## Status

| Spec requirement area | Status | Evidence |
| --- | --- | --- |
| Content-first detection of three read formats | done | `crates/formats/src/lib.rs:open`, test `rejects_unknown_content` |
| Ranked candidates, ambiguity, encrypted reports | partial | `profile.rs:detect` returns one `FormatId` from a signature table; no evidence, ranking, ambiguity or encrypted-zip report |
| Size and DTD bounds, structural validation | partial | `MAX_BYTES`, `ParsingOptions { allow_dtd: false, nodes_limit }`, `Song::validate`; no expansion ratio, entity, diagnostic or time ceilings |
| Fuzz robustness (never panic) | done | `crates/formats/tests/robustness.rs:damaged_samples_never_panic` (private samples only) |
| Report of approximations | partial | `model.rs:Report`, `Issue`; no certainty classes, no provenance, no adapter id/version, no fingerprint |
| Review panel and tab indicator | partial | `app/src/main.ts` review tab (`data-issue`), `doc` badge "N avvisi"; no impact classes, no score indicator |
| Recovery mode / future versions | partial | `model.rs:Level::Recovery`, `Opened.damaged`, `save.ts:SessionFlags.recoveryLevel` (save suspended, Save As allowed); unknown versions are still errors |
| Capability manifests | partial | `profile.rs:Capabilities`, `capabilities(id)` (booleans, no manifest, no schema range, no experimental flag) |
| Writers, write transaction, Save | partial | `transaction.rs:Writer`/`commit` and `fsio.rs:write_atomic` (single-phase verified write), `savefile.ts:runSave`, `save.ts:planSave`; no external writer, no two-phase candidate |
| Semantic loss comparison | partial | `loss.ts:analyzeLoss` (pre-write, from target support), `lossdialog.ts:reviewLoss`; no comparison of a re-read song against the complete one, no `material` |
| External-target session, markers, close check | partial | `savefile.ts:session` flags (`lossAccepted`); no verified-state, markers or consolidation check |
| Save As / Save a Copy chooser | partial | `save.ts:planSave` `chooseTarget` offer, command `saveCopy`; no ordering, recommendation or summaries |
| Opaque round trip | partial | `opaque.ts:attachOpaque/revalidate/emit`, `native.rs:OpaqueEntry`; the external readers (gp5, gpif) still discard unread data |
| Experimental/external adapters, isolation | not started | none |
| Cache, cancellation | not started | none |
| Certification, corpus | partial | `private/` ignored and used by `robustness.rs`; no manifest or hashes |
| `.score` retention policy | not started | depends on spec 003 container |

Dependencies outside this plan: spec 003 provides the `.score` container and recovery store (Tasks 16 and 22 call it through narrow interfaces); spec 005 owns the review UI that Task 11 feeds; plan 000 adds Vitest. Ambiguity: the spec requires "stable source-local identities" but `app/src/model.ts` has no ids; Task 18 adds `Bar.uid` as a stop-gap until spec 001's identity model lands.

## Reconciliation with plans 003 to 007

Plans 003 and 005 landed before this plan was executed and already deliver part of what Tasks 4, 7, 9, 11, 12, 14, 17, 18 and 23 describe. Rulings, in force for the whole plan:

- Task 4: `detect.rs` builds on the signature table of `profile.rs`; `profile::detect` keeps its signature (callers: `lib.rs:open`, `read`). `detect` adds evidence, ranking, ambiguity and the encrypted-zip report.
- Task 6: provenance rides on `Opened` and on `Loaded` (serialized as `provenance`); `Issue` gains `certainty` next to the existing `level`. The TS `Issue.level` vocabulary of plan 003 stays.
- Task 7: no `editsAllowed` guard. Spec 003 (Recovery level) and plan 003 keep a recovery document editable but savable only to a new file (`session.recoveryLevel`, `planSave` suspends Save). A cautiously recognized future version opens as `Level::Recovery` with a reason and the same save rule, which is what spec 008 requires (only Save As and Save a Copy). The task delivers the Rust side (future minor opens, timing 0/0 is refused) and the document-tab text.
- Task 9: the manifest registry is the single source of capabilities for external families; `profile::capabilities` stays as the boolean view over it.
- Task 11: `compareSongs` goes to a new `app/src/lossdiff.ts` and returns the existing `LossReport` type of `loss.ts` (six categories) with a `material` flag per entry, so `lossdialog.ts` and `savefile.ts` consume both producers. The plan's category names map as: deleted to omitted, flattened to reinterpreted, opaque to invalidated, validation to lost.
- Task 12: `transaction::commit` stays and keeps its tests. The task adds the two-phase form (`prepare` for stages 1 to 6, `commit_prepared` for 8 and 9); `commit` becomes `prepare` plus `commit_prepared`.
- Task 14: the policy functions extend `save.ts` (`planSave` already has `lossAccepted`); `savesession.ts` is not created. Adds `planCopy`, a verified state and the experimental-target rule.
- Task 18: the TS side already exists (`opaque.ts` anchored by track, bar and a bar hash; `Bar.id` exists now but the delivered hash anchor stays). The task delivers the gp5 capture of unread blocks, the re-emit in `Gp5Writer` and `provenanceLog`.
- Task 23: `runSave`, `planSave`, `saveCopy` and `lossdialog` exist; the task registers external targets (`targetFor`, `capsOf`) and adds the Tauri `write_candidate` and `commit_candidate`.
- Task 21: the `fixture::song` builder is created in Task 13 (its first consumer) and extended in Task 21.

### Task 1: Content-signature detection (three read formats)
**Evidence:** crates/formats/src/lib.rs:open, crates/formats/tests/robustness.rs:rejects_unknown_content, commit a00cda8
**Files:** Modify `crates/formats/src/lib.rs`; Test `crates/formats/tests/robustness.rs`
**Interfaces:** Produces `sashimi_formats::open(bytes: &[u8]) -> Result<Opened>`
- [x] **Step 1: Write the failing test** `rejects_unknown_content` for `b""`, `b"ciao"`, truncated `PK`, `BCFZ`, `BCFS`, wrong gp5 versions.
- [x] **Step 2: Run test to verify it fails** `cd crates/formats && cargo test rejects_unknown_content`
- [x] **Step 3: Implement `open` in `lib.rs`** (signatures `PK\x03\x04`, `BCFZ`/`BCFS`, `FICHIER GUITAR PRO ` at offset 1)
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (delivered)

### Task 2: Bounded read, structural validation, fuzz robustness
**Evidence:** crates/formats/src/lib.rs:MAX_BYTES and zip_score, gpx.rs:inflate, gpif.rs ParsingOptions, model.rs:Song::validate, tests/robustness.rs:damaged_samples_never_panic, commits a00cda8, 457e53c
**Files:** Modify `crates/formats/src/{lib,gpx,gpif,model}.rs`; Test `crates/formats/tests/robustness.rs`
**Interfaces:** Produces `MAX_BYTES: u64 = 64 MiB`, `Song::validate(&self) -> Result<()>`
- [x] **Step 1: Write the failing test** `damaged_samples_never_panic` (150 truncations and 150 four-byte corruptions per private sample, seeded xorshift).
- [x] **Step 2: Run test to verify it fails** `cd crates/formats && cargo test damaged_samples_never_panic`
- [x] **Step 3: Implement** size cap, `take(MAX_BYTES + 1)` on zip entry, gpx size check, `allow_dtd: false`, `nodes_limit: 5_000_000`, `validate` (time signature 1..=64 over power of two, string and fret ranges).
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** (delivered)

### Task 3: Approximation report and review panel
**Evidence:** crates/formats/src/model.rs:Report/Issue/Opened, app/src/main.ts review tab and `[data-issue]` click handler, app/src/open.ts:load (`st.file.issues`), commit ca054a5
**Files:** Modify `crates/formats/src/model.rs`, `app/src/main.ts`, `app/src/open.ts`
**Interfaces:** Produces `Issue { level: "approx"|"missing", what, count, at: [[track, bar]] }` (Rust and `S.Issue` in `app/src/state.ts`)
- [x] **Step 1: Write the failing test** (manual check at delivery: opening a sample lists issues, click moves the cursor to the next occurrence).
- [x] **Step 2: Run test to verify it fails** (n/a, manual)
- [x] **Step 3: Implement** `Report::approx/missing/finish` (first 100 positions per issue), review tab list, "N avvisi" badge on the document tab.
- [x] **Step 4: Run test to verify it passes** (manual)
- [x] **Step 5: Commit** (delivered)

### Task 4: Ranked detection with evidence, ambiguity and inaccessible content
**Evidence:** crates/formats/src/detect.rs:detect/with_adapters, crates/formats/tests/detect.rs, lib.rs:open refuses encrypted archives
**Files:** Create `crates/formats/src/detect.rs`; Modify `crates/formats/src/lib.rs` (`open` calls `detect`); Test `crates/formats/tests/detect.rs`
**Interfaces:** Consumes `open(bytes)`. Produces
`pub struct Candidate { adapter: &'static str, family: &'static str, version: String, confidence: u8, evidence: Vec<String> }`,
`pub enum Detection { Single(Candidate), Ambiguous(Vec<Candidate>), Inaccessible(String), Unknown }`,
`pub fn detect(bytes: &[u8], extension: Option<&str>) -> Detection`.
- [x] **Step 1: Write the failing test**
  `extension_never_overrides_content`: a gp5 byte string with extension `"gp"` returns `Single` with `family == "gp5"` and evidence mentioning the signature; the same bytes with extension `"gp5"` return the same candidate.
  `zip_without_score_is_unknown`: `PK\x03\x04` zip containing only `a.txt` returns `Unknown`.
  `encrypted_zip_is_inaccessible`: local header with general-purpose flag bit 0 set returns `Inaccessible`; `open` then errors without calling any parser.
  `future_gp5_version_is_candidate_with_low_confidence`: header `FICHIER GUITAR PRO v5.99` returns `Single` with `confidence < 50` and evidence "unknown minor version".
  `ambiguous_when_two_signatures_match`: fabricated polyglot (`BCFS` at 0 and gp5 header at 1 cannot both hold, so use a registered test adapter in `detect::with_adapters`) returns `Ambiguous` listing both, sorted by confidence descending.
- [x] **Step 2: Run test to verify it fails** `cd crates/formats && cargo test --test detect` fails to compile (`detect` missing).
- [x] **Step 3: Implement `pub fn detect` in `crates/formats/src/detect.rs`** reading at most the first 64 KiB plus the zip central directory entry names (never extracting); extension only adds an `"extension agrees"` evidence line or lowers nothing.
- [x] **Step 4: Run test to verify it passes** `cd crates/formats && cargo test --test detect`
- [x] **Step 5: Commit** `git add crates/formats && git commit -m "feat(formats): ranked detection with evidence"`

### Task 5: Resource ceilings
**Evidence:** crates/formats/src/limits.rs:Limits/Budget, lib.rs:open_with, model.rs:Report::finish_capped, crates/formats/tests/limits.rs
**Files:** Create `crates/formats/src/limits.rs`; Modify `lib.rs`, `gpx.rs`, `gpif.rs`, `gp5.rs`, `model.rs` (Report cap); Test `crates/formats/tests/limits.rs`
**Interfaces:** Consumes `MAX_BYTES`. Produces `pub struct Limits { max_bytes: u64, max_expansion_ratio: u32, max_entities: usize, max_diagnostics: usize, max_recursion: usize, deadline: std::time::Duration }` with `Limits::default()` (64 MiB, 100, 5_000_000, 500, 64, 30 s) and `pub fn open_with(bytes: &[u8], limits: &Limits) -> Result<Opened>`.
- [x] **Step 1: Write the failing test**
  `rejects_expansion_ratio_bomb`: a 2 KiB deflate zip whose `Content/score.gpif` expands to 8 MiB errors with "expansion".
  `diagnostics_are_capped`: a `Report` fed 10_000 distinct issues finishes with `len() <= 501` and the last issue's `what` contains "altri" with a summed `count`.
  `deadline_stops_parse`: `Limits { deadline: Duration::ZERO, .. }` on any sample returns `Err` containing "tempo".
  `entity_cap`: gpif with 6 tracks and `max_entities: 5` errors.
- [x] **Step 2: Run test to verify it fails** `cd crates/formats && cargo test --test limits`
- [x] **Step 3: Implement `open_with` in `lib.rs`**; `open` becomes `open_with(bytes, &Limits::default())`; `Report::finish(max)` folds overflow into one summary issue; check `Instant` at each bar/track loop.
- [x] **Step 4: Run test to verify it passes** `cd crates/formats && cargo test`
- [x] **Step 5: Commit** `git commit -m "feat(formats): resource ceilings for bounded reads"`

### Task 6: Provenance and certainty in the interchange document
**Evidence:** crates/formats/src/model.rs:Certainty/Provenance/Report::damaged, lib.rs:provenance_of, tests/provenance.rs, tests/fixture/mod.rs:gp5_minimal, app/src/open.ts
**Files:** Modify `crates/formats/src/model.rs`, `lib.rs`, `gp5.rs`, `gpif.rs`, `Cargo.toml` (add `sha2`); Modify `app/src/state.ts` (`Issue.certainty`), `app/src/open.ts` (`Opened.provenance`); Test `crates/formats/tests/provenance.rs`
**Interfaces:** Consumes `Opened`, `Issue`. Produces
`enum Certainty { Exact, Interpreted, Approximated, Unknown, Damaged, Inferred }` (serde camelCase),
`struct Provenance { adapter_id: String, adapter_version: String, family: String, version: String, fingerprint: String, evidence: Vec<String>, schema: u32 }`,
`Opened { .., provenance: Provenance }`, `Issue { .., certainty: Certainty }`; `Report::approx` sets `Approximated`, `Report::missing` sets `Unknown`.
- [x] **Step 1: Write the failing test**
  `provenance_names_adapter_and_hashes_source`: open a generated gp5 fixture (Task 21 builder; until then a 1-bar byte array in the test) and assert `adapter_id == "sashimi.gp5"`, `fingerprint.len() == 64`, fingerprint equals SHA-256 of the input, `schema == 1`.
  `unread_gp5_regions_are_unknown_not_dropped`: bytes with a non-whitespace text block in a skipped field produce an issue with `certainty == Unknown`.
- [x] **Step 2: Run test to verify it fails** `cd crates/formats && cargo test --test provenance`
- [x] **Step 3: Implement** the types in `model.rs`; set provenance in `open_with` from the `Candidate` of Task 4; SHA-256 via `sha2`.
- [x] **Step 4: Run test to verify it passes** `cd crates/formats && cargo test && pnpm --dir app exec tsc --noEmit`
- [x] **Step 5: Commit** `git commit -m "feat(formats): provenance and certainty on opened documents"`

### Task 7: Recovery mode, future versions, read-only document
**Evidence:** crates/formats/src/gp5.rs:future minor opens at Level::Recovery with recovery_reason, tests/future.rs, app/src/open.ts:recoveryReason
**Files:** Modify `crates/formats/src/{lib,model,gp5}.rs`; Modify `app/src/open.ts`, `app/src/state.ts`, `app/src/main.ts`; Test `crates/formats/tests/recovery.rs`, `app/src/open.test.ts`
**Interfaces:** Consumes `Detection`, `Provenance`. Produces `enum OpenMode { Normal, Recovery { reason: String } }` and `Opened.mode`; TS `st.file.readOnly: boolean`, `export function editsAllowed(file: {readOnly: boolean} | null): boolean`.
- [x] **Step 1: Write the failing test**
  Rust `future_version_opens_read_only`: gp5 header `v5.99` with a valid body opens with `mode == Recovery{..}` and a provenance evidence line; the same with a damaged second track opens with that track's bars absent from the issue list as `Damaged`, never with invented notes.
  Rust `refuses_when_timing_cannot_be_established`: a body whose first bar has time signature 0/0 returns `Err`.
  Vitest `editsAllowed({readOnly:true}) === false`, `editsAllowed(null) === true`.
- [x] **Step 2: Run test to verify it fails** `cd crates/formats && cargo test --test recovery`; `pnpm --dir app test -- open`
- [x] **Step 3: Implement** the `mode` field, the cautious gp5 future-minor path (bounded analysis then `validate`), and the editing guard: the command runner in `app/src/commands.ts` and the edit handlers in `state.ts` return early when `!editsAllowed(st.file)`; the document tab shows text "Sola lettura (recupero)".
- [x] **Step 4: Run test to verify it passes** same commands plus `pnpm --dir app exec tsc --noEmit`
- [x] **Step 5: Commit** `git commit -m "feat: open future and damaged files read-only in recovery mode"`

### Task 8: Impact-based compatibility presentation
**Evidence:** app/src/compat.ts (classify, groupIssues, indicatorBars, badgeCount), app/src/compatview.ts, main.ts review pane and drawCompatMarks, app/e2e/compat.mjs
**Files:** Create `app/src/compat.ts`; Modify `app/src/render.ts` (indicator glyph at affected bar), `app/src/main.ts` (grouped panel, filters); Test `app/src/compat.test.ts`
**Interfaces:** Consumes `S.Issue` with `certainty`. Produces
`type Impact = "musical" | "nonMusical" | "silent"`,
`classify(i: Issue): Impact`,
`groupIssues(issues: Issue[], filter: {impacts?: Impact[]}): {impact: Impact; items: Issue[]}[]`,
`indicatorBars(issues: Issue[]): Map<string, number>` (key `"track:bar"`).
- [x] **Step 1: Write the failing test**
  `musical_unknowns_get_a_score_indicator`: an `Unknown` issue about bends at `[0,3]` yields `indicatorBars(...).get("0:3") === 1`.
  `layout_and_audio_config_are_panel_only`: issues "layout" and "external audio" classify `nonMusical` and have no indicator.
  `silent_items_still_listed`: `exact` technical issue classifies `silent`, is absent from indicators and present in `groupIssues(issues, {})`.
  `filters_never_remove_data`: `groupIssues(issues, {impacts:["musical"]})` followed by `groupIssues(issues, {})` returns all issues; `compat.ts` exports no function named like `dismiss` or `hide` and persists no preference (assert `Object.keys(module)`).
  `badge_stays_while_musical_items_exist`: `badgeCount(issues) === count of musical + recovery items`.
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- compat`
- [x] **Step 3: Implement the functions in `app/src/compat.ts`**; panel buttons have `aria-label` with the text impact name; filters are `<button aria-pressed>` reachable by Tab.
- [x] **Step 4: Run test to verify it passes** `pnpm --dir app test -- compat && pnpm --dir app exec tsc --noEmit`
- [x] **Step 5: Commit** `git commit -m "feat: impact-based compatibility panel and score indicators"`

### Task 9: Adapter manifests and capability registry
**Evidence:** crates/formats/src/manifest.rs:registry/usable/family, profile.rs:capabilities derived, tests/manifest.rs, app/src-tauri adapter_registry
**Files:** Create `crates/formats/src/manifest.rs`; Modify `lib.rs`, `app/src-tauri/src/lib.rs` (`adapter_registry` command); Test `crates/formats/tests/manifest.rs`
**Interfaces:** Produces
`enum Capability { Detect, Read, ReadRecovery, PreserveUnknown, WriteSame, WriteOther, LossAnalysis, ValidateReread, ValidateIndependent, ValidateTargetApp }`,
`struct FamilyCaps { family: &'static str, version: &'static str, caps: BTreeSet<Capability>, experimental: bool }`,
`struct Manifest { id: &'static str, version: &'static str, schema: RangeInclusive<u32>, sashimi_api: RangeInclusive<u32>, families: Vec<FamilyCaps> }`,
`pub fn registry() -> Vec<Manifest>`, `FamilyCaps::certified(&self) -> bool` (requires all of `WriteSame`, `ValidateReread`, `ValidateIndependent`, `ValidateTargetApp`), `FamilyCaps::writable(&self) -> bool`.
- [x] **Step 1: Write the failing test**
  `read_only_families_are_not_writable`: the registry entries for the three current readers have `!writable()`.
  `serializer_alone_is_not_advertised`: every family with `WriteSame` and not `certified()` has `experimental == true`.
  `every_adapter_declares_schema_range`: for all manifests `schema.contains(&PROVENANCE_SCHEMA)`.
  `unsupported_schema_disables_cleanly`: `usable(&manifest_with_schema(9..=9))` returns `Err("schema")` without panicking.
- [x] **Step 2: Run test to verify it fails** `cd crates/formats && cargo test --test manifest`
- [x] **Step 3: Implement `registry` and `usable(&Manifest) -> Result<()>` in `manifest.rs`** with the three readers declared `Detect, Read, ReadRecovery`; serialize for the `adapter_registry` command.
- [x] **Step 4: Run test to verify it passes** `cd crates/formats && cargo test --test manifest`
- [x] **Step 5: Commit** `git commit -m "feat(formats): adapter manifests and capability registry"`

### Task 10: Round-trippable interchange model
**Evidence:** crates/formats/src/model.rs: Deserialize+PartialEq on Song/Bar/Beat/Note/Track, String vocabulary, extra maps; tests/model_serde.rs
**Files:** Modify `crates/formats/src/model.rs` (derive `Deserialize`, `PartialEq`; replace `&'static str` fields by `String` or small enums), `gp5.rs`, `gpif.rs`; Test `crates/formats/tests/model_serde.rs`
**Interfaces:** Produces `Song`, `Bar`, `Beat`, `Note`, `Track: Serialize + Deserialize + Clone + PartialEq`; unknown TS-only fields (`link`, `instrument`, `flip`) are accepted and kept in `extra: serde_json::Map` on `Bar`, `Track`, `Note`.
- [x] **Step 1: Write the failing test**
  `song_json_round_trip_is_identity`: build a song with an accent, slide, harmonic, repeat ending, tuplet; `serde_json::from_str(&serde_json::to_string(&s)?)? == s`.
  `ts_only_fields_survive`: JSON note with `"flip": true` deserializes and re-serializes with `"flip": true`.
- [x] **Step 2: Run test to verify it fails** `cd crates/formats && cargo test --test model_serde` (does not compile: `Deserialize` missing).
- [x] **Step 3: Implement the derives and field type changes in `model.rs`**; update readers for the changed types.
- [x] **Step 4: Run test to verify it passes** `cd crates/formats && cargo test`
- [x] **Step 5: Commit** `git commit -m "refactor(formats): deserializable interchange model"`

### Task 11: Semantic loss comparison
**Evidence:** app/src/lossdiff.ts:compareSongs, app/src/loss.ts:assemble/locate/isMaterial/material, app/src/lossdiff.test.ts
**Files:** Create `app/src/loss.ts`; Test `app/src/loss.test.ts`
**Interfaces:** Consumes `Song` from `app/src/model.ts`. Produces
`type LossCategory = "deleted"|"approximated"|"flattened"|"notation"|"playback"|"opaque"|"validation"`,
`interface LossItem { category: LossCategory; track: number; bar: number; feature: string; material: boolean; before?: string; after?: string }`,
`interface LossReport { items: LossItem[]; counts: Record<LossCategory, number>; material: boolean }`,
`compareSongs(complete: Song, reread: Song, extra?: {opaqueInvalidated?: string[]; validation?: string[]}): LossReport`.
- [x] **Step 1: Write the failing test**
  `identical_songs_have_no_items`: `compareSongs(s, structuredClone(s)).items.length === 0`, `material === false`.
  `equivalent_serialization_is_not_a_loss`: same beat with `notes` listed in reverse string order, same song with object keys reordered, gives no items.
  `dropped_bend_is_deleted_and_material`: remove `bend: 4` from a note: one item `{category:"deleted", feature:"bend", track:0, bar:2, material:true}`.
  `approximated_tuplet`: `tup [5,4]` becomes `tup [5,4]` with changed `d` gives `approximated`.
  `expanded_repeats_are_flattened`: reread has more bars and no `repeatEnd`: item `flattened`, material.
  `lyrics_and_text_loss_is_material_even_if_non_musical`: `beat.text` dropped gives `material: true`; `track.color` change gives `material: false` unless the song title or a name changed.
  `opaque_invalidation_is_reported`: `extra.opaqueInvalidated = ["page-layout"]` gives one `opaque` item.
  `counts_match_items`.
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- loss`
- [x] **Step 3: Implement `compareSongs` in `app/src/loss.ts`** canonicalizing notes by string before diffing; material rule from spec "first-save decision".
- [x] **Step 4: Run test to verify it passes** `pnpm --dir app test -- loss`
- [x] **Step 5: Commit** `git commit -m "feat: semantic loss comparison between session and re-read target"`

### Task 12: Write transaction with re-read verification
**Evidence:** crates/formats/src/transaction.rs: Candidate, prepare, commit_prepared, Writer::validate; tests/write.rs 14
**Files:** Create `crates/formats/src/write.rs`; Modify `lib.rs`, `app/src-tauri/src/lib.rs` (`write_candidate`, `commit_candidate`); Test `crates/formats/tests/write.rs`
**Interfaces:** Consumes `Song` (Task 10), `Limits` (Task 5), `open_with`, `Manifest`. Produces
`trait Writer { fn id(&self) -> &'static str; fn family(&self) -> &'static str; fn version(&self) -> &'static str; fn write(&self, song: &Song, out: &mut Vec<u8>) -> Result<()>; }`,
`struct Candidate { bytes: Vec<u8>, reread: Opened, fingerprint: String }`,
`fn write_candidate(w: &dyn Writer, song: &Song, limits: &Limits) -> Result<Candidate>` (stages 1-6),
`fn commit(dest: &Path, c: &Candidate, expected: Option<&str>) -> Result<String>` (stages 8-9, returns destination fingerprint).
- [x] **Step 1: Write the failing test**
  `corrupt_output_is_rejected`: a writer emitting truncated bytes makes `write_candidate` return `Err`.
  `injected_writer_defect_is_visible_in_reread`: a writer dropping every second note yields `Ok(c)` with `c.reread.song != song` (the comparison in Task 11 catches it).
  `commit_refuses_changed_destination`: write file A, compute fingerprint, modify A on disk, `commit(dest, c, Some(old))` returns `Err` and A keeps its modified bytes.
  `commit_failure_leaves_destination_intact`: destination in a read-only directory returns `Err`; no `*.tmp` remains.
  `commit_is_atomic`: a file already at dest is replaced via rename (test inspects inode change or `.tmp` sibling used).
  `reread_uses_fresh_adapter`: `write_candidate` twice on the same writer yields identical fingerprints.
- [x] **Step 2: Run test to verify it fails** `cd crates/formats && cargo test --test write`
- [x] **Step 3: Implement `write_candidate` and `commit` in `write.rs`** (temp file in destination directory with `fsync`, then rename; reuse the pattern of `library_save`).
- [x] **Step 4: Run test to verify it passes** `cd crates/formats && cargo test --test write`
- [x] **Step 5: Commit** `git commit -m "feat(formats): verified write transaction"`

### Task 13: First official writer, legacy binary family, experimental
**Evidence:** crates/formats/src/gp5_write.rs Gp5Writer, tests/gp5_write.rs 22 tests, fixture::song; registry gp5 5.10 experimental; profile never implicit
**Files:** Create `crates/formats/src/gp5_write.rs`; Modify `manifest.rs`, `lib.rs`; Test `crates/formats/tests/gp5_write.rs`
**Interfaces:** Consumes `Writer`, `Song`. Produces `pub struct Gp5Writer; impl Writer for Gp5Writer` (family `gp5`, version `5.10`), registry entry with `WriteSame, ValidateReread, LossAnalysis` and `experimental: true`.
- [x] **Step 1: Write the failing test**
  `gp5_roundtrip_of_supported_subset`: builder song (Task 21 `fixture::song`) with ties, dead notes, a repeat with two endings, tempo change, a tuplet: `write_candidate(&Gp5Writer, &s, ..)?.reread.song == s`.
  `unsupported_feature_is_reported_not_silent`: song with `Note.letRing` on a track kind the target cannot hold is absent from `reread`; the test asserts the diff exists (Task 11 would flag it).
  `registry_marks_gp5_writer_experimental`: `writable()` true, `certified()` false, `experimental` true.
- [x] **Step 2: Run test to verify it fails** `cd crates/formats && cargo test --test gp5_write`
- [x] **Step 3: Implement `Gp5Writer::write` in `gp5_write.rs`** emitting only features its reader can re-read; clean-room per the spec's provenance requirement (record decision in the module doc comment).
- [x] **Step 4: Run test to verify it passes** `cd crates/formats && cargo test --test gp5_write`
- [x] **Step 5: Commit** `git commit -m "feat(formats): experimental same-version gp5 writer"`

### Task 14: Direct-save session state machine
**Evidence:** app/src/save.ts planDirect/planCopy/afterSave/afterSaveAs/DirectSession/Target; save.test.ts 10 new tests; 11 mutants killed
**Files:** Create `app/src/savesession.ts`; Test `app/src/savesession.test.ts`
**Interfaces:** Consumes `LossReport`. Produces
`interface Target { family: string; version: string; experimental: boolean }`,
`interface Session { target: Target | null; sourceReadOnly: boolean; accepted: boolean; verified: Song | null }`,
`type SaveStep = { kind: "write" } | { kind: "decide"; report: LossReport } | { kind: "saveAs" }`,
`planSave(s: Session, r: LossReport): SaveStep`, `planCopy(r: LossReport): SaveStep`,
`afterSave(s: Session, verified: Song, acceptedLoss: boolean): Session`, `afterSaveAs(s: Session, t: Target, verified: Song): Session`.
- [x] **Step 1: Write the failing test**
  `lossless_save_writes_without_decision`: `planSave(s, noLoss).kind === "write"`.
  `first_material_loss_decides`: material report returns `decide` with that report.
  `after_acceptance_saves_are_non_blocking`: `afterSave(s, v, true)` then `planSave(newMaterialReport).kind === "write"`.
  `read_only_source_turns_save_into_save_as`: `sourceReadOnly: true` returns `saveAs`.
  `experimental_target_is_never_implicit`: `Session.target.experimental` with no explicit `afterSaveAs` returns `saveAs`; after `afterSaveAs` with that target `planSave` returns `write`.
  `save_copy_never_inherits_acceptance`: `s.accepted === true`, `planCopy(material).kind === "decide"`; `planCopy(noLoss).kind === "write"`; `planCopy` does not change the `Session` (it takes none).
  `save_as_changes_target_only_after_verification`: `afterSaveAs` returns a session with new target, `accepted` reset to false, `verified` set.
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- savesession`
- [x] **Step 3: Implement the functions in `app/src/savesession.ts`** as pure reducers.
- [x] **Step 4: Run test to verify it passes** `pnpm --dir app test -- savesession`
- [x] **Step 5: Commit** `git commit -m "feat: direct-save session policy for external targets"`

### Task 15: Session-only markers
**Evidence:** app/src/markers.ts markers/groupMarkers/markerLabel/markersHtml/drawSessionMarks; markers.test.ts 14 tests; mutants killed
**Files:** Create `app/src/markers.ts`; Modify `app/src/render.ts` (small corner indicator, never fading notes); Test `app/src/markers.test.ts`
**Interfaces:** Consumes `compareSongs`, `Session`. Produces
`interface Marker { track: number; bar: number; feature: string; label: string }`,
`markers(s: Session, current: Song): Marker[]`,
`groupMarkers(m: Marker[]): {track: number; bar: number; features: string[]}[]`,
`markerLabel(m: Marker): string` ("In Sashimi, assente dal file esterno: ...").
- [x] **Step 1: Write the failing test**
  `no_markers_before_first_accepted_save`: `markers({accepted:false,..}, richSong)` is `[]` even when the target cannot hold bends.
  `markers_appear_after_acceptance`: with `accepted: true` and `verified` lacking the bend, one marker for the bend bar.
  `markers_update_after_new_verified_save`: `afterSave` with a verified song that now contains the bend yields `[]`.
  `marker_text_never_says_disabled`: `markerLabel` contains "assente dal file" and does not contain "disattiv".
  `grouping_by_track_and_bar`.
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- markers`
- [x] **Step 3: Implement `markers` in `app/src/markers.ts`** via `compareSongs(current, s.verified)`; renderer draws an outline marker with `aria-label` from `markerLabel`.
- [x] **Step 4: Run test to verify it passes** `pnpm --dir app test -- markers && pnpm --dir app exec tsc --noEmit`
- [x] **Step 5: Commit** `git commit -m "feat: mark session-only content after the first accepted external save"`

### Task 16: Final consolidation check on tab and application close
**Evidence:** app/src/closecheck.ts closeCheck/askConsolidation/settleClose/ConsolidationHost; wired in tabactions.requestClose and open.ts onCloseRequested; closecheck.test.ts 12, tabactions.consolidation.test.ts 7; mutants killed
**Files:** Create `app/src/closecheck.ts`; Modify `app/src/open.ts` (guard replaced), `app/src/main.ts` (Tauri `onCloseRequested`); Test `app/src/closecheck.test.ts`
**Interfaces:** Consumes `Session`, `compareSongs`. Produces
`type CloseEvent = "closeTab" | "closeApp" | "openOther" | "switchTab" | "save" | "compare" | "navigate"`,
`type CloseOffer = { kind: "close" } | { kind: "offer"; report: LossReport; options: ["saveAsScore", "return", "discard"] }`,
`closeCheck(ev: CloseEvent, s: Session, current: Song): CloseOffer`.
- [x] **Step 1: Write the failing test**
  `only_close_events_run_the_check`: for `openOther|switchTab|save|compare|navigate` with a rich session the result is `{kind:"close"}` without computing a report (spy on `compareSongs`).
  `closing_clean_session_closes`: no diff returns `close`.
  `closing_rich_session_offers_three_options`: `closeTab` with native-only bends returns `offer` with the three options in that order.
  `report_includes_already_accepted_differences`: a difference accepted at first save still appears in `report.items`.
  `discard_is_explicit`: `offer.options` includes `"discard"` only as an option, never as the default (index 2).
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- closecheck`
- [x] **Step 3: Implement `closeCheck`**; `open.ts:guard` keeps its unsaved-changes dialog for non-external documents; `main.ts` registers `getCurrentWindow().onCloseRequested` calling `closeCheck("closeApp", ..)` and preventing close on `offer`.
- [x] **Step 4: Run test to verify it passes** `pnpm --dir app test -- closecheck && pnpm --dir app exec tsc --noEmit`
- [x] **Step 5: Commit** `git commit -m "feat: consolidation check when an external session closes"`

### Task 17: Target chooser for Save As and Save a Copy
**Evidence:** app/src/targets.ts orderTargets/rowText/targetsHtml/nextIndex/chooseTarget; targets.test.ts 15; e2e/targets.mjs (port 5198) ok; mutants killed
**Files:** Create `app/src/targets.ts`; Modify `app/src/commands.ts` (`saveCopy`), `app/src/dialogs.ts`; Test `app/src/targets.test.ts`
**Interfaces:** Consumes the registry from Task 9, `LossReport`. Produces
`interface TargetOption { family: string; version: string; experimental: boolean; summary: {material: number; approximated: number} }`,
`orderTargets(opts: TargetOption[], o: {experimental: boolean; writableOnly?: boolean; losslessOnly?: boolean}): (TargetOption & {recommended: boolean})[]`.
- [x] **Step 1: Write the failing test**
  `order_is_by_family_then_descending_version_and_stable`: shuffled input gives the same output; family `a` versions 5.10, 5.0, 3.0 in that order.
  `recommended_is_least_destructive_non_experimental`: lowest `material`, ties broken by order; exactly one `recommended`.
  `experimental_hidden_without_preference_and_never_recommended`: with `experimental: true` it appears, `recommended === false` even when it has zero loss.
  `read_only_versions_never_listed`: options lacking `WriteSame` are not in the input; `orderTargets` ignores entries with `writable: false`.
  `order_does_not_jump_between_documents`: two songs with different summaries give the same sequence of `(family,version)`.
  `lossless_filter`.
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- targets`
- [x] **Step 3: Implement `orderTargets`**; the dialog is a keyboard-operable list (`role="listbox"`) with the summary text per row, and changing the selection recomputes the comparison via `write_candidate` into a temporary file only.
- [x] **Step 4: Run test to verify it passes** `pnpm --dir app test -- targets`
- [x] **Step 5: Commit** `git commit -m "feat: target chooser with recommended destination"`

### Task 18: Opaque payloads and conservative round trip
**Evidence:** gp5 capture of unmodelled blocks (subtitle, metadata, lyrics, page, instrument) in Opened.opaque; Gp5Writer re-emits valid gp5@5 blocks bound to bar 0; opaque.ts provenanceLog; open.ts binds external blocks; tests/opaque.rs 11, opaque.test.ts +4, open.provenance +3, b64 unit
**Files:** Create `app/src/opaque.ts`; Modify `app/src/model.ts` (`Bar.uid?: string`), `app/src/open.ts` (assign uids), `crates/formats/src/{model,gp5}.rs` (`opaque: Vec<Opaque>` on `Opened`); Test `app/src/opaque.test.ts`, `crates/formats/tests/opaque.rs`
**Interfaces:** Consumes `Provenance`. Produces
`interface Opaque { id: string; family: string; barUid: string; digest: string; state: "preserved"|"invalidated"; payloadRef: string }`,
`digestBar(song: Song, uid: string): string`,
`revalidate(p: Opaque[], song: Song): Opaque[]`,
`emittable(p: Opaque[], target: {family: string}): Opaque[]`,
`provenanceLog(before: Opaque[], after: Opaque[]): {preserved: number; invalidated: number}`.
- [x] **Step 1: Write the failing test**
  `edit_elsewhere_keeps_payload`: payload on bar uid `b3`; edit bar `b5`; `revalidate` leaves `preserved`.
  `edit_of_anchor_invalidates_only_that_payload`: edit bar `b3`; only its payload becomes `invalidated`.
  `inserting_a_bar_before_keeps_payload` (uid, not index, is the anchor).
  `invalidated_is_not_emitted`: `emittable` omits it but `provenanceLog` counts it.
  `cross_family_never_copies`: `emittable(p, {family:"other"})` is `[]`.
  Rust `unread_gp5_blocks_are_kept_as_opaque`: opening a gp5 with a non-empty unknown block yields an `Opaque` whose bytes are retained and fewer than the file size.
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- opaque`; `cd crates/formats && cargo test --test opaque`
- [x] **Step 3: Implement the functions and the gp5 capture; `Gp5Writer` re-emits only `emittable` payloads for family `gp5`.**
- [x] **Step 4: Run test to verify it passes** both commands plus `cargo test`.
- [x] **Step 5: Commit** `git commit -m "feat: preserve opaque source data for same-family round trips"`

### Task 19: Experimental and external adapters, trust and isolation
**Evidence:** trust.ts adapterUsable/advancedVisible (11 tests), prefs experimentalWriters/developerMode with settings toggles and modal activation, host.rs run_isolated/run_with (15 tests, mutants killed)
**Files:** Create `app/src/trust.ts`, `crates/formats/src/host.rs`; Modify `app/src/customize.ts` (advanced preference); Test `app/src/trust.test.ts`, `crates/formats/tests/host.rs`
**Interfaces:** Produces
`adapterUsable(a: {id: string; trust: "official"|"signed"|"unsigned"; experimental: boolean; schema: [number, number]}, env: {developerMode: boolean; experimentalWriters: boolean; schema: number}): {ok: true} | {ok: false; reason: string}`;
Rust `pub fn run_isolated(cmd: &Path, input: &[u8], limits: &Limits) -> Result<Vec<u8>>`.
- [x] **Step 1: Write the failing test**
  TS `unsigned_requires_developer_mode`, `experimental_hidden_without_preference`, `schema_out_of_range_disables_without_throwing`, `official_always_ok`.
  Rust `timeout_kills_child`: `sh -c "sleep 5"` with 200 ms deadline returns `Err` within 1 s and no process remains.
  `output_cap`: child printing 10 MiB with `max_bytes` 1 MiB returns `Err`.
  `crash_does_not_panic_parent`: child exiting 139 returns `Err`.
  `child_has_empty_environment_and_no_network`: child `env` output is empty of `HOME` and `*_TOKEN`; on Linux the child is started in a new network namespace via `unshare -n` when available, otherwise `run_isolated` returns `Err` for untrusted adapters and the doc comment records the reduced-trust policy.
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- trust`; `cd crates/formats && cargo test --test host`
- [x] **Step 3: Implement `adapterUsable` and `run_isolated`** (stdin/stdout pipe only, cleared env, `setrlimit` memory and CPU on Linux). Record the validated platform sandbox policy for Linux in `host.rs` docs; other platforms refuse untrusted adapters until validated.
- [x] **Step 4: Run test to verify it passes** same commands.
- [x] **Step 5: Commit** `git commit -m "feat: adapter trust rules and isolated execution host"`

### Task 20: Cache and cancellable operations
**Evidence:** cache.rs (Cache, CacheKey, hits, bounded entries and bytes), CancelToken, Budget::with_cancel, open_cancellable/open_budget/read_cancellable/read_cached, prepare_cancellable/commit_prepared_cancellable, WriteError::Cancelled, Tauri OpenOps cache and cancel_open, progress.ts withProgress and open.ts wiring; tests/cache.rs 20, tauri open_ops_tests 3, e2e/openprogress.mjs, mutants killed
**Files:** Create `crates/formats/src/cache.rs`; Modify `lib.rs` (`CancelToken`), `app/src-tauri/src/lib.rs`, `app/src/open.ts` (progress, cancel button); Test `crates/formats/tests/cache.rs`
**Interfaces:** Produces
`struct CacheKey { fingerprint: String, adapter: String, adapter_version: String, schema: u32, options: String }`,
`struct Cache { fn get(&self, k: &CacheKey, current_fingerprint: &str) -> Option<Opened>; fn put(&mut self, k: CacheKey, v: Opened); }` (bounded entries and bytes),
`struct CancelToken(Arc<AtomicBool>)`, `open_cancellable(bytes, &Limits, &CancelToken) -> Result<Opened>`.
- [x] **Step 1: Write the failing test**
  `key_changes_with_adapter_version`: two keys differing only in `adapter_version` do not collide.
  `hit_revalidates_fingerprint`: `get(&k, "other")` returns `None`.
  `cache_is_bounded`: inserting 1000 entries keeps `len() <= 64`.
  `cancel_leaves_no_partial_document`: token cancelled before start returns `Err` "Annullato"; destination file of a concurrent `commit` is unchanged and no `*.tmp` remains.
- [x] **Step 2: Run test to verify it fails** `cd crates/formats && cargo test --test cache`
- [x] **Step 3: Implement in `cache.rs` and check the token at each bar/track loop and between transaction stages.**
- [x] **Step 4: Run test to verify it passes** `cd crates/formats && cargo test`
- [x] **Step 5: Commit** `git commit -m "feat(formats): bounded cache and cancellable open and write"`

### Task 21: Fixtures, corpus manifest and certification gate
**Evidence:** fixture Feature/song_with/corrupt, manifest reader and check_corpus, uncertified_claims gate; tests/certification.rs 10; robustness reads the manifest; adversarial set found and fixed an i32 overflow in gp5 mixer slot (extreme_port_and_channel_values_never_overflow RED to GREEN); 360k extra seeds clean
**Files:** Create `crates/formats/tests/fixture/mod.rs`, `crates/formats/tests/certification.rs`; Modify `crates/formats/tests/robustness.rs`
**Interfaces:** Produces `fixture::song(features: &[Feature]) -> Song` (deterministic), `fixture::corrupt(bytes, seed) -> Vec<u8>`, private manifest `private/samples/manifest.json` entries `{ sha256, family, version, expected: "open"|"recover"|"refuse" }`.
- [x] **Step 1: Write the failing test**
  `fixture_is_deterministic`: `song(&[Feature::Ties]) == song(&[Feature::Ties])`.
  `private_samples_match_manifest_hashes`: for each entry present the file hash equals `sha256` (skipped when the directory is absent, test prints "skipped").
  `no_writer_certified_without_evidence`: every registry family with `certified()` has a corresponding evidence entry `private/evidence/<family>-<version>.json`, or the test lists it as failing; today none is certified so it passes.
  `adversarial_set_never_panics`: generated truncations and bit flips of `fixture::song` bytes through `Gp5Writer` never panic `open`.
- [x] **Step 2: Run test to verify it fails** `cd crates/formats && cargo test --test certification`
- [x] **Step 3: Implement the builders and the manifest reader**; keep `damaged_samples_never_panic` and extend it to read the same manifest.
- [x] **Step 4: Run test to verify it passes** `cd crates/formats && cargo test`
- [x] **Step 5: Commit** `git commit -m "test(formats): deterministic fixtures, corpus manifest and certification gate"`

### Task 22: `.score` payload and source-retention policy
**Evidence:** retention.ts scorePayload (12 tests, mutants killed)
**Files:** Create `app/src/retention.ts`; Test `app/src/retention.test.ts`
**Interfaces:** Consumes `Opaque`, spec 003 container writer (narrow call `writeScore(parts)`). Produces
`scorePayload(o: {opaque: Opaque[]; source: Uint8Array; resources: {name: string; bytes: number}[]}, opts: {archiveSource: boolean; maxEmbedBytes: number}): {fragments: Opaque[]; archived: boolean; extraBytes: number; skippedResources: string[]}`.
- [x] **Step 1: Write the failing test**
  `default_excludes_full_source`: `archived === false`, `extraBytes === 0`.
  `archive_option_discloses_exact_size`: `archiveSource: true` with 12_345 byte source gives `extraBytes === 12_345`.
  `large_resources_are_not_embedded_silently`: a 50 MiB audio resource above `maxEmbedBytes` is in `skippedResources`.
  `invalidated_payloads_are_kept_for_report_not_embedded`: only `preserved` fragments in `fragments`.
  `original_file_untouched`: the function takes bytes and cannot write the source path (type-level, no path argument).
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- retention`
- [x] **Step 3: Implement `scorePayload` in `app/src/retention.ts`.**
- [x] **Step 4: Run test to verify it passes** `pnpm --dir app test -- retention`
- [x] **Step 5: Commit** `git commit -m "feat: compact opaque payload policy for native migration"`

### Task 23: Wire Save, Save As, Save a Copy
**Evidence:** savedirect.test.ts 33, closehost.test.ts 10, candidates.rs 10, e2e/savedirect.mjs OK
**Files:** Modify `app/src/commands.ts` (replace `soon: IMPORT` on `save`, `saveAs`, add `saveCopy`), `app/src/main.ts`, `app/src/state.ts` (`st.session`), `app/src/open.ts`, `app/src-tauri/src/lib.rs`; Test `app/src/save.test.ts` plus a Playwright script
**Interfaces:** Consumes Tasks 7, 11, 12, 14 to 17, 20. Produces `async function saveDocument(mode: "save"|"saveAs"|"saveCopy"): Promise<void>` in `app/src/save.ts`, Tauri commands `write_candidate(song, family, version) -> {tmp, reread, fingerprint}` and `commit_candidate(tmp, dest, expected) -> fingerprint`.
- [x] **Step 1: Write the failing test**
  Vitest with mocked `invoke`: `save_on_lossless_candidate_commits_once`, `save_on_material_loss_shows_decision_then_commits_on_accept`, `cancel_leaves_destination_untouched` (`commit_candidate` not called), `second_save_in_session_does_not_prompt`, `dirty_flag_clears_only_after_commit`.
  Playwright script: open a generated gp5 fixture in `pnpm --dir app tauri dev`, add a bend, press Ctrl+S, expect the "Confronto semantico" dialog, choose "Salva nel formato esterno", press Ctrl+S again, expect no dialog and the corner marker with accessible name containing "assente dal file".
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test -- save`
- [x] **Step 3: Implement `saveDocument`** calling `write_candidate`, `compareSongs`, `planSave`/`planCopy`, `commit_candidate`, then `afterSave`/`afterSaveAs`; `st.dirty` reflects external-saved vs native-only state with distinct text in the document tab.
- [x] **Step 4: Run test to verify it passes** `pnpm --dir app test && pnpm --dir app exec tsc --noEmit && pnpm --dir app exec vite build`
- [x] **Step 5: Commit** `git commit -m "feat: save, save as and save a copy through the verified transaction"`
