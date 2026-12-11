# Spec 006 — Workspace, notation presentation, and layout

Status: approved on 2026-11-17

## Intent

Sashimi must provide a professional Linux-native writing environment that feels
immediately recognizable to musicians while enabling structural, experimental,
and collaborative workflows unavailable in conventional tablature editors.
Innovation must appear progressively through familiar notation, transport,
tool, and navigation concepts rather than through arbitrary interface novelty.

The first release centers on a polished continuous vertical score. Two coherent
workspace profiles arrange the same commands and components differently without
becoming separate applications.

## Goals

- Make tablature and standard notation equally editable and synchronized.
- Optimize normal work for one active track while preserving a dependable
  multitrack view.
- Support conventional shared structure and optional independent structures.
- Offer modern and horizontal-tool workspace profiles over one visual system.
- Keep the score central and advanced panels optional.
- Support keyboard-first work without hiding functions from mouse users.
- Provide clear editing, selection, playback, review, and diagnostic states.
- Scale correctly on Linux desktop environments and HiDPI displays.
- Produce useful automatic print and PDF layout in the first release.

## Non-goals

- Two separately implemented interfaces or visual identities.
- Arbitrary free-form panel docking in the first release.
- Professional manual engraving and page-layout control in the first release.
- Permanent exposure of every advanced tool and panel.
- DAW-style mixing, effects, or general-purpose automation.
- Final pixel styling before interactive prototypes exist.

## Design principles

### Familiar surface, progressive innovation

Musicians first encounter recognizable notation, tablature, transport, tracks,
tools, and shortcuts. Linked sections, independent structures, experiments,
semantic history, and collaboration appear through contextual and optional
flows. Sashimi breaks conventions through better work, not gratuitous placement
or terminology.

### Linux is primary

Sashimi must feel native rather than like a reduced port: fast startup, sharp
rendering, dependable MIDI and desktop integration, correct scaling, and
straightforward installation are product requirements. Quality is not judged
relative to other Linux applications.

### Music before chrome

The score owns the central space. Panels open on request, contextual controls
appear only where relevant, and workspace changes never alter musical content.

## Approaches considered

### Separate interfaces

Modern and horizontal layouts use separate implementations. This maximizes
freedom but guarantees behavioral drift and makes switching feel like changing
applications. Rejected.

### Shared components with curated layout profiles

Both profiles use identical commands, components, icons, terminology,
shortcuts, and document semantics. Each profile places them differently through
a curated arrangement and user customization. Chosen.

### Fully free docking

Every panel may be placed anywhere. This is powerful but difficult to discover,
test, restore, and support. Deferred as a possible advanced future capability.

## Document windows and tabs

One application window may contain several open composition tabs.

- Tabs show title, modified state, synchronization state, and pending-review
  state without exposing repository details.
- Tabs are reorderable and follow ordinary save behavior on close.
- Moving a tab into another application window is a future multi-monitor
  capability that the component model must not prevent.
- Each composition session remembers its active track, scroll position, and
  zoom independently.

## Primary score presentation

For fretted-string tracks, standard notation and tablature appear together by
default and both are directly editable. The user may show notation only,
tablature only, or both. This display choice never changes musical content.

The normal workspace opens in Active track view unless the user selected a
different default:

- Active track gives one part maximum writing space.
- Full score shows all selected tracks and structure groups.
- Switching preserves the focused musical position, cursor, and selection.

## Shared and independent structure

New compositions use Shared structure by default. All tracks share measures,
meter, repeats, and form in the familiar way.

A personal application setting controls whether the user can enable
independent structures and detach tracks into separate structure groups.
With the setting off, new compositions use Shared structure, and commands
that enable independent structures or create detached groups are unavailable
in either workspace profile. Existing independent groups remain readable,
editable, and playable in their saved structure. Returning an existing
composition to Shared structure remains an explicit composition operation.

Independent structures may be enabled at composition level:

- enabling them does not detach anything automatically;
- tracks or groups detach only through explicit commands;
- synchronization anchors coordinate independently written structures;
- returning to Shared structure is immediate only while every group remains
  compatible;
- otherwise Sashimi previews the transformations required and never discards
  material silently.

## Multitrack representations

Full-score editing offers two complementary representations when independent
structures exist.

### Written multitrack

Each group preserves its own measures, repeat signs, endings, and meter.
Shared anchors align groups while barlines may differ between anchors. This is
the normal multitrack editing representation.

### Performance multitrack

Repeats and endings are expanded over a common time axis. This representation
is for playback inspection, synchronization, and external timeline alignment;
it may show written material more than once and is not the primary notation
authoring view. It is read-only for musical content because several displayed
passes may refer to one written object. Activating material provides Edit at
written position, which returns to the written representation at the matching
object and identifies the selected performance pass.

The exact layout of independently written staves requires a prototype and must
remain readable without implying false measure correspondence.

## Continuous vertical score

The normal composition surface is a continuous vertical score without printed
page boundaries.

- Systems reflow automatically as available width changes.
- Zoom changes notation size and musical density, not a simulated paper sheet.
- Focused material remains visually stable during resizing and zoom.
- Indivisible repeats, endings, and other structures avoid unreadable breaks.
- The user may temporarily fix the number of measures per system.

Printed-page preview is a separate mode.

## Workspace profiles

The user chooses the workspace profile; it is a personal setting, never imposed
by the document. The Modern profile is the default for new installations.
Switching profiles preserves the active track, measure, selection, and
undo history.

### Horizontal tools

One or more configurable horizontal toolbars appear above the score. This
profile favors density, direct access, and users accustomed to broad notation
tool rows. It uses the contemporary Sashimi visual system rather than an
historical theme.

### Modern

The current direction is a single tabbed sidebar with clearer grouping and more
space than dense conventional palettes. Its exact permanent, collapsible, and
contextual behavior remains a visual-prototype decision.

Initial tabs are:

- Notation: duration, voices, techniques, and symbols;
- Track: instrument, tuning, capo, MIDI, and display;
- Composition: tempo, key, sections, markers, and global properties;
- Review: comments, received changes, and history.

The horizontal profile moves Notation tools into upper toolbars while reusing
the other tab contents on demand. New commands must remain reachable in both
profiles.

## Customization and command discovery

Toolbar contents and order, sidebar tab order and visibility, notation groups,
and favorites are user preferences. Every hidden command remains available
through menus, command search, and configurable shortcuts. Defaults can be
restored.

Icons remain compact. Readable group headings provide hierarchy; hover, touch
where relevant, and keyboard focus reveal command name and shortcut
immediately. The active command name remains visible in the panel. Search
results use icon, name, description, and synonyms. A permanent label on every
icon is deliberately avoided.

The sidebar never changes tab automatically as the cursor moves. Its selected
tab remains under user control while content inside that tab may follow the
current musical selection. Other relevant tabs may show a discreet indicator,
and Show selection properties opens the appropriate tab explicitly.

## Bottom overview and transport

A resizable bottom overview sits above a persistent compact transport.

- The overview collapses to a thin current-track strip.
- Dragging its upper border changes height.
- Size and collapsed state are remembered.
- Expanded content supports track selection, reordering, and a structural map.
- Everything remains keyboard accessible.

In Shared structure, the map uses one familiar common grid. With independent
structures it expands into one lane per structure group, nests tracks under
their group, and aligns lanes at synchronization anchors. Groups may collapse
to summaries. A performance-map alternative may show the expanded common
timeline. This exploded overview is a prototype direction, not final visual
approval.

The transport remains in the same bottom position in both workspace profiles
and includes play, pause, stop, bar and elapsed position, current tempo,
metronome, loop state, MIDI/audio status, and optional external timeline
connection state. Real-time MIDI recording is deferred to a dedicated design;
step entry and ordinary MIDI input do not imply a recording workflow.

A thin status line above the transport reports current track, section, measure,
beat, voice, string, and selection summary.

## Editing and playback indicators

Sashimi distinguishes:

- insertion cursor: the rhythmic, voice, and string destination for entry;
- selection: the objects affected by the next command;
- playback cursor: the currently sounding position.

Playback never silently moves the insertion cursor. Stopping returns focus to
the previous editing position unless the user explicitly transfers it to the
playback position.

## Contextual position controls

The focused position may show a small cluster of normally no more than three
indicators:

- Structure and events: measure structure, tempo, key, and track events;
- Experiment: active alternative or coincident-group count;
- State: comments, musical errors, warnings, or conflicts.

Indicators appear only when relevant and multiple events in one category do not
create unlimited icons. An overflow mechanism handles future categories. The
three-indicator limit is provisional and must be tested against real scores.

Position editing distinguishes:

- measure structure: meter, actual duration, pickup, barline, repeats, endings;
- global events from this position: tempo, key, section, marker, tempo curve;
- track events from this position: instrument, tuning, capo, transposition,
  and relevant MIDI state.

Tempo and BPM are one property. A performer changing instrument in the same
part is a track event; simultaneous or independent parts use separate tracks.

Instrument, tuning, capo, transposition, and related changes are temporal
musical configuration events, not playback-only automation. They affect
subsequent notation, sounding pitch, validation, and tablature context until
another event supersedes them. Creating or moving one over existing material
uses the established preserve-sounding-pitch versus preserve-position preview,
defaulting to sounding pitch. A configuration change cannot occur inside a
sustained or tied note whose meaning would become ambiguous; Sashimi requires the
musical boundary to be resolved explicitly.

## Musical automation

Point events appear through score indicators and the overview. Continuous
musical or MIDI values may use expandable lanes beneath the relevant track or
global timeline in the bottom overview.

- Lanes are closed by default.
- A lane may expand to use the bottom panel for precise drawing.
- Closing leaves a compact summary.
- Global tempo uses a composition lane; track-specific MIDI meaning uses a
  track lane.
- General mixing, effect, and production automation remains outside Sashimi.

This hybrid lane model is provisional and requires usability testing.

## Side panels

Only one detailed side-panel content area may be open at once. Selecting
another function replaces its content rather than accumulating panels.

On wide screens it reduces score width; on narrow screens it may temporarily
overlay the score. Width is adjustable and the active content can be toggled
closed. A right-side default with an optional left-side preference remains a
provisional low-priority choice, subject to the final modern-sidebar design.

## Themes and scaling

The interface supports light, dark, and follow-system modes. The score remains
light by default even under a dark interface so it preserves familiar reading
contrast and reflects printed output. A dark score surface may be offered
separately without changing document colors.

Three scales are independent:

- interface scale for text, controls, menus, and icons;
- score zoom for on-screen notation and density;
- print size for page output.

## Printing and PDF

The first release provides automatic page layout and preview with paper size,
margins, orientation, score size, basic header information, and automatic
system and page breaks.

It can output the full composition, the active track, or an explicitly selected
track subset. For every included track the export chooses notation only,
tablature only, or both. These output choices are explicit print settings and
do not reuse or modify each collaborator's editing visibility.

Manual professional engraving controls, forced system and page breaks,
advanced spacing, separate-part layout, and detailed publication control are
deferred. Automatic output must nevertheless be musically readable.

## Modal behavior

Normal writing favors direct score editing, contextual popovers, the sidebar,
and the bottom overview. Modal dialogs are reserved for guided creation,
destructive actions, format compatibility decisions, and choices that require
focused confirmation.

## Persistence boundary

The document stores musical and shared facts: structure mode, track order,
notation availability, events, markers, musical automation, and print/playback
settings.

Personal application state stores workspace profile, toolbar/sidebar
customization, active sidebar tab, overview height, score zoom, scroll
position, active track, collapsed overview groups, theme, and interface scale.
Per-track editing visibility of notation, tablature, or both is also personal.
The document stores which representations a track supports, while printing
uses its own explicit output selection.
Explicitly shared states defined elsewhere, such as the active experiment
combination, remain shared exceptions.

## Remaining design work

- Prototype the modern sidebar, including permanent versus collapsible rail.
- Prototype written multitrack layout with independent structures.
- Prototype exploded overview and performance-map switching.
- Test contextual indicator count and collision behavior.
- Test musical automation lanes against direct score editing.
- Validate continuous reflow, cursor stability, HiDPI scaling, and automatic
  print layout with realistic dense scores.
- Define exact focus order, accessible names, contrast, and screen-reader
  behavior.

## Approval

Approved for implementation planning on 2026-11-17. The sidebar, independent
multitrack, overview, contextual-control, automation-lane, reflow, scaling, and
printing prototypes listed under Remaining design work must produce evidence
before final mechanics or visual design are fixed for production.
