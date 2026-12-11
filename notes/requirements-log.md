# Requirements log

This is the public, evolving record of product requirements. Detailed designs
will live in `docs/specs/` after discussion and approval.

## Status of this document

All points in this log are discovery notes. They remain subject to
re-evaluation, further research, detailed design, and explicit approval. Their
presence here does not make them final specifications or implementation
commitments.

## Editing and presentation

- Professional notation and tablature editing on Linux.
- Optimize the primary entry workflow for musicians who think in strings,
  frets, techniques, tunings, and tablature, while maintaining synchronized
  professional standard notation.
- Treat tablature and notation as two editable views of shared musical meaning,
  not as a primary score plus a decorative derived staff.
- A vertical score view is sufficient for the first usable version.
- Parts may have independent visual and structural repetitions, coordinated by
  an explicit shared performance timeline.
- Tracks share an arrangement structure by default. Users may detach selected
  tracks into independent structure groups, then align those groups through
  explicit synchronization points and playback diagnostics.
- Avoid permanently visible side panels and dense global tool palettes when an
  operation can be expressed in the score's immediate context.
- When playback is stopped and a measure has editing focus, show a small,
  unobtrusive contextual handle. Hide it when the measure loses focus or
  playback starts.
- Clicking the measure handle opens a compact editor for properties including
  tempo from that point, meter, and exceptional measure duration. The handle
  itself should not permanently display those values.
- Applying a repeat command to a multi-measure selection places repeat markers
  at the selection boundaries and asks for the repeat count.
- Keep the repeat count directly editable without requiring the closing repeat
  marker to be deleted and recreated.
- Make toolbar contents and ordering user-configurable. Tools removed from a
  toolbar remain available through searchable commands and optional keyboard
  shortcuts.
- Provide focused default toolbar profiles without assuming that every musician
  needs every notation or technique control permanently visible.
- Provide two coherent workspace layouts over the same commands, iconography,
  terminology, shortcuts, and score view. One emphasizes configurable
  horizontal toolbars above the score; the other uses a more modern,
  context-sensitive arrangement.
- Treat layout selection as an application preference that never changes the
  document. New tools must remain available in both layouts even when their
  placement differs, and switching layouts must not feel like changing
  applications.
- Use one contemporary visual language for both layouts. The horizontal layout
  is a spatial and density alternative, not a reproduction of an obsolete
  visual theme.
- Insert multi-voice or multi-track clipboard content using one common maximum
  time span so every involved part remains aligned.
- Map paste destinations deterministically. Preserve source tracks in the same
  score unless the user selects destinations; require explicit mapping for
  differing track counts and prioritize musical pitch over literal string/fret
  position when tunings differ.
- Treat tuplets, irregular rhythmic groups, and grace-note groups as atomic
  selections. Visibly expand partial selections, and shorten or remove crossing
  sustained entities without inventing new note attacks.
- Distinguish clearing a beat, which preserves its time, from deleting its
  rhythmic event, which closes the gap only within the same measure.
- Preserve measure slices in multi-measure content paste without creating new
  measures. Reject the whole operation if the destination lacks enough
  measures; structural paste remains the explicit way to add measures.
- Keep structural measure blocks inside one global section and expand partial
  selections to contain complete repeat and alternate-ending constructs.
- Reject commands prepared for stale score revisions. Recompute transparently
  only when identities, scope, effects, and diagnostics remain unchanged.
- Let the command engine compute impact and a central policy require previews
  for hidden or risky effects; ordinary visible edits remain immediate.
- Use typed selections and semantic commands as the canonical editing model.
  Keep a future persistent-mode workflow possible as an advanced profile over
  the same commands, rather than implementing separate editing semantics.
- Prefer a discreet hybrid time display: show current elapsed time and total
  duration in transport controls, and show absolute elapsed time only on
  important markers and synchronization points.
- Treat displayed timestamps as values derived from the compiled structure and
  tempo map. Recalculate them after tempo, repeat, or structural edits.
- When a written marker is repeated, the linear performance timeline shows each
  occurrence with its own timestamp; the written score shows the timestamp for
  the currently selected or playing pass.
- Open fretted-string tracks with synchronized standard notation and tablature
  visible and editable together by default.
- Open compositions in Active track view by default, with an immediate Full
  score view that preserves focus and selection.
- Default new compositions to Shared structure. Enable independent structure
  groups explicitly without detaching tracks automatically.
- Provide written and performance multitrack representations when independent
  structures exist.
- Keep performance multitrack read-only for musical editing and return to the
  corresponding written object for changes.
- Use a continuous vertical score with automatic system reflow; keep printed
  page preview separate.
- Build modern and horizontal workspace profiles from one command, component,
  icon, and terminology system rather than separate interfaces.
- Use a tabbed modern sidebar for Notation, Track, Composition, and Review while
  placing notation tools in configurable upper toolbars in the horizontal
  profile.
- Keep command groups, favorites, tab order, and visibility customizable while
  retaining every command in search, menus, and shortcuts.
- Place a resizable structural and track overview above a persistent bottom
  transport. Prototype an exploded group view for independent structures.
- Defer real-time MIDI recording to a dedicated design rather than implying it
  through the first transport.
- Keep insertion, selection, and playback cursors distinct.
- Show a provisional maximum of three contextual indicator categories at the
  focused position: structure/events, experiment, and state.
- Distinguish measure structure, global events, and track events. Treat a
  same-part instrument change as a track event and simultaneous parts as
  separate tracks.
- Treat instrument, tuning, capo, and transposition changes as temporal musical
  configuration events. Preview pitch-preserving versus position-preserving
  transformations and reject ambiguous changes inside sustained notes.
- Prototype optional collapsed automation lanes for continuous musical and MIDI
  values; exclude general DAW mixing and effect automation.
- Keep the score light by default under a dark application theme and separate
  interface scaling, score zoom, and print size.
- Provide automatic print/PDF pagination in the first release; defer detailed
  manual engraving controls.
- Print the full composition, active track, or selected track subset with
  explicit per-track notation/tab output choices.
- Keep document musical/shared state separate from personal workspace state.
- Keep per-track editing visibility personal while storing representation
  capability in the document and print visibility in explicit output settings.

## Sections and reusable musical material

- Treat a named song section as a global part of the composition's form, such
  as an intro, verse, chorus, or solo. It contains the corresponding material
  for every structure group and track.
- Allow a section to appear multiple times as linked instances in the global
  arrangement. All instances reference the same musical material, so editing
  any one updates every linked occurrence consistently.
- Allow section instances to be moved, swapped, duplicated, and removed as
  complete arrangement blocks without copying and pasting disconnected measure
  content.
- Offer both `Duplicate linked`, which creates another occurrence of the same
  definition, and `Duplicate as variation`, which creates an independently
  editable named section based on the original.
- Retain historical provenance from a variation to its source section for
  comparison, without keeping an automatic propagation link.
- Moving or swapping a song section always applies to the complete section and
  all structure groups; it is not a track-local operation.
- Distinguish linked section instances from repeat notation: a linked instance
  is visible editable material at another location, while a repeat changes the
  performance path through written material.
- Provide an explicit `Detach` operation that turns one linked occurrence into
  an independent editable copy without changing the other instances.
- Make linking state and propagation scope visible before edits are applied,
  and keep linking, detaching, and propagated changes fully undoable.
- Allow a section definition to be frozen and explicitly unfrozen so completed
  material cannot be changed accidentally. The state applies to every linked
  occurrence, is saved, visible, attributable, and undoable, but is not a
  security permission.
- While frozen, reject all edits to the section's internal musical content,
  markers, and structure without partial mutation. Keep arrangement-only
  operations such as move, swap, linked duplication, and occurrence deletion
  available.
- A variation or fully detached copy made from a frozen section starts editable
  without changing or unlocking the source.
- Give every structure group a segment in every global section. Groups or
  tracks that do not play use correctly timed silence rather than disappearing
  from the arrangement.
- Do not allow song sections to contain other song-section instances in the
  initial model; section instances occur only in the top-level arrangement.
- Keep reusable track-local phrases conceptually distinct from global song
  sections; specify local linked fragments separately at a later stage.

## Collaboration and review

- Record authorship for meaningful musical and structural changes so users can
  understand who changed what, where, and when.
- Provide a musical revision view that compares notes, rhythms, techniques,
  structure, layout, track settings, and metadata rather than showing only a
  raw project-file diff.
- Allow comments and discussion threads to be anchored to stable musical
  objects, selected ranges, tracks, sections, or the whole score rather than to
  fragile screen coordinates.
- Support comment resolution and reopening while preserving the discussion
  history.
- Keep attribution, revision metadata, and comments usable in an offline local
  project. Future network synchronization and real-time collaboration must be
  optional layers over the same model.
- Design review operations so a proposed change can eventually be inspected,
  accepted, rejected, or selectively applied without bypassing musical
  validation and undo history.

### Initial exchange model

- Begin collaboration with a portable change-package file rather than requiring
  accounts, a server, or simultaneous network access.
- A change package records the project identity, base revision, author,
  timestamp, semantic musical operations, structural changes, and comment
  threads; it should not need to contain a duplicate of the entire score.
- Opening a change package presents a musical preview before anything is
  applied.
- From the first change-package version, provide `Apply all` together with
  selective acceptance or rejection of individual changes and coherent change
  groups.
- If the recipient's project no longer matches the package's base revision,
  identify conflicts by musical object and section instead of silently applying
  changes at stale positions.
- Treat change packages as untrusted input: validate structure, references,
  limits, and supported operations before showing or applying them.
- Use .scorec for portable change packages while hiding package mechanics
  behind Send changes, Changes received, Compare, Accept, Reject, and Reply.
- Permit multiple consecutive revisions in one package and reply packages
  without requiring the complete score.
- Keep comments and .scorec review available without versioning, while
  reserving permanent history, milestones, remotes, and historical restore for
  versioned compositions.
- Show meaningful musical revisions normally and technical repository events
  only in advanced diagnostics.
- Compare arbitrary available states and create a new revision for every whole
  or selective revert rather than rewriting history.
- Protect every named revision from automatic cleanup.
- Separate integrated History from pending Changes received.
- Apply view, comment, edit, and owner permissions to the whole composition;
  never add per-section or per-track access control.
- Let the owner choose review-required or direct collaboration. Fetched changes
  never alter an open composition before explicit local integration.
- Distinguish remote-verified, locally signed, and merely declared authors.
- Treat non-technical-musician usability as a gate: ordinary collaboration must
  not require Git, package, branch, hash, or merge knowledge.
- Reserve Reject for pending proposals. Reversing an integrated primary change
  creates a new previewed revision through a Keep my version workflow.
- Enforce whole-composition roles through protected references and provider
  policy in guided integrations. State clearly when an arbitrary remote cannot
  guarantee equivalent server-side protection.
- Store comment-only and review-state changes as hidden technical commits that
  do not consume musical-history retention.
- Make every .scorec self-contained offline for visual and playback comparison
  of its touched scopes and required structural context.
- Keep a compact append-only discussion audit in unversioned .score files,
  separate from unavailable musical history; permanent purge is explicit and
  destructive.

### Future synchronized collaboration

- Support project exchange through ordinary synchronized folders and
  drive-compatible storage without making a particular service mandatory.
- Detect concurrent file revisions and preserve both sides when safe automatic
  reconciliation is not possible.
- Plan a separate real-time collaboration layer in which multiple people who
  have the same project open can compose, comment, and observe remote edits.
- A future collaboration server must synchronize semantic musical operations,
  presence, selections, and comments while preserving offline edits and
  deterministic conflict handling.
- Keep both drive synchronization and real-time collaboration optional; local
  projects and portable change packages remain fully supported.

## File handling

- Read modern and legacy score and tablature formats directly.
- Save using a selected supported version rather than requiring a separate
  import/export workflow.
- Before a lossy save, show what will be deleted, approximated, flattened, or
  otherwise represented differently.
- Keep ordinary Save associated with the opened format and version; require an
  explicit semantic loss review on the first incompatible save. If the user
  remains in the external format, keep later saves non-blocking during that
  session and perform one complete native-consolidation check when its tab or
  the application closes.
- Keep a complete native session state while directly editing an external
  format. After the first accepted lossy save, mark native-only information
  discreetly without disabling its editing or playback.
- Use Save As to change the active format and Save a Copy to create another
  editable score file without changing the active session. Reserve Export for
  rendered or non-editable outputs such as PDF, images, MIDI, and future audio.
- Normalize external documents into Sashimi's visual language rather than
  imitating source-application layout. Preserve source layout only as optional
  round-trip data where safe.
- Use a versioned provenance-bearing interchange model between adapters and
  canonical Sashimi semantics. Re-read every write candidate and compare its
  actual semantics before replacing the destination.
- Keep musically relevant unknown data visible at its score position, list
  non-musical unknown data in the compatibility panel, and preserve harmless
  technical data silently while remaining fully inspectable.
- Version every adapter. Update official adapters with Sashimi; install and
  update external adapters manually in the first release. Permit unsigned
  adapters only through an explicit developer mode.
- Hide experimental writers unless the user deliberately enables them. Do not
  advertise a writer as supported until format/version-specific certification
  includes semantic round trips and validation in the target application.
- Permit cautious read-only or recovery opening of recognizable future format
  versions after bounded validation. Never overwrite such a source.
- Make reinterpretation by a newer adapter manual, semantically comparable,
  and protected by a safety revision where versioning exists.
- Store compact opaque payloads needed for functional round trip in `.score`,
  not the complete source by default. Offer full-source archival only as an
  explicit size-disclosed option.
- Give external-only documents persistent recovery but no portable full
  version history. Require migration to `.score` for Sashimi versioning.
- Preserve uninterpreted source data for conservative same-format round trips
  until an edit invalidates its association.
- Maintain a complete native working state for lossy external formats and offer
  it when the source is reopened. Never automatically delete a native state
  containing exclusive edits.
- Keep crash recovery separate from document revision history.
- Let the user's creation preference choose versioned or unversioned documents.
  A document created as versioned remains so until an explicit destructive
  detach operation removes its history.
- Provisionally package the current native state and a bounded Git history in
  one portable Sashimi document; exact storage and shallow-history mechanics
  remain under discussion.
- Fetch automatically when a private remote exists, but never apply or merge
  remote changes without an explicit user decision.
- Require private remotes, explicit invitations, acceptance, and owner-defined
  collaboration permissions. Never store credentials in project files.
- A collaborator detaching a copy creates an independent identity without
  changing the remote. An owner deleting versioning also deletes the remote and
  revokes access, while already downloaded copies remain outside Sashimi's
  control.
- Keep the current state and four preceding synchronized automatic revisions in
  a normal versioned composition. Always retain unpushed work and merge data;
  retrieve older synchronized history from the remote on demand.
- Keep revision-history objects packed and shallow inside a single-composition
  file. Named revisions and experiments may become remote-only after sync unless
  explicitly retained for offline use.
- Use `.score` for native compositions and `.scorep` for optional portable
  project exports.
- Use one private repository per versioned composition. Represent a versioned
  multicomposition project as a virtual application-managed entity whose
  project repository pins independently versioned compositions, initially
  through submodules. Member `.score` files may live anywhere in the user's
  filesystem and are mapped by stable identity.
- Discover authorized remote projects and compositions through a private
  Sashimi-managed catalog or an equivalent restricted manifest scan. Let users
  materialize remote-only compositions to chosen filesystem paths.
- Require explicit conversion before an unversioned composition joins a
  versioned multicomposition project.
- Keep crash recovery in persistent application state rather than inside the
  score file or discardable cache; default to three rotating states after two
  minutes of changed work.
- Default recovery/native-working-copy storage to 512 MB, configurable through
  a numeric MB/GB field with a 128 MB minimum. Never evict unrecovered or
  unsynchronized work merely to satisfy the quota.
- Create an automatic revision at clean closure only when musical state changed;
  use periodic checkpoints for recovery rather than history. Permit explicit
  named revisions and create safety revisions before destructive transitions.
- Consider a revision synchronized only after upload and verification of the
  exact remote object. Automatically push new revisions when possible while
  keeping fetch automatic and integration manual.
- Support guided hosted Git connections and an advanced arbitrary compatible
  remote. Protect concurrent opens and external file changes with read-only
  fallback and semantic comparison rather than silent overwrite.
- Handle imperfect inputs at three levels: normal open with diagnostics,
  bounded recovery saved only as a new file, or refusal when fundamental
  musical structure cannot be established safely.
- Defer the complete interaction design for named revisions, semantic merge,
  selective revert, permissions, and scoped A/B experiments to a dedicated
  revision specification.
- Store experiments as shared composition content using semantic differences
  anchored to immutable bases, not repository branches, stashes, or complete
  score copies.
- Allow dynamic alternatives and multiple compatible experiment groups with a
  single active combination saved in the composition.
- Keep derivation cumulative within one experiment group while never absorbing
  other simultaneously active groups.
- Let an explicitly scoped arrangement experiment move, duplicate, vary,
  detach, or remove section occurrences and change global markers.
- Apply linked-section propagation normally inside experiments; changing only
  one occurrence still requires explicit detachment.
- Route edits inside an active experiment to that alternative and edits outside
  its explicit scope to the Original. Require explicit scope extension,
  including structure-group expansion for duration-changing edits.
- Keep each alternative stable when the Original changes; updating from the
  Original is an explicit semantic merge.
- Present a small contextual square in an experiment scope and open the full
  alternative selector only on request. Support circular keyboard traversal and
  synchronized switching during playback.
- Switch structurally divergent alternatives during playback only at safe
  shared anchors; otherwise keep the change queued until a common entry or stop.
- Synchronize the saved active combination through attributable technical
  commits hidden from musical revision history, and pin its alternatives for
  local availability.
- Apply measure and section freezing independently inside each alternative.
- Consolidate one group through a three-way semantic comparison, named
  revision, atomic update, and recoverable group closure.
- Always export the Original. An experiment must be consolidated before it can
  appear in an external notation, print, MIDI, or future audio result.
- Require multitrack Standard MIDI and tempo-map-only Standard MIDI export in
  the first release. Defer audio rendering.

## Musical model

- Support pickup measures without artificial rests.
- Represent and validate a complementary ending measure while allowing
  intentional exceptions to be reported as warnings.
- Leave room for partial internal measures, cadenzas, changing meters, and
  independently aligned parts.

## Playback

- Provide reliable MIDI scheduling, routing, and library integration.
- Keep notation semantics independent from optional sound-generation systems.
- Ship an embedded cross-platform synthesis engine and offer a lightweight free
  General MIDI bank by default, with a curated optional bank catalog and an
  offline bundle. Never embed sound banks in composition files.
- Allow tracks in one composition to use presets from several installed banks.
  Store stable sound intent in the document and machine-specific paths,
  substitutions, and fallback mappings locally.
- Open with local fallback sounds when a requested bank is absent. Offer
  trusted catalog downloads through a discreet toast and persistent status;
  never download a file-provided arbitrary URL.
- Keep a published owner-controlled playback profile distinct from notation.
  Let collaborators use local overrides or propose semantic profile changes.
- Compile a destination-neutral semantic performance plan, then render it to
  the internal synthesizer, MIDI devices, file export, or future adapters.
- Support multiple destinations per track with machine-local latency profiles,
  compensation, calibration, and doubled-monitoring diagnostics.
- Start ordinary playback at the selection and continue; provide a distinct
  command that stops at the selection end. Never infer track solo from a
  musical selection.
- Reattack notes already sounding at a mid-composition launch point for their
  remaining duration after reconstructing prior musical state.
- End loops with a strict release and controller cleanup. Keep a separate
  practice mode with tempo progression after a configured number of loops.
- Keep metronome and precount independent. Permit an owner recommendation and a
  remembered per-user, per-song precount override.
- Display persistent non-musical temporal-fill symbols in incomplete used
  voices. Do not print or export them; allow explicit conversion to real rests.
- Separate written dynamics, continuous expression, and track balance. Offer
  deterministic optional humanization through one amount control.
- Monitor MIDI input through the active track for audition and step entry while
  deferring real-time recording.
- Export Standard MIDI File type 1 as the complete unrolled performance. Never
  provide a complete-song mode that silently omits written repeats.
- Insert leading silence for a pickup so the first complete measure aligns to
  an external bar grid.
- Export range markers as their start point only, without synthetic end-marker
  pairs. Keep repeated section names unchanged.
- Support instantaneous tempo changes and linear ramps. Defer arbitrary tempo
  curves.
- Allocate MIDI 1.0 channels dynamically for isolated expression and use
  additional ports when supported. Report every approximation caused by
  channel, port, or destination limits.
- Export a note-free tempo map containing tempo, meter, key, marker and section
  starts, pickup alignment, and the complete unrolled duration.
- Keep personal sound choices, routes, latency, practice state, caches, and UI
  state outside `.score` and musical revision history.

## DAW linking and synchronization

- Let Sashimi connect to a running digital audio workstation and stay in sync
  with it. The link is optional. Sashimi remains complete without it.
- Keep exact external-application priorities and comparative implementation
  research private. Public requirements remain adapter-neutral.
- Design the link around a DAW-neutral interface with one adapter per DAW, so
  adding a DAW does not change the score model.

### What synchronized means

- Transport follow: when the user presses play or record in the DAW, the score
  scrolls in the Sashimi window in time with it. Stop and pause are followed too.
- Position follow: when the user moves the external playback cursor back to an
  earlier bar, the Sashimi playback position moves with it.
- The position link works in both directions. Moving the playback position in
  Sashimi moves the DAW cursor.
- Project alignment: the two applications exchange the information needed to
  keep their projects consistent, so a bar in Sashimi corresponds to the same bar
  in the DAW project.

### Connecting and controlling the link

- Provide an explicit user action, for example `Connect and sync tempo map and
  bar grid`, rather than starting synchronization silently.
- Show the link state at all times: disconnected, connected, synchronized, or
  diverged.
- Detect when the two projects diverge, for example after a tempo or meter
  change on either side. Show where they diverge and let the user choose how to
  resolve it.
- Let the user turn synchronization off at any moment. Sashimi then keeps its own
  tempo map and bar grid untouched.

### Repeats on the DAW timeline

- The DAW timeline is linear. Repeats, endings, and linked section instances
  appear unrolled there, so each pass is laid out in performance order.
- Sashimi maps each DAW position back to a written measure and to the pass
  number. Following the DAW cursor through a repeat therefore highlights the
  correct written measure on every pass.
- Moving the playback position in Sashimi to a written measure on a particular
  pass moves the DAW cursor to the matching unrolled position.

### Connection layers

- Use two layers. A universal layer carries transport and position and works
  with any DAW that speaks standard MIDI synchronization. A per-DAW adapter
  layer carries what the universal layer cannot, such as the full tempo map,
  meter, bar grid, and markers.
- Standard MIDI synchronization alone is expected to be insufficient for the
  tempo map, meter, and section exchange. This must be confirmed during
  research.
- Evaluate each target application's control interfaces, scripting,
  extensions, and local protocols as candidate native adapters. No mechanism is
  chosen until private research and a prototype validate it.
- Do not commit to a mechanism for any DAW until its documentation has been
  read and a small prototype has proven it can report and set the required
  information.

### Information to exchange

- Tempo map, including tempo changes.
- Meter and measure boundaries, including pickups and exceptional measures.
- Mapping between score measures and DAW time, so a position in one is a
  position in the other.
- Section names and markers, where the DAW supports them.
- Loop and selection ranges, where the DAW supports them.

### Open questions

- Which side owns the tempo map and measure grid by default, and how the user
  switches that ownership.
- How detached track structure groups map onto the unrolled DAW timeline.
- Whether Sashimi itself should also run on macOS and Windows, since some of
  these DAWs may not run on Linux. The alternative is a network link between
  Sashimi on Linux and a DAW on another machine. Direction under consideration:
  keep the core and the DAW link portable so more platforms stay possible,
  without committing to additional ports yet.
- Which connection mechanism each DAW offers, and what each one can and cannot
  report. This needs research before any design is approved.

### Boundaries

- Linking does not turn Sashimi into a DAW. Sashimi does not host, record, or mix
  audio for this feature.
- The link must not require accounts, paid services, or network access beyond
  what the user sets up between their own applications.
- If the DAW disconnects, Sashimi keeps working as a standalone application.

## Product boundaries

- Sashimi is a notation and composition application, not a digital audio
  workstation.
- Audio-track importing, effect processing, amplifier simulation, multitrack
  mixing, and mastering are not product goals.
- Do not build an online score catalog, subscription content library, or store
  into the core product.
- Do not require accounts, paid connections, or external proprietary services
  for notation, tablature, supported file handling, MIDI playback, or other
  essential workflows.
- Optional network and AI integrations must be removable and must degrade to a
  complete local application when unavailable.

## Audio transcription (dropped)

Audio-to-notation and audio-to-tablature transcription were dropped from the
product direction on 2026-12-11. The discussion identified dependable
transcription of full chords and power chords as a requirement for a useful
feature. Existing evidence fell short of validating that workflow for Sashimi.

### Earlier exploration

- Capture a performance from an audio input for transcription into notation
  and tablature.
- Treat captured audio as part of a temporary transcription session, not as a
  synchronized track in the score.
- Preserve the untouched recording only while the transcription is being
  refined; apply cleanup and analysis settings to derived working data.
- Delete the temporary recording after the user confirms the transcription.
  Undo and later score editing operate on the resulting musical changes, not
  on retained audio.
- Use the selected track's instrument, tuning, capo, range, and existing
  musical context when choosing possible strings and fret positions.
- Provide configurable preprocessing and detection profiles for input gain,
  noise reduction, hum filtering, gating, onset sensitivity, pitch confidence,
  minimum note duration, and rhythmic quantization.
- Separate audio cleanup settings from musical interpretation settings so the
  user can refine detection without destructively changing the source capture.
- Let the transcription session choose whether tempo and bar placement come
  from the current score, a metronome used during capture, or tempo estimation.
- Develop transcription in three ordered capability levels:
  1. guided capture using the score's existing tempo, meter, and bar grid;
  2. assisted capture in which the user marks beats or taps a reference pulse;
  3. free capture with automatic estimation of tempo, tempo changes, meter, and
     probable barlines.
- The first transcription milestone includes count-in, input-latency
  calibration, selection of the target measure range, and adjustable rhythmic
  quantization.
- Free tempo and measure detection is explicitly deferred until guided
  transcription is dependable.
- Keep ambiguous fingering choices visible and editable instead of presenting
  uncertain transcription as fact.
- Treat monophonic transcription as the likely first milestone; reliable
  polyphonic transcription is a separate, substantially harder capability.

## Workspace profile choice

- Both workspace profiles (Modern sidebar and horizontal tools) are offered and
  the user chooses; the choice is personal application state.
- Modern is the default for new installations.
- Switching profiles preserves active track, measure, selection, and undo
  history.

## Implementation stack

- Prototype stack: Rust core with Tauri 2 and a TypeScript interface; notation
  and tablature rendered as SVG. The app lives in `app/`.
- The choice is provisional until the prototype validates rendering
  performance on dense scores, audio latency, and WebKitGTK behavior on Linux.
- Visual reference for the workspace: Guitar Pro 8, adapting from there by
  joint decision.

## Composition assistance

- Infer tonal context using surrounding measures while preserving manually
  declared key changes.
- Report probable modulations instead of silently changing declared notation.
- Highlight scale-compatible notes and harmonic context as suggestions only.
- Never block or silently correct notes outside the current scale.
- Plan for an optional AI assistant that proposes changes through structured,
  reviewable operations.
- Design AI integration around a provider-neutral connector interface rather
  than embedding musical behavior that depends on one vendor.
- For the first AI-capable release, prioritize connectors for a small set of
  widely used external assistants; expand to additional cloud and local models
  through the same interface.
- Let users supply and control their own provider accounts and credentials.
  Sashimi must neither resell access nor require a paid AI connection.
- Keep credentials in the operating system's secure credential storage and
  never inside score documents.
- Before sending score content externally, disclose the destination and the
  selected musical scope; apply proposed changes only through a visible review
  and confirmation step.
- Detailed AI workflows, provider priorities, context selection, and user
  experience are intentionally deferred to a dedicated design phase. AI may
  eventually become part of the normal composition workflow, but that role has
  not yet been specified.
- Keep the core musical model accessible through structured, validated,
  undoable operations so future assistants can work with it without bypassing
  notation rules or directly rewriting project files.
