# Workspace, Notation Presentation and Layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the professional Linux workspace of Spec 006: two profiles over one command system, a continuous vertical score with synchronized notation and tablature, a bottom overview and transport, personal-versus-document state, composition tabs, independent-structure views and automatic print/PDF.
**Architecture:** The prototype keeps everything in `app/src` (TypeScript, canvas score, `prefs` in localStorage, one in-memory `Song`). New behavior goes into pure, Vitest-testable modules (`workspace.ts`, `printing.ts`, `lanes.ts`) that `state.ts`, `main.ts` and `view.ts` call; DOM wiring is verified with short Playwright scripts. Anything that needs the Rust core (independent structure groups, saved sessions) is planned against the TypeScript model and flagged as a dependency on Specs 001 and 003.
**Tech Stack:** Tauri 2, vanilla TypeScript, canvas rendering (`view.ts`, `render.ts`), Vitest (`pnpm --dir app test`), Playwright for UI-only checks.
**Spec:** docs/specs/006-workspace-notation-and-layout.md

## Global Constraints
- Two workspace profiles, Modern (default for new installations) and Horizontal tools, share identical commands, components, icons, terminology, shortcuts and document semantics; the profile is a personal setting, never imposed by the document.
- Switching profiles preserves the active track, measure, selection and undo history.
- Standard notation and tablature are both directly editable; the display choice (notation only, tablature only, both) never changes musical content.
- The workspace opens in Active track view; Full score shows all selected tracks; switching preserves focused position, cursor and selection.
- New compositions use Shared structure; independent structures need an explicit personal setting; with it off, enable/detach commands are unavailable in either profile, existing independent groups stay readable, editable and playable, and returning to Shared is an explicit composition operation that previews transformations and never discards material silently.
- Performance multitrack is read-only for musical content and offers Edit at written position, which identifies the selected performance pass.
- The continuous vertical score has no page boundaries; systems reflow on resize; zoom changes notation size, not a paper sheet; focused material stays stable during resize and zoom; the user may temporarily fix the number of measures per system.
- Sidebar tabs are Notation, Track, Composition, Review; only one side-panel content area is open at once; the sidebar never changes tab automatically as the cursor moves; hidden commands stay reachable through menus, command search and configurable shortcuts; defaults can be restored.
- Bottom overview: resizable by dragging its upper border, collapses to a thin current-track strip, size and collapsed state remembered, track selection and reordering, keyboard accessible; the transport stays in the same bottom position in both profiles and has play, pause, stop, bar and elapsed position, current tempo, metronome, loop state, MIDI/audio status and optional external timeline state; a thin status line above it reports track, section, measure, beat, voice, string and selection summary.
- Insertion cursor, selection and playback cursor are distinct; playback never silently moves the insertion cursor; stopping returns focus to the previous editing position unless the user explicitly transfers it.
- Contextual position controls: normally no more than three indicators (Structure and events, Experiment, State), one per category, with an overflow mechanism; the limit is provisional.
- Themes: light, dark, follow-system; the score stays light by default under a dark interface; interface scale, score zoom and print size are three independent scales.
- Printing: automatic layout with paper size, margins, orientation, score size, basic header, automatic system and page breaks; output is the full composition, the active track or an explicit track subset, with notation only, tablature only or both chosen per included track in explicit print settings.
- Persistence boundary: the document stores structure mode, track order, notation availability, events, markers, musical automation and print/playback settings; personal state stores profile, toolbar/sidebar customization, active sidebar tab, overview height, score zoom, scroll position, active track, collapsed overview groups, theme, interface scale and per-track editing visibility.
- Each composition tab remembers its own active track, scroll position and zoom.

## Review Focus
1. Switching profile or view mode resets cursor, selection or sidebar state (pinned in Task 8: `applyProfile` touches only profile fields).
2. Stopping playback moves the insertion cursor to where the music stopped (pinned in Task 8: `afterStop`).
3. A fixed measures-per-system setting splits a repeat or ending bracket across systems or leaves an orphan bar (pinned in Task 15).
4. Turning the independent-structure setting off locks or hides groups that already exist (pinned in Task 17: `structureCommands`).
5. The sidebar jumps to another tab when the cursor moves onto a tempo, section or error (pinned in Task 11: `sidebarTab`).

## Status
| Requirement area | State | Evidence |
| --- | --- | --- |
| Profiles over one command system | done, `applyProfile` pinned by tests and `e2e/workspace.mjs` | `main.ts:drawTopPalette`, `drawSidebar`; commands `profSide`/`profTop` in `commands.ts` |
| Active track / Full score, notation/tab display | done, display is personal (`prefs.trackShow`) | `prefs.view`; `commands.ts:showAs` writes `Track.show` (a document field, spec says personal) |
| Continuous score, reflow, zoom, stable focus | done | `view.ts:update` (keeps `topBar()` on resize), `render.ts:breakSystems`, `zoomIn/zoomOut`, fixed bars per system (`workspace.ts:fixedSystems`, commands `perSystem*`) |
| Themes, light score, interface scale | done | `style.css` dark/auto; `workspace.ts:clampScale/scoreZoom/scorePalette`; `uiscale.ts` (webview zoom in Tauri, CSS zoom otherwise); `ink.ts:setScoreDark/darkColor`; commands `uiScaleUp/Down/Reset`, `scoreDark`; `e2e/workspace.mjs` incl. DPR 1, 1.5, 2 |
| Toolbar customization, command search | done | `customize.ts`, `dialogs.ts:openSearch` (icon, name, optional `desc`, group), `applyKeys`/`rebindKey` in `commands.ts`, rebinding in `showShortcuts`, tab order and hide in customize mode |
| Sidebar tabs | done | `main.ts:drawSidebar` uses `visibleTabs`, `sidebarTab`, `hintTabs`; Track tab (`trackpane.ts`), Composition, Review; `showProperties`; `e2e/workspace.mjs` |
| Bottom overview and transport | done | collapsible strip, keyboard grip, track reordering (Task 12); pause with kept position and output badge (Task 13: `audio.ts:pause`, `status.ts`) |
| Cursor distinction | done | `main.ts:view.tint/view.over`, `player.onStop` calls `afterStop(..., false)`; `cursorToPlayback` moves it on request; `e2e/workspace.mjs` |
| Contextual indicators, status line beat | done | `indicators.ts:indicatorsAt`, drawn by `main.ts:drawCluster` at the focused bar; `status.ts:statusParts` (Task 13) |
| Repeat count editing, sections from selection | done | tasks 6 and 7 |
| Composition tabs, session memory | done | `sessions.ts` (pure tab operations), `doccontext.ts` (swap in place: `takeContext/putContext/blankContext`), `docs.ts` (open, switch, close, move, `makeRoom`, `closeAll`), `doctabs.ts` (strip and drag), `tabactions.ts`, `#doctabs` in `index.html`; per-tab track, scroll and zoom; commands closeTab, nextTab, prevTab; e2e in `e2e/workspace.mjs` (Task 10) |
| Independent structure, written/performance multitrack | done as a prototype | flag and rules done (Task 17: `workspace.ts:structureCommands/returnToShared`, `Song.structure`, `prefs.allowIndependent`, commands `enableIndependent/detachTrack/returnToShared`, settings checkbox, kept by `snapshot.ts` and `score.ts`); performance multitrack done (Task 18: `performance.ts`, `viewPerformance`, `editAtWritten`, read-only guard in `state.ts:edit/swap`; afterwards arrows, Home, End, Tab, Enter and Esc over the played bars with `stepCell`, the view follows the chosen cell, and the playhead sits in the cell that sounds via `cellAt`); written lanes and exploded overview prototype done (Task 19: `lanes.ts`, `overview.ts:lanesHtml`, section chips per lane, `prefs.collapsedGroups`, findings in `notes/prototype-exploded-overview.md`); the group data itself still waits for the core (Spec 001); `Song.bars` is shared, `audio.ts:performance_` is the only expansion |
| Automation lanes | done for tempo, closed by default | `automation.ts` (`tempoSegments`, `laneSummary`, `setTempo`), `overview.ts:tempoLaneHtml`, `Prefs.lanesOpen`, click handler in `main.ts`; stepped tempo only, no curve; in the exploded lane map each open lane shows the tempo over its own bars (`lanes.ts:spanOnLane`, `overview.ts:lanesHtml`) |
| Print/PDF | done | Task 20 settings and pagination; Task 21 `preview.ts` (modal preview, `printform.ts`, `printpages.ts`), `export_pdf` and `choose_pdf_path` in `lib.rs`, `pdf.rs` on svg2pdf and pdf-writer; command `pdf` and `printPreview` open it; the simulated page view is removed |

---

## Realignment (2026-12-18, after Plans 004 and 005)
Execution order: Tasks 8, 9, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, then Task 10. Tasks 1 to 7 are delivered and checked.
- **Task 10 goes last and needs a document context.** Everything below is per document today and a tab swap that only exchanges `st.song`, `st.cur` and the undo stacks would show one document with the history, comments, experiments, recovery key and save flags of another: `st.file`, `docHistory()` (`history/session.ts`, replaced by `resetHistory` on every open), `session` flags in `savefile.ts` (`externalChanged`, `lockedReadOnly`, `recoveryLevel`), `S.ex` experiments, `docKey()` in `recoverysession.ts`, and the single `writequeue.ts` tail. The task first introduces one object that holds a document's state and makes those modules read the active one; closing a tab goes through `closeAndKeep`.
- **`Prefs` has more fields than the plan lists.** `state.ts:prefs` also holds `entryStep`, `dimVoices`, `topHidden`, `locale` and `author`. `normalizePrefs` keeps every known key (a dropped `author` would unsign the history), and `prefs` stays one mutable object that other modules read and write (`Object.assign(prefs, normalizePrefs(...))`).
- **Sidebar tab ids.** The stored `prefs.tab` is `notation`, `song` or `review`. Task 11 renames `song` to `composition` and migrates the stored value in `normalizePrefs`. The Review tab keeps the History panel; its content is Plan 005's.
- **Task 9 keeps `Track.show` in the document.** It is validated by the experiment reader (`experiments/parse.ts`), carried by the Rust importers (`crates/formats`) and stored in every `.score`. It is not removed. A new optional `Track.supports?: Show[]` (absent means derived from the kind) is the document's notation availability, and the personal choice lives in `prefs.trackShow` keyed by `Track.id` (ids exist since Plan 001, so the `${index}:${name}` key is not needed). A stored `show` is read only as the initial personal choice when `prefs.trackShow` has no entry.
- **Strings.** New user-visible text goes through `t()` with keys in `locales/en.json` and `locales/it.json`; pure modules return text from the catalog and their tests assert the English catalog, as `history/*.test.ts` do. Examples in the tasks below that show Italian text (`Battuta 3 di 16`) are the Italian catalog values.
- **Task 13** replaces the inline `put("statusline", ...)` array in `main.ts:refreshUi`, which already carries track, section, bar, voice, string, note and selection.
- **Task 14** takes `pendingReview` and the comment count from Plan 005 (open proposals and unresolved threads in `history/`), not from a placeholder.

### Task 1: Workspace shell and two profiles
**Evidence:** `app/src/main.ts:drawTopPalette,drawSidebar,layoutChrome`, `app/src/commands.ts` ids `profSide`,`profTop`, `app/src/state.ts:prefs.profile`, commit 8d14eae (shell), 2dfa2de (editable toolbars)
**Files:** Modify `app/src/main.ts`, `app/src/commands.ts`, `app/src/customize.ts`
- [x] **Step 1: Write the failing test** (no automated test; covered by Task 8)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement** horizontal palette in `#palette-top`, sidebar in the modern profile, both built from `customize.ts:paletteHtml`
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** 8d14eae, 2dfa2de

### Task 2: Active track and Full score, notation/tab display, continuous score
**Evidence:** `app/src/state.ts:prefs.view`, `app/src/main.ts:ids,drawScore`, `app/src/view.ts:update` (anchors on `topBar()` when width or zoom change), `app/src/commands.ts:viewTrack,viewScore,showBoth,showStaff,showTab,layWide`, commit 2dfa2de
**Files:** Modify `app/src/view.ts`, `app/src/render.ts`
- [x] **Step 1: Write the failing test** (none; view needs a canvas)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement** Active track default, `F3` Full score, wide continuous layout, `breakSystems` reflow
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** 2dfa2de
Gaps carried to later tasks: `Track.show` belongs to the document (Task 9); fixed bars per system (Task 15); `layPage` is a simulated sheet, to be replaced by the print preview (Task 21).

### Task 3: Themes and score zoom
**Evidence:** `app/src/style.css` (`data-theme` dark and `prefers-color-scheme`), `app/src/main.ts:layoutChrome`, `app/src/view.ts:PAPER`, `app/src/commands.ts:themeAuto,themeLight,themeDark,zoomIn,zoomOut,zoomReset` (50..200), commit 8d14eae, 2dfa2de
**Files:** Modify `app/src/style.css`
- [x] **Step 1: Write the failing test** (none)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement** three theme modes, light paper under a dark interface, zoom 50..200
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** 8d14eae, 2dfa2de

### Task 4: Toolbar customization and command search
**Evidence:** `app/src/customize.ts:paletteHtml,toolMenu,resetTools,initCustomize` (pinned, hidden, closed, rows, tools), `app/src/dialogs.ts:openSearch` (label, group, synonyms in `words`), `commands.ts:tip` (name and shortcut on hover), commit 2dfa2de
**Files:** Modify `app/src/customize.ts`
- [x] **Step 1: Write the failing test** (none)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement** drag to reorder, favorites, hide, fold groups, "Ripristina"
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** 2dfa2de
Gaps closed by Task 11: search rows now show an icon and an optional description; shortcuts are configurable.

### Task 5: Resizable overview and basic transport
**Evidence:** `app/src/main.ts:overview-grip` (drag, `prefs.overview`, `prefs.overviewOpen`), `app/src/overview.ts:drawOverview,markOverview`, `main.ts:transport` (play/stop, `pos`, `clock`, time signature, tempo, loop, metronome, count-in, speed), `commands.ts:trackUp,trackDown`, commit 2dfa2de
**Files:** Modify `app/src/overview.ts`, `app/src/main.ts`
- [x] **Step 1: Write the failing test** (none)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement** track rows with mute, solo, visibility, section strip, bar grid, play position
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** 2dfa2de
Gaps: Tasks 12 and 13.

### Task 6: Repeat editing at the focused position (measure structure)
**Evidence:** `app/src/commands.ts:repeatArea` and `repStart`/`repEnd`, `app/src/model.ts:setRepeat` (tested in `app/src/model.test.ts`, commit 731f1de), `app/src/render.ts` hot with `dbl`, `app/src/main.ts:lastZone` (double click on the closing repeat opens the count), commits cc40bf3 and e2289f0
**Files:** Modify `app/src/commands.ts`, `app/src/model.ts`, `app/src/render.ts`, `app/src/main.ts`; Test `app/src/model.test.ts`
- [x] **Step 1: Write the failing test** `setRepeat` cases "opens on the first bar and closes on the last" and "clears repeat signs inside the area" (731f1de)
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `setRepeat(bars, from, to, times)`; repeat tools on a selected area ask for the count; double click on the closing symbol edits it**
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** cc40bf3, e2289f0, 731f1de

### Task 7: Transform the selected bars into a section
**Evidence:** `app/src/commands.ts` id `mkSection`, `app/src/state.ts:makeSection`, `app/src/sections.ts:carve` (tested in `app/src/sections.test.ts`), commit e48157f, tests 731f1de. This feeds the Composition tab (sections) and belongs mainly to the sections spec.
**Files:** Modify `app/src/commands.ts`, `app/src/state.ts`, `app/src/sections.ts`, `app/src/context.ts`
- [x] **Step 1: Write the failing test** `carve` cases in `sections.test.ts`
- [x] **Step 2: Run test to verify it fails**
- [x] **Step 3: Implement `carve(song, from, to, name)` and the "Trasforma in sezione" context menu entry**
- [x] **Step 4: Run test to verify it passes**
- [x] **Step 5: Commit** e48157f, 731f1de

### Task 8: Pure workspace helpers (profile switch, playback focus, prefs migration)
**Files:** Create `app/src/workspace.ts`; Modify `app/src/state.ts` (import `Prefs`, `DEFAULT_PREFS`, `normalizePrefs`), `app/src/commands.ts` (`profSide`/`profTop` call `applyProfile`), `app/src/main.ts` (`player.onStop` calls `afterStop`); Test `app/src/workspace.test.ts`
**Interfaces:** Produces
```ts
export type Profile = "sidebar" | "horizontal";
export interface Prefs { profile: Profile; tab: string; sidebarOpen: boolean; sidebar: number; zoom: number; view: "track" | "score"; theme: "auto" | "light" | "dark"; panel: "none" | "instrument" | "keyboard" | "roll"; overview: number; overviewOpen: boolean; layout: "wide" | "page"; entryStep: "stay" | "next"; dimVoices: boolean; topHidden: string[]; pinned: string[]; hidden: string[]; closed: string[]; rows: string[][]; tools: Record<string, string[]>; locale: LocalePref; author: Author; }
export const DEFAULT_PREFS: Prefs;               // profile "sidebar" (Modern default)
export const normalizePrefs: (raw: unknown) => Prefs;   // unknown keys dropped, known keys kept (author and locale included), out-of-range numbers clamped
export const applyProfile: (p: Prefs, profile: Profile) => Prefs;  // only profile and sidebarOpen may change
export const afterStop: (editing: Cursor, playing: { bar: number; tick: number } | null, transfer: boolean) => Cursor;
```
- [x] **Step 1: Write the failing test**
```ts
it("applyProfile changes only profile and sidebarOpen", () => {
  const p = { ...DEFAULT_PREFS, zoom: 130, view: "score" as const, tab: "review", overview: 200, pinned: ["tie"] };
  const q = applyProfile(p, "horizontal");
  expect(q.profile).toBe("horizontal");
  expect({ ...q, profile: p.profile, sidebarOpen: p.sidebarOpen }).toEqual(p);
});
it("afterStop keeps the editing cursor unless the user transfers it", () => {
  const cur = { track: 1, bar: 4, voice: 0, beat: 2, s: 3 };
  expect(afterStop(cur, { bar: 9, tick: 0 }, false)).toEqual(cur);
  expect(afterStop(cur, { bar: 9, tick: 0 }, true)).toMatchObject({ bar: 9, track: 1 });
});
it("normalizePrefs clamps and falls back", () => {
  expect(normalizePrefs({ zoom: 900, profile: "x" })).toMatchObject({ zoom: 200, profile: "sidebar" });
  expect(normalizePrefs("garbage")).toEqual(DEFAULT_PREFS);
});
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test workspace` fails: module `./workspace` not found.
- [x] **Step 3: Implement** the three functions above in `app/src/workspace.ts`; `state.ts` fills the existing `prefs` object with `Object.assign(prefs, normalizePrefs(JSON.parse(localStorage...)))`, so modules that import `prefs` keep one object; "transfer to playback" gets a command `cursorToPlayback` (no key) in `commands.ts`, group "Suono". `afterStop` is the rule `player.onStop` in `main.ts` already follows (it leaves `st.cur` alone); `onStop` calls it with `transfer` false so the behavior stays pinned.
- [x] **Step 4: Run test to verify it passes** `pnpm --dir app test workspace`; then `pnpm --dir app exec tsc --noEmit`.
- [x] **Step 5: Commit** `git add app/src/workspace.ts app/src/workspace.test.ts app/src/state.ts app/src/commands.ts app/src/main.ts` and `refactor: extract pure workspace helpers for profile switch and playback focus`
**Evidence:** `app/src/workspace.ts` (`DEFAULT_PREFS`, `normalizePrefs`, `applyProfile`, `afterStop`, `beatAt`), `app/src/workspace.test.ts` (22 tests, 20 mutants killed), `app/src/state.ts:prefs` built by `normalizePrefs`, `commands.ts` ids `profSide`, `profTop` and the new `cursorToPlayback`, `main.ts:player.onStop`, `app/e2e/workspace.mjs`.
Differences from the brief: `Prefs` lists every real field (`entryStep`, `dimVoices`, `topHidden`, `locale`, `author`), `afterStop` takes an optional `beatAt` callback so a transfer lands on the beat and not only on the bar, and `beatAt` is a pure helper of its own.

### Task 9: Per-track editing visibility is personal state
**Files:** Modify `app/src/model.ts` (new optional `Track.supports?: Show[]`; `Track.show` stays, read only as the initial personal choice), `app/src/workspace.ts` (`Prefs.trackShow`), `app/src/commands.ts:showAs`, `app/src/render.ts` and `app/src/view.ts` (read through `showOf`), `app/src/open.ts`, `app/src/snapshot.ts`; Test `app/src/workspace.test.ts`
**Interfaces:** Consumes `Prefs`, `Show` from `model.ts`. Produces
```ts
export const showOf: (prefs: Prefs, trackKey: string, supports: Show[]) => Show;
export const setShow: (prefs: Prefs, trackKey: string, v: Show, supports: Show[]) => Prefs;
```
`trackKey` is `Track.id`. The test keys below (`"0:Chitarra"`) are placeholders for ids.
- [x] **Step 1: Write the failing test**
```ts
it("falls back to both for a fretted track and staff for keys", () => {
  expect(showOf(DEFAULT_PREFS, "0:Chitarra", ["both", "staff", "tab"])).toBe("both");
  expect(showOf(DEFAULT_PREFS, "1:Piano", ["staff"])).toBe("staff");
});
it("ignores a stored choice the track does not support", () => {
  const p = { ...DEFAULT_PREFS, trackShow: { "1:Piano": "tab" as const } };
  expect(showOf(p, "1:Piano", ["staff"])).toBe("staff");
});
it("setShow does not touch the document-side supports", () => {
  expect(setShow(DEFAULT_PREFS, "0:G", "tab", ["both", "staff", "tab"]).trackShow["0:G"]).toBe("tab");
});
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test workspace`: `showOf` is not exported.
- [x] **Step 3: Implement** `showOf`, `setShow`; `newTrack` and the instrument change in `track.ts` set `supports` (`["staff"]` for keys, absent otherwise); `showAs` commands write `prefs.trackShow` and are disabled when unsupported; the renderer (`render.ts:advance,drawTrack,trackKey`) reads `showOf`; the importers and `experiments/parse.ts` are untouched because `show` stays in the document.
- [x] **Step 4: Run test to verify it passes** plus `tsc --noEmit` (finds every `.show` reader).
- [x] **Step 5: Commit** `refactor: keep notation and tab visibility in personal preferences`
**Evidence:** `app/src/workspace.ts` (`showOf`, `setShow`, `supportsOf`, `Prefs.trackShow`), `app/src/render.ts:display` (bound in `main.ts`), `commands.ts:showAs`, `model.ts:Track.supports`, `experiments/parse.ts`, `app/e2e/workspace.mjs`. `Track.show` stays in the document as the starting value; the key is `Track.id`. A personal choice is not an undo step and never marks the document dirty.

### Task 10: Composition tabs and per-session memory
**Dependency:** saving and reopening files (Spec 003). Last task of the plan (see Realignment): Step 0 introduces the document context.
- [x] **Step 0: Document context.** One `DocContext` object holds what is per document today (song, cursor, undo and redo, `file`, history session, save-session flags, experiments, recovery key). `state.ts`, `savefile.ts`, `history/session.ts`, `recoverysession.ts` and `experiments` read the active one. Tests first: two contexts keep their own history and flags after a swap; a swap never runs a write.
**Files:** Create `app/src/sessions.ts`, `app/src/sessions.test.ts`; Modify `app/index.html` (`<div id="doctabs" role="tablist">` above `#toolbar`), `app/src/state.ts` (`st` fields swap per session), `app/src/main.ts`, `app/src/style.css`
**Interfaces:** Produces
```ts
export interface Session { id: string; title: string; dirty: boolean; sync: "local" | "synced" | "behind"; pendingReview: number; track: number; scrollTop: number; zoom: number; }
export interface Workspace { tabs: Session[]; active: string; }
export const openTab: (w: Workspace, s: Session) => Workspace;
export const closeTab: (w: Workspace, id: string, confirmed: boolean) => { w: Workspace; needsSave: boolean };
export const moveTab: (w: Workspace, id: string, to: number) => Workspace;
export const activate: (w: Workspace, id: string, leaving: Pick<Session, "track" | "scrollTop" | "zoom">) => Workspace;
```
- [x] **Step 1: Write the failing test**
```ts
it("remembers track, scroll and zoom per tab", () => {
  let w = openTab(openTab({ tabs: [], active: "" }, s("a")), s("b"));
  w = activate(w, "a", { track: 2, scrollTop: 900, zoom: 140 });
  w = activate(w, "b", { track: 0, scrollTop: 0, zoom: 100 });
  expect(w.tabs.find(t => t.id === "a")).toMatchObject({ track: 2, scrollTop: 900, zoom: 140 });
});
it("closing a dirty tab asks first and does not close", () => {
  const w = openTab({ tabs: [], active: "" }, { ...s("a"), dirty: true });
  expect(closeTab(w, "a", false)).toEqual({ w, needsSave: true });
  expect(closeTab(w, "a", true).w.tabs).toHaveLength(0);
});
it("moveTab reorders without losing state", () => { /* a,b,c -> move a to 2 gives b,c,a */ });
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test sessions`: module not found.
- [x] **Step 3: Implement** the four pure functions; `state.ts` holds `sessions: Workspace` and `activate` makes the context of that tab the active one (not only `st.song`, `st.cur` and the undo stacks); tab strip shows title, a dot for `dirty`, a sync glyph and a count for `pendingReview` with no repository wording; drag to reorder; middle click and `Ctrl+w` close through `confirmDialog` and `closeAndKeep` for the document being closed. Keep the tab component free of window assumptions so a tab can later move to another window.
- [x] **Step 4: Run test to verify it passes** then Playwright: open two scores, edit one, confirm the dot on that tab only and that scroll and zoom come back per tab.
- [x] **Step 5: Commit** `feat: composition tabs with per-session track, scroll and zoom`
doccontext, sessions, docs, doctabs, tabactions, e2e two tabs, vitest 1786, 7 e2e

### Task 11: Sidebar tabs (Track tab), tab order, hints, search results
**Files:** Modify `app/src/main.ts:TABS,drawSidebar` (ids now `notation`, `song`, `review`; `song` becomes `composition`, stored value migrated in `normalizePrefs`), `app/src/workspace.ts`, `app/src/dialogs.ts:openSearch`, `app/src/commands.ts` (optional `desc?: string`), `app/src/track.ts` (extract the field list from `trackDialog` into an inline form); Test `app/src/workspace.test.ts`
**Interfaces:** Consumes `Prefs`. Produces (`Prefs` gains `tabOrder: string[]`, `tabHidden: string[]`)
```ts
export const TAB_IDS = ["notation", "track", "composition", "review"] as const;
export const visibleTabs: (p: Prefs) => string[];          // honors order and hidden; horizontal profile drops "notation"; never empty
export const sidebarTab: (p: Prefs, cursorContext: unknown) => string;   // returns p.tab if still visible; ignores the cursor
export const hintTabs: (sel: { hasTempo: boolean; hasComment: boolean; hasError: boolean }) => string[]; // tabs that get a discreet indicator
```
- [x] **Step 1: Write the failing test**
```ts
it("lists Notation, Track, Composition, Review in order", () => expect(visibleTabs(DEFAULT_PREFS)).toEqual(["notation", "track", "composition", "review"]));
it("horizontal profile drops Notation but keeps the rest", () => expect(visibleTabs(applyProfile(DEFAULT_PREFS, "horizontal"))).toEqual(["track", "composition", "review"]));
it("the selected tab does not follow the cursor", () => {
  const p = { ...DEFAULT_PREFS, tab: "review" };
  expect(sidebarTab(p, { onTempo: true })).toBe("review");
  expect(sidebarTab(p, { onError: true })).toBe("review");
});
it("a hidden selected tab falls back to the first visible one", () => expect(sidebarTab({ ...DEFAULT_PREFS, tab: "track", tabHidden: ["track"] }, {})).toBe("notation"));
it("hintTabs flags tabs without switching", () => expect(hintTabs({ hasTempo: true, hasComment: false, hasError: true })).toEqual(["composition", "review"]));
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test workspace`: `visibleTabs` is not exported.
- [x] **Step 3: Implement** the functions; rename the "Song/Brano" tab (`tab.song`) to Composition (`tab.composition`, both catalogs) and keep its content; the Review tab keeps the History panel as it is; the Track tab shows instrument, tuning, capo, MIDI and display (display writes `prefs.trackShow`); `draw` adds a dot to tabs from `hintTabs`; a command `showProperties` ("Mostra proprietà della selezione") opens the matching tab explicitly; search rows show icon (`icon(c)`), name, `desc` and group; `customize` mode lets the user reorder and hide tabs and restores defaults with the existing reset; add a keymap override `prefs.keys: Record<string,string>` read by `keymap` in `main.ts` (conflicts rejected by `bindKey(prefs, id, key): Prefs | { conflict: string }`).
- [x] **Step 4: Run test to verify it passes** plus Playwright: click a tempo mark, assert the active tab id is unchanged and the Composition tab has a dot.
- [x] **Step 5: Commit** `feat: track tab, tab order and explicit show-properties in the sidebar`
**Evidence (Task 11):** workspace.test.ts and nearby.test.ts RED for the missing helpers, then green; new trackpane.test.ts and keys.test.ts. Mutation checks: 34 mutants over the Task 11 functions of workspace.ts and nearby.ts, all killed after adding 5 tests (one mutant proven equivalent and the dead line removed). Full suite vitest 1411/1411, tsc clean, vite build ok, seven e2e ok. e2e workspace.mjs: a tempo mark near the cursor leaves the Track tab active and puts a dot on Composition, showProperties opens Composition, order and hidden tabs apply, a rebound shortcut works and the originals come back. Deviations: Track tab is a summary plus the existing dialog; desc filled for two commands only (see ledger).

### Task 12: Overview collapses to a thin strip, keyboard use, track reordering
**Files:** Modify `app/src/workspace.ts`, `app/src/main.ts` (`overview-grip` handlers), `app/index.html` (`tabindex="0"`, `role="separator"`), `app/src/overview.ts` (`data-track` rows draggable), `app/src/style.css`; Test `app/src/workspace.test.ts`
**Interfaces:** Consumes `Prefs.overview`, `overviewOpen`. Produces
```ts
export const STRIP = 30;
export const resizeOverview: (h0: number, dy: number, viewport: number) => { open: boolean; height: number };
export const overviewPx: (p: Pick<Prefs, "overview" | "overviewOpen">) => number;  // STRIP when collapsed, never 0
```
- [x] **Step 1: Write the failing test**
```ts
it("dragging below 50px collapses to the strip and keeps the last height", () => {
  expect(resizeOverview(172, 130, 900)).toEqual({ open: false, height: 80 });
  expect(overviewPx({ overview: 172, overviewOpen: false })).toBe(STRIP);
});
it("height is clamped to 80 and half the viewport", () => {
  expect(resizeOverview(172, -2000, 900).height).toBe(450);
  expect(resizeOverview(172, 10, 900).open).toBe(true);
});
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test workspace`: `resizeOverview` missing.
- [x] **Step 3: Implement** the pure helpers; collapsed state renders only the current-track row; the grip handles `ArrowUp`/`ArrowDown` (16px) and `Enter` to toggle; `Alt+ArrowUp/Down` on a focused track header calls the existing `moveTrackTo`; drag of a header reorders with a `dropline` as in `customize.ts`.
- [x] **Step 4: Run test to verify it passes** plus Playwright: drag the grip to the bottom, assert a 30px strip with one row; reload and assert height and collapsed state persist.
- [x] **Step 5: Commit** `feat: collapsible overview strip with keyboard resize and track reordering`
**Evidence (Task 12):** workspace.test.ts RED (`trackDropIndex` and the overview helpers missing), then green; overview.test.ts for the strip. Mutation checks: 21 mutants over the overview and reorder helpers, all killed after 2 added tests. vitest 1431/1431, tsc clean, vite build ok, seven e2e ok. e2e workspace.mjs: drag the grip to the bottom gives a 30px strip with no grid rows and the last height kept, reload keeps it, Enter, ArrowUp and ArrowDown behave, Alt+ArrowDown and Alt+ArrowUp reorder with focus kept, dragging a track name shows the dropline and reorders.

### Task 13: Status line beat and transport (pause, MIDI/audio state, external link slot)
**Files:** Create `app/src/status.ts`, `app/src/status.test.ts`; Modify `app/src/main.ts:refreshUi,transport`, `app/src/audio.ts` (add `pause()` that keeps `bar`/`tick`), `app/src/commands.ts` (`pause`)
**Interfaces:** Produces
```ts
export interface StatusInput { track: string; section: string; bar: number; bars: number; beat: number; beats: number; voice: number; string?: number; selection: number; }
export const statusParts: (i: StatusInput) => string[];     // order: track, section, measure, beat, voice, string, selection; empty parts omitted
export type OutputState = { audio: "ready" | "starting" | "error"; midi: "none" | "ready" | "error"; external: "off" | "connected" | "lost" };
export const outputLabel: (o: OutputState) => string;
```
- [x] **Step 1: Write the failing test**
```ts
it("statusParts reports beat after measure and drops empty parts", () => {
  expect(statusParts({ track: "Chitarra", section: "", bar: 3, bars: 16, beat: 2, beats: 4, voice: 1, selection: 0 }))
    .toEqual(["Chitarra", "Battuta 3 di 16", "Movimento 2 di 4", "Voce 1"]);
});
it("outputLabel names the failing path first", () => expect(outputLabel({ audio: "error", midi: "ready", external: "off" })).toMatch(/^Audio/));
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test status`: module not found.
- [x] **Step 3: Implement** `statusParts` (replaces the inline array in `refreshUi`) and `outputLabel`; transport gains Pause (position kept, next Play resumes there) and an output badge fed by `player`; the external timeline badge is hidden while `external === "off"`. Real-time MIDI recording is not added.
- [x] **Step 4: Run test to verify it passes** and `tsc --noEmit`.
- [x] **Step 5: Commit** `feat: status line beat, pause and output status in the transport`
**Evidence (Task 13):** status.test.ts RED (module missing), audio.pause.test.ts RED (`pause` not a function), then green. Mutation checks: 27 mutants over status.ts and the pause and output code in audio.ts, all killed after 3 added tests except one equivalent mutant (ledger). vitest 1453/1453, tsc clean, vite build ok, seven e2e ok. e2e workspace.mjs: the status line shows bar and beat, Audio ready is shown, pause keeps st.play and the cursor stays, the Pause button is pressed, Play resumes, Stop while paused clears the position.

### Task 14: Contextual position indicators
**Files:** Create `app/src/indicators.ts`, `app/src/indicators.test.ts`; Modify `app/src/view.ts` and `app/src/render.ts` (draw the cluster at the focused bar), `app/src/main.ts:view.over`
**Interfaces:** Consumes `Song`, `Cursor`, `sections()` from `sections.ts`, `voiceTicks`, `barTicks`. Produces
```ts
export type Category = "events" | "experiment" | "state";
export interface Indicator { category: Category; count: number; detail: string[]; overflow?: boolean }
export const indicatorsAt: (song: Song, bar: number, extra?: { experiments?: number; comments?: number }, max?: number) => Indicator[];
```
- [x] **Step 1: Write the failing test**
```ts
it("one events indicator however many events the bar has", () => {
  const s = song([{ tempo: 90, key: 2, section: "Strofa", repeatStart: true }]);
  const r = indicatorsAt(s, 0);
  expect(r).toHaveLength(1);
  expect(r[0]).toMatchObject({ category: "events", count: 4 });
});
it("an incomplete bar adds a state indicator, an empty plain bar adds none", () => { /* used < capacity -> category "state" */ });
it("never more than three; extras are folded into an overflow entry", () => {
  const r = indicatorsAt(song([{ tempo: 90 }]), 0, { experiments: 2, comments: 1 }, 2);
  expect(r).toHaveLength(2);
  expect(r[1].overflow).toBe(true);
});
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test indicators`: module not found.
- [x] **Step 3: Implement `indicatorsAt`** (default `max` 3, provisional, a named constant `MAX_INDICATORS`); the cluster is drawn next to the bar number, hidden during playback, click opens the measure editor (`ts`, `tempo`, `key`, repeat commands). Experiment stays empty until the experiments spec exists.
- [x] **Step 4: Run test to verify it passes** and a Playwright screenshot of a bar with tempo, key, section and an incomplete measure.
- [x] **Step 5: Commit** `feat: contextual indicator cluster at the focused measure`
**Evidence (Task 14):** indicators.test.ts RED (module missing), then green; commentsAt tests added in nearby.test.ts. Mutation checks: 37 mutants over indicators.ts and commentsAt, all killed after 3 added tests except two equivalent ones (ledger). vitest 1476/1476, tsc clean, vite build ok, seven e2e ok. e2e workspace.mjs: a bar with tempo, key, section, repeat and an incomplete voice shows two chips (events 4, state), a click opens the bar menu without moving the cursor, the chips disappear while playing. Screenshot checked.

### Task 15: Fixed measures per system
**Files:** Modify `app/src/workspace.ts`, `app/src/render.ts:breakSystems` (new optional `perSystem`), `app/src/view.ts:update`, `app/src/main.ts:drawScore`, `app/src/commands.ts` (`barsPerSystem…`), `app/src/state.ts` (not persisted across sessions); Test `app/src/workspace.test.ts`
**Interfaces:** Produces
```ts
export const fixedSystems: (bars: { repeatStart?: boolean; repeatEnd?: number; ending?: number[] }[], perSystem: number) => [number, number][];  // inclusive ranges covering every bar once
```
- [x] **Step 1: Write the failing test**
```ts
it("covers every bar once", () => expect(fixedSystems(bars(10), 4)).toEqual([[0, 3], [4, 7], [8, 9]]));
it("does not split an ending bracket from its repeat", () => {
  const b = bars(8); b[2].repeatEnd = 2; b[3].ending = [1]; b[4].ending = [2];
  const r = fixedSystems(b, 3);
  expect(r.every(([a, z]) => !(a > 3 && a <= 4) )).toBe(true);   // no system may start inside the 3-4 ending pair
});
it("perSystem of 0 or undefined means automatic", () => expect(fixedSystems(bars(5), 0)).toEqual([[0, 4]]));
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test workspace`: `fixedSystems` missing.
- [x] **Step 3: Implement `fixedSystems`** (a system may grow by the length of an ending group rather than split it); `breakSystems` uses it when `perSystem > 0`; commands "Battute per sistema: automatico, 2, 3, 4, 6, 8", temporary (reset on closing the tab).
- [x] **Step 4: Run test to verify it passes**; Playwright: set 4 per system, assert system count equals `ceil(bars/4)` on a score without endings.
- [x] **Step 5: Commit** `feat: temporary fixed measures per system`
**Evidence (Task 15):** workspace.test.ts RED (`fixedSystems` missing), then green with 9 cases. Mutation checks: 11 mutants over `fixedSystems`, all killed after 1 added test. vitest 1485/1485, tsc clean, vite build ok, seven e2e ok. e2e workspace.mjs: 4 per system gives ceil(bars/4) systems starting every 4 bars, 2 per system, automatic restores the layout, the setting is not stored in prefs, an ending pair is never split.

### Task 16: Interface scale, dark score option, side panel placement
**Files:** Modify `app/src/workspace.ts`, `app/src/state.ts`, `app/src/style.css` (`:root { font-size: calc(13px * var(--ui)); }` and sizes in `rem`/`em`), `app/src/view.ts` (score paper from `scorePalette`), `app/src/commands.ts` (`uiScaleUp/Down/Reset`, `scoreDark`, `sideLeft`), `app/src/main.ts:layoutChrome`; Test `app/src/workspace.test.ts`
**Interfaces:** `Prefs` gains `uiScale: number; scoreDark: boolean; side: "right" | "left"`. Produces
```ts
export const clampScale: (v: number) => number;                         // 0.8..2, step 0.1
export const scorePalette: (theme: "auto" | "light" | "dark", systemDark: boolean, scoreDark: boolean) => { paper: string; ink: string };
export const sideMode: (viewportWidth: number, sidebar: number) => "dock" | "overlay"; // overlay when score would be < 520px wide
```
- [x] **Step 1: Write the failing test**
```ts
it("score stays light under a dark interface", () => {
  expect(scorePalette("dark", true, false).paper).toBe("#fffdf8");
  expect(scorePalette("auto", true, false).paper).toBe("#fffdf8");
  expect(scorePalette("dark", true, true).paper).not.toBe("#fffdf8");
});
it("three scales are independent", () => expect(clampScale(5)).toBe(2));
it("narrow windows overlay the sidebar", () => { expect(sideMode(900, 262)).toBe("dock"); expect(sideMode(700, 262)).toBe("overlay"); });
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test workspace`: `scorePalette` missing.
- [x] **Step 3: Implement** the helpers and wire them; the print size scale is a separate field in Task 20; `ui scale` never changes `prefs.zoom`. HiDPI: `view.ts` already sizes the canvas with `devicePixelRatio`; verify with Playwright at `deviceScaleFactor` 1, 1.5 and 2 that a 1px barline is not blurred (compare screenshot pixel row).
- [x] **Step 4: Run test to verify it passes** and `vite build`.
- [x] **Step 5: Commit** `feat: interface scale, optional dark score and overlay sidebar`
vitest 1503/1503, tsc clean, vite build, cargo check, 7 e2e ok incl. DPR 1/1.5/2, mutation checks killed

### Task 17: Independent-structure setting and command gating
**Dependency:** group data model from Spec 001 (Rust core); this task adds only the flag and the rules, so the UI is correct when groups arrive.
**Files:** Modify `app/src/model.ts` (`Song.structure?: "shared" | "independent"`; `Song.groups?` reserved, absent means one shared group), `app/src/workspace.ts`, `app/src/commands.ts` (`enableIndependent`, `detachTrack`, `returnToShared`), `app/src/state.ts` (`prefs.allowIndependent`, default false); Test `app/src/workspace.test.ts`
**Interfaces:** Produces
```ts
export interface StructureRules { canEnable: boolean; canDetach: boolean; canReturn: boolean; editable: boolean }
export const structureCommands: (allow: boolean, song: { structure?: "shared" | "independent" }) => StructureRules;
export const returnToShared: (groups: Group[]) => { immediate: true } | { immediate: false; preview: string[] };  // never drops material
```
- [x] **Step 1: Write the failing test**
```ts
it("new compositions are shared and cannot detach with the setting off", () => {
  expect(structureCommands(false, {})).toEqual({ canEnable: false, canDetach: false, canReturn: false, editable: true });
});
it("existing independent groups stay editable with the setting off", () => {
  expect(structureCommands(false, { structure: "independent" })).toMatchObject({ editable: true, canDetach: false, canReturn: true });
});
it("returning needs a preview when groups differ", () => {
  expect(returnToShared([g("a", [4, 4], 8), g("b", [3, 4], 8)])).toMatchObject({ immediate: false });
  expect(returnToShared([g("a", [4, 4], 8), g("b", [4, 4], 8)])).toEqual({ immediate: true });
});
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test workspace`: `structureCommands` missing.
- [x] **Step 3: Implement** the rules; commands use `off:`; the preference is a checkbox in the application settings; enabling does not detach anything.
- [x] **Step 4: Run test to verify it passes**.
- [x] **Step 5: Commit** `feat: personal setting gating independent structures`
vitest 1521/1521, tsc clean, vite build, 7 e2e ok, mutation checks killed (1 equivalent)

### Task 18: Performance multitrack, read-only with Edit at written position
**Files:** Create `app/src/performance.ts`, `app/src/performance.test.ts`; Modify `app/src/audio.ts:performance_` (add `pass: number` to `Occurrence`), `app/src/main.ts` (view toggle `viewPerformance`), `app/src/commands.ts`, `app/src/view.ts` (read-only guard)
**Interfaces:** Consumes `performance_(song): Occurrence[]`. Produces
```ts
export interface PerfCell { bar: number; pass: number; start: number; dur: number }
export const performanceRows: (song: Song) => PerfCell[];                    // one row of expanded cells on the common time axis
export const editAtWritten: (cell: PerfCell) => { bar: number; pass: number; cursor: { bar: number; beat: 0 } };
export const isReadOnly: (mode: "written" | "performance") => boolean;
```
- [x] **Step 1: Write the failing test**
```ts
it("expands a two-time repeat and numbers the passes", () => {
  const s = song(4); s.bars[0].repeatStart = true; s.bars[1].repeatEnd = 2;
  expect(performanceRows(s).map(c => `${c.bar}.${c.pass}`)).toEqual(["0.1", "1.1", "0.2", "1.2", "2.1", "3.1"]);
});
it("a pass-2 cell leads back to the written bar and names the pass", () => {
  expect(editAtWritten({ bar: 0, pass: 2, start: 4, dur: 2 })).toMatchObject({ bar: 0, pass: 2, cursor: { bar: 0 } });
});
it("performance mode is read-only", () => expect(isReadOnly("performance")).toBe(true));
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test performance`: module not found.
- [x] **Step 3: Implement**; `edit()` in `state.ts` returns early with a hint when the active mode is performance; double click or the context entry "Modifica nella posizione scritta" switches to written and shows the pass in the status line.
- [x] **Step 4: Run test to verify it passes** and Playwright: toggle, try typing a fret, assert the hint and no undo entry.
- [x] **Step 5: Commit** `feat: read-only performance view with edit at written position`
vitest 1537/1537, tsc clean, vite build, 7 e2e ok, mutation checks killed (1 equivalent)

### Task 19: Written multitrack lanes and exploded overview (prototype)
**Dependency:** Task 17 and the group model. The spec requires prototype evidence before final design, so the deliverable is an alignment function, a lane renderer behind a flag, and a findings note.
**Files:** Create `app/src/lanes.ts`, `app/src/lanes.test.ts`; Modify `app/src/overview.ts` (render lanes when `song.groups` exists), `notes/prototype-exploded-overview.md` (findings)
**Interfaces:** Produces
```ts
export interface Lane { group: string; tracks: number[]; collapsed: boolean; cells: { from: number; to: number; x0: number; x1: number }[] }
export const alignLanes: (groups: Group[], anchors: { at: Record<string, number> }[]) => Lane[];   // lanes share x at anchors only
export const toggleLane: (lanes: Lane[], group: string) => Lane[];
```
- [x] **Step 1: Write the failing test**
```ts
it("lanes with different barlines align at the anchor and nowhere else", () => {
  const l = alignLanes([g("a", [4, 4], 8), g("b", [3, 4], 8)], [{ at: { a: 0, b: 0 } }, { at: { a: 4, b: 4 } }]);
  expect(l[0].cells.find(c => c.from === 4)!.x0).toBe(l[1].cells.find(c => c.from === 4)!.x0);
  expect(l[0].cells[1].x0).not.toBe(l[1].cells[1].x0);
});
it("collapsed groups keep their span", () => expect(toggleLane(lanes, "a")[0].collapsed).toBe(true));
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test lanes`: module not found.
- [x] **Step 3: Implement**, then record in `notes/prototype-exploded-overview.md` readability on a real score with two groups; no false barline correspondence between lanes. Collapsed state goes to personal prefs (`collapsedGroups`).
- [x] **Step 4: Run test to verify it passes**.
- [x] **Step 5: Commit** `feat: lane alignment for the exploded overview prototype`
vitest 1565/1565, tsc clean, vite build, 7 e2e ok, mutation checks killed, findings note written

### Task 20: Print settings and automatic pagination
**Files:** Create `app/src/printing.ts`, `app/src/printing.test.ts`; Modify `app/src/model.ts` (`Song.print?: PrintSettings`, stored in the document)
**Interfaces:** Produces
```ts
export interface PrintSettings { paper: "A4" | "Letter"; orientation: "portrait" | "landscape"; margins: { top: number; right: number; bottom: number; left: number }; scale: number; header: { title: boolean; artist: boolean; pageNumbers: boolean }; scope: "all" | "active" | { tracks: number[] }; show: Record<number, "both" | "staff" | "tab">; }
export const DEFAULT_PRINT: PrintSettings;             // A4, portrait, 15mm margins, scale 1
export const pageBox: (s: PrintSettings) => { w: number; h: number };      // printable mm after margins and orientation
export const paginate: (systemHeights: number[], boxH: number, headerH: number) => number[][];   // indices per page, never splits a system, never empty page
export const printTracks: (s: PrintSettings, active: number, count: number) => { track: number; show: "both" | "staff" | "tab" }[];
```
- [x] **Step 1: Write the failing test**
```ts
it("A4 portrait with 15mm margins prints 180 x 267 mm", () => expect(pageBox(DEFAULT_PRINT)).toEqual({ w: 180, h: 267 }));
it("landscape swaps the box", () => expect(pageBox({ ...DEFAULT_PRINT, orientation: "landscape" })).toEqual({ w: 267, h: 180 }));
it("paginate keeps systems whole and reserves the header on page 1", () => {
  expect(paginate([100, 100, 100, 100], 250, 40)).toEqual([[0, 1], [2, 3]]);
});
it("one system taller than a page gets its own page rather than looping", () => expect(paginate([400, 50], 250, 0)).toEqual([[0], [1]]));
it("printTracks: scope active ignores the editing visibility", () => {
  expect(printTracks({ ...DEFAULT_PRINT, scope: "active", show: { 1: "tab" } }, 1, 3)).toEqual([{ track: 1, show: "tab" }]);
});
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test printing`: module not found.
- [x] **Step 3: Implement** the four functions; `printTracks` defaults a track without an entry to `both` (or `staff` when it supports only staff), independent of `prefs.trackShow`; print scale is its own field and never reads `prefs.zoom` or `prefs.uiScale`.
- [x] **Step 4: Run test to verify it passes**.
- [x] **Step 5: Commit** `feat: print settings and automatic pagination model`
vitest 1601/1601, tsc clean, vite build, e2e ok, mutation checks killed (1 equivalent)

### Task 21: Print preview mode and PDF export
**Files:** Create `app/src/preview.ts`; Modify `app/src/view.ts` (offscreen render of systems at print scale using the existing `Ink` drawing), `app/src/commands.ts` (`pdf` loses `soon`; `layPage` is replaced by "Anteprima di stampa"), `app/src/main.ts`, `app/src-tauri/src/lib.rs` (command `export_pdf(path, pages)`), `app/index.html`, `app/src/dialogs.ts` (print dialog)
**Interfaces:** Consumes `paginate`, `printTracks`, `pageBox`. Produces `openPrintPreview(): void` and the Tauri command `export_pdf(path: String, svg_pages: Vec<String>) -> Result<(), String>`.
- [x] **Step 1: Write the failing test** (Rust, `cargo test` in `app/src-tauri`): `export_pdf` of two one-line SVG pages writes a file that starts with `%PDF-` and reports two pages (`/Count 2`).
- [x] **Step 2: Run test to verify it fails** `cargo test export_pdf` fails: function not defined.
- [x] **Step 3: Implement** preview as a separate mode (a read-only page stack; the editing score never shows page boundaries), dialog fields from `PrintSettings`, a per-track notation/tab choice, "Esporta PDF…" writing through `export_pdf`. Choose the PDF writer crate in this step and record it in the commit message.
- [x] **Step 4: Run test to verify it passes**; Playwright: open preview on the demo song, assert page count from `paginate`, export, open the PDF and check page count.
- [x] **Step 5: Commit** `feat: print preview and pdf export`
Done: vitest 1664, tsc clean, vite build, cargo test --lib pdf 8 passed plus the ignored real-pages test, all 7 e2e green. PDF writer: svg2pdf 0.13 on pdf-writer 0.12.

### Task 22: Musical automation lanes (tempo), closed by default
**Files:** Create `app/src/automation.ts`, `app/src/automation.test.ts`; Modify `app/src/overview.ts` (a composition lane under the section strip), `app/src/workspace.ts` (`Prefs.lanesOpen: string[]`, default empty)
**Interfaces:** Produces
```ts
export interface Segment { fromBar: number; toBar: number; bpm: number }
export const tempoSegments: (bars: { tempo?: number }[], fallback?: number) => Segment[];
export const laneSummary: (segs: Segment[]) => string;      // compact text shown when the lane is closed
```
- [x] **Step 1: Write the failing test**
```ts
it("starts at 120 when the first bar has no tempo", () => expect(tempoSegments([{}, {}, { tempo: 90 }, {}])).toEqual([{ fromBar: 0, toBar: 1, bpm: 120 }, { fromBar: 2, toBar: 3, bpm: 90 }]));
it("summary of one segment is a single value", () => expect(laneSummary([{ fromBar: 0, toBar: 3, bpm: 120 }])).toBe("♩ = 120"));
it("lanes are closed by default", () => expect(DEFAULT_PREFS.lanesOpen).toEqual([]));
```
- [x] **Step 2: Run test to verify it fails** `pnpm --dir app test automation`: module not found.
- [x] **Step 3: Implement**; expanding the lane edits `Bar.tempo` through `S.edit`, closing leaves the summary. Track-level MIDI lanes wait for the playback spec; general mixing automation stays out of scope. Note: the prototype has no tempo curve, so this task stops at stepped tempo.
- [x] **Step 4: Run test to verify it passes**.
- [x] **Step 5: Commit** `feat: collapsed tempo lane in the overview`
Done: vitest 1691, tsc clean, vite build, all 7 e2e green; 24 mutations killed.
