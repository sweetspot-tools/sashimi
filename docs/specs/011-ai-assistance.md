# Spec 011 — AI assistance

Status: approved on 2026-12-11

## Intent

Sashimi should let musicians ask for an arrangement, a correction, or a
continuation from the score they are writing. The assistant works on request.
It returns musical proposals that the musician can listen to, revise, and
approve without interrupting the ordinary editing workflow.

Notation, tablature, editing, file handling, playback, and deterministic
harmonic guidance remain available offline and independent of AI. The
assistant uses models configured by the musician and has no authority to
apply a change or write a project file.

## Approaches considered

### Model-authored tablature

The model supplies pitches, rhythms, strings, and frets. This can express a
musically significant fingering directly, but makes every proposal depend on
the model solving the mechanics of the target instrument.

### Structured musical proposals with local realization

The model returns musical operations with explicit targets, pitches, and
durations. Sashimi resolves ordinary fingerings with its existing editing
logic and respects intentional string, fret, and technique constraints.
Chosen because it gives the model room to compose while keeping musical
validation and instrument rules in Sashimi.

## Invoking the assistant

One keyboard-accessible command opens the assistant for the current song.
The user chooses a standard mode and can add a free-text instruction.

- **Arrange** creates or reworks instrumental parts, including adding a track
  when the musician asks for an additional part.
- **Correct** explains suspected problems and proposes targeted fixes. Musical
  taste and departures from a scale are valid author choices.
- **Complete** continues a phrase or fills an unfinished passage.

Each standard mode defines a default task prompt and the kind of response
Sashimi expects. A request can use the default alone. A reusable personal
preset always derives from a standard mode and adds the musician's own
instructions and musical constraints. Instructions typed for a single request
apply to that request. For example, an **Essential bass** preset derives from
**Arrange** and asks for a sparse part that follows the kick drum.

## Request scope and context

Before sending, the user can choose the material to include. The time choices
are **Selection**, **Current measure**, **Current section**, and **Whole song**.
An active selection preselects **Selection**. With a caret and no selection,
the default is the **Current section**. Tracks are selected separately. All
tracks start selected, and changes to the track filter persist for the current
conversation, including when it is reopened.

The editable target and the context the model can read are independent. An
active selection sets the initial edit target using its musical level, time
extent, and tracks from Spec 002. If the musician selects two measures on
the guitar track and shares the whole verse across all tracks, the proposal
can edit guitar in those two measures. Without a selection, the current
section supplies the initial target. The musician can explicitly adjust the
target before sending. A request to add an instrument authorizes a new track
only when the target summary includes that operation and the time range for
the new material. Semantic expansion required by shared structure,
synchronization, or linked sections follows Specs 001, 002, and 004 and
requires explicit review before any operation using the expanded target.

The request contains a structured representation of the approved musical
scope, including relevant score identities and the timing, notation,
instrument, tuning, and structure facts needed to interpret it. It may
include read-only harmonic evidence from Spec 010 with its authored and
inferred facts distinguished. Analyses, summaries, and derived context use
only the approved sources for the current request, including the track and
time limits. When an analysis needs additional material, the request composer
shows that material as additional context for the user to approve before
sending. The same boundary applies to derived context from prior turns.
Resolved context uses the score state selected for this request, including
the proposal being revised when applicable.

A project and a song may each carry an optional creative note. Sashimi appends
the two notes as separate context blocks. Each populated note is included by
default and can be excluded separately before sending. The current request
takes priority over broader creative preferences, followed by the song note
and then the project note. Musical validity and the authorized scope govern
all operations. The project that opened the song supplies the default project
note. When the song is opened directly, the user can choose an associated
project before sending. With no project chosen, only the song note is
eligible. The context summary names the project whose note will be sent.

Beside **Send**, Sashimi shows the destination, the target, and the musical
context being included, including tracks, time range, notes, profile, and any
prior conversation material being reused. The user can change these choices
before sending. **Send** confirms the displayed request to the displayed
destination. A follow-up carries forward the conversation's track and profile
choices. The displayed scope governs each request, including requests to a
different provider. Previously shared material is eligible for reuse only
within the context displayed and approved for the current request. A
connector starts a fresh provider session if it cannot apply that boundary
to an existing session. The assistant initiates no requests on its own.

## Musical contract and provider boundary

Every request includes a Sashimi-authored prompt that explains how to read
the musical representation, identifies the editable target and references,
defines the permitted operations and response format, and requires playable
results. The selected mode, personal preset, free-text instruction, and
approved context are supplied separately so their roles are explicit.

Connectors carry a provider-neutral request and return a structured response
that describes a candidate semantic change set and optional explanation.
Provider output is treated as untrusted input. Sashimi resolves musical
identities, checks scope and dependencies, realizes playable fingerings where
needed, and validates every candidate through the same musical operations
used by the editor. A result outside the permitted scope or with impossible
constraints is diagnosed before it can become an applicable proposal. The
musician can revise the request or select another candidate.

The first release targets a small set of external connectors and a generic
connector to a model already running locally. Users configure their own
provider access. Credentials are stored through the operating system's
secure credential storage. Connections and provider availability are
independent of the ability to open and edit a composition.

## Preview, revision, and application

A proposal is a local, named preview anchored to the musical state from which
it was generated. Sashimi supplies a descriptive name so that the musician
can audition it next to its base or the Original and refer to it in a
follow-up. Every revision request produces a separate candidate, retaining
the earlier preview and recording which version it revises. A revision uses
the version currently being auditioned by default, including when that
version is an experiment alternative saved from only part of a proposal.
The musician can explicitly select a different named preview as the base.

The musician can audition the complete proposal or a compatible subset. Reuse
Spec 005's semantic review principles for individual and grouped changes.
Required dependencies are approved together. For example, creation of a new
bass track and the notes placed on that track form one coherent change.
Applying changes to the Original is an explicit, undoable semantic operation
against the current score. If the score moved on, Sashimi compares the
preview base, the proposed result, and the current target before applying
anything. Conflicts are shown for resolution.

**Save as alternative** uses the experiment workflow in Spec 004. The
experiment scope is confirmed, and the saved alternative receives the next
stable label with the proposal name as its optional name. A saved revision of
an experiment alternative becomes a new alternative in the same group, with
the earlier alternative recorded as its base. Activation, further edits,
consolidation, and export follow the experiment rules. Each saved alternative
uses the chosen set of approved changes. If a change requires an expanded
experiment scope, Sashimi presents the required expansion for confirmation
using the ordinary experiment workflow. If a revision was generated against
a preview that differs from the intended saved parent, Sashimi checks the
revision against that parent and shows any dependencies on changes absent
from it. Those dependencies require explicit approval before saving the
alternative. An Original-based proposal can be applied directly. To promote
a proposal based on an experiment alternative into the Original, save the
revision within that group and use the Spec 004 consolidation workflow.

Unapplied previews and conversation history persist automatically on the
device. For native songs they follow the stable composition identity across
moves and renames. External files use the working-copy association in Spec
003. If that association is ambiguous, Sashimi retains the history and asks
the musician to confirm the association before attaching it to a reopened
file. The retained base material allows a musician to audition an earlier
preview after editing the song. Local conversation messages and previews are
personal application state. Applied music and saved experiment alternatives
follow the existing document, history, and collaboration rules. Cross-device
conversation synchronization is outside the first release.

## Optional musical preferences

On first launch, Sashimi offers a skippable preferences step. The musician can
edit or reset the profile from settings at any time. Genres, artist and band
references, and optional notes about what the musician likes in a reference
are stored separately. The musician decides whether to include the profile in
each conversation. Sashimi shows that choice with the other request context
before sending and remembers it within the conversation.

The preferences step can combine three sources. Suggested entries only join
the profile after the musician confirms them.

- **Catalog.** Search an offline index built from openly licensed core
  artist metadata, with free-text entry for missing artists. After a selection
  the musician may ask an online affinity service for related artists.
  Listening affinity is a discovery aid. The musician can describe the
  musical traits they actually want as reference.
- **Streaming import.** When a supported connection is available, import
  candidate references on demand from the user's account. The user previews
  the list, confirms individual entries, and can repeat the import later.
- **Music folder.** The user selects a folder. Sashimi reads local audio tags
  and proposes artists and genres. Include this in the first release if the
  implementation produces useful suggestions from real-world libraries.

## Whole-song review

**Whole-song review** is a distinct mode for examining the composition as a
whole. The musician invokes it explicitly and sees the whole-song scope
before sending. Choosing **Whole song** as read context in another mode keeps
that mode's original edit target.

The mode can suggest changes to the arrangement, such as moving a section or
changing how a chorus recurs. A structural suggestion can become an editable
proposal when Sashimi can express it as validated semantic operations, preview
the affected section occurrences and playback structure, and present dependent
changes together for review. Other suggestions can be discussed in the
conversation.

Include this mode in the first release if Sashimi can deliver that review
workflow for a useful set of structural operations. The core first-release
modes cover musical content edits and new instrumental parts within the
approved target and can ship independently.

## Acceptance scenarios

1. A musician selects four measures and opens **Arrange** with an **Essential
   bass** preset. **Selection** is preselected and all tracks are included.
   They keep guitar and drums for the conversation and submit without typing
   an additional instruction.
2. The musician selects two measures and shares the full verse. A proposed
   transition can use the verse as context and applies only to the authorized
   target, subject to the existing semantic scope rules. With a selection on
   one track, the other shared tracks are available as reference. Harmonic
   evidence derived from material outside the shared verse or track filter
   requires a separate context choice before it is sent.
3. An arrangement includes new bass and changes to guitar. The musician can
   audition and accept only the bass. The track and its dependent notes are
   applied together, and invalid fingering or out-of-scope operations cannot
   be applied.
4. The musician asks for a simpler revision of a bass proposal. Both versions
   remain listenable and reappear when the song is reopened on the same
   device. Saving both to an experiment creates two named alternatives whose
   lineage follows Spec 004.
5. A user skips onboarding. They can edit and play a score without an account
   or network connection, configure a local model later, and use the same
   preview and semantic review flow.
6. A user imports artist candidates, confirms only two, and can later reset
   the profile. The selected references can be included or excluded at the
   request composer before sending.
7. If **Whole-song review** ships, a musician can request a structural
   review of the entire song. A supported section move shows the affected
   occurrences and can be auditioned before approval. In **Complete**, a
   request that reads the whole song still edits only its selected target.
8. A musician saves only the bass from a proposal that also changed guitar
   chords. Revising the saved alternative uses only the accepted changes as
   its base. When the musician revises the complete preview by name and
   saves against the same parent, any dependency on the omitted chords is
   shown for approval.
9. A song belongs to two projects with different creative notes. Opening it
   from one project selects only that project's note. Reopening the file
   directly leaves the project note excluded until the musician chooses one.
10. A moved native song reopens with its local conversation and previews.
    For a moved external file with an ambiguous working-copy match, Sashimi
    asks the musician to confirm the association before restoring the chat.
