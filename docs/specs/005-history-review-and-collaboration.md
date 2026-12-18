# Spec 005 — History, review, and asynchronous collaboration

Status: approved on 2026-11-17

## Intent

Sashimi must let musicians understand who changed what, compare musical states,
comment, restore earlier work, and review other people's changes without
learning Git. The first collaboration model is asynchronous through private
remotes or portable change packages. Real-time editing remains future work over
the same semantic operation model.

## Goals

- Present history as musical work sessions and milestones.
- Compare arbitrary available states through notation and tablature.
- Accept, reject, discuss, or selectively apply incoming changes.
- Restore whole or partial content without rewriting previous history.
- Anchor shared discussions to stable musical identities and revisions.
- Support remote and account-free portable collaboration.
- Hide technical repository events from ordinary musician workflows.
- Remain useful, with explicit limits, when versioning is disabled.

## Non-goals

- Exposing commits, hashes, branches, rebases, or merge terminology normally.
- Real-time presence, remote cursors, simultaneous editing, or live streaming.
- Permissions that vary by track, section, experiment, or musical object.
- Fixing the final visual design of history and review.
- Replacing recovery and ordinary undo with revision history.

## Guiding usability principle

The internal model may be sophisticated, but the default interface uses
ordinary language: Send changes, Changes received, Compare, Accept, Reject,
Reply, and Return to this version.

The .scorec extension and Git concepts are implementation and filesystem
details. Advanced diagnostics may expose technical events, but ordinary flows
must never require that knowledge. Every review flow must be validated through
simple prototypes from a non-technical musician's perspective. The early review
mockup approved only this principle, not its appearance or composition.

## Approaches considered

### Git objects as the user model

History, branches, and merges map directly to Git. This is technically direct
but forces repository mechanics onto musicians and makes selective musical
review difficult. Rejected.

### Semantic revision layer over Git

Sashimi presents musical revisions, proposals, comments, and semantic conflicts.
Git supplies identities, transport, integrity, and storage underneath.
Technical commits remain hidden from normal musical history. Chosen.

### Separate proprietary history store

Sashimi implements independent revision and merge storage and uses Git only as a
remote archive. This duplicates integrity, history, and synchronization.
Rejected.

## Revision history

Ordinary history is a chronology of meaningful musical revisions.

- Automatic revisions follow the editing-session rules in Spec 003.
- Named revisions and consolidation milestones are prominent.
- Each revision shows author, date, session duration when known, affected
  sections, tracks, ranges, and a concise musical summary.
- Filters cover author, track, section, and period.
- Expansion reveals semantic operations and discussions.
- Synchronization, active-combination, maintenance, and packing commits remain
  hidden normally and available only in advanced diagnostics.

Named revisions are immutable musical milestones. Their title and description
may change without changing the referenced state. They may be marked important
and are always protected from automatic cleanup. With a remote, content may
become remote-only under Spec 003 while identity and metadata remain visible;
without a remote, it remains embedded in the .score.

## Comparing musical states

Any two available states may be compared: current and historical work, two
milestones, local and remote work, a composition and .scorec, states before and
after consolidation, or divergent author work.

Comparison is read-only until acceptance or revert begins. Notation and
tablature are synchronized views of one semantic diff.

The initial direction is adaptive:

- simple note, rhythm, technique, text, and property changes use an overlaid
  score with additions, removals, and replacements identified;
- inserted measures, moved sections, changed meter, or incompatible repeat
  paths use an aligned side-by-side view;
- playback offers before, after, and alternating results;
- color is never the only distinction.

This must be prototyped. If it is too complex, one consistent side-by-side
comparison is the accepted simpler fallback.

## Reverting

Revert never rewrites or deletes history. It creates a new semantic change that
restores selected earlier content.

The user may restore a complete composition, section, track set, measure range,
or individual compatible change. Sashimi visibly expands a restore to include
required dependencies, or rejects it atomically when coherence cannot be
preserved. It never creates invalid rhythm, dangling identities, or
unsynchronized structure to satisfy a narrow selection.

## Comments and discussions

Comments are shared .score content and may attach to a stable note, beat,
measure, range, track, section, whole composition, semantic change, or revision.

- Threads record author, time, replies, and open, resolved, or reopened state.
- Changed context does not silently relocate a comment; the original revision
  remains identified and current differences are reported.
- Deleting referenced material retains the thread against removed content.
- Comments are excluded from every musical, print, MIDI, and future audio
  export.
- Author edits and deletion remain visible in advanced history.
- Removing a parent comment does not remove replies.
- Writers may resolve and reopen threads.
- Owner moderation leaves an auditable tombstone.

## Whole-composition permissions

Permissions always cover the complete composition:

- Can view;
- Can comment;
- Can edit;
- Owner.

The owner may designate who can approve proposals when required. This remains
an advanced sharing option, not a musical-area permission.

## Remote collaboration modes

The owner selects one mode.

### Review required

Editors publish proposals. Only the owner or designated reviewers integrate
them into the primary remote state.

### Direct collaboration

Editors may publish primary versions. Fetch remains automatic, but an open
local composition changes only after explicit review and integration.

In both modes, received work enters local review. Compatible changes may be
combined into a proposed result, but application remains manual.

Reject applies only to proposals that have not entered the primary remote
state. A fetched primary version cannot be erased: Keep my version prepares and
previews a new inverse semantic revision, then publishes it after confirmation.
Leaving the local composition unchanged is permitted but marks it divergent
until reconciliation.

Guided provider integrations configure private repositories, protected primary
references, and separate protected paths or references for proposals and
comments. Can comment cannot advance musical state. Sashimi validates semantic
authorization in addition to repository validity. On an arbitrary Git remote,
the application enforces roles locally but can guarantee server-side
enforcement only when equivalent protections are configured; Sashimi reports
that limitation explicitly.

## Incoming proposals

History contains integrated work. Changes received contains remote proposals,
.scorec packages, review discussions, and unresolved conflicts. A discreet
indicator reports pending proposals without interrupting composition.

Review groups work by section, track, measure, and operation. The user may
accept all, reject all, or decide coherent groups and individual compatible
changes. Preview always precedes application.

For partial review:

- accepted changes are applied together in one revision;
- undecided or rejected changes remain with the proposal;
- explanations and correction requests may be added;
- Reply generates the remote response or .scorec automatically;
- the proposal remains open until all changes are decided or it is explicitly
  closed.

Applying a proposal creates the safety revision required by Spec 003.

Comment-only changes, review decisions, and proposal-state changes use
attributable technical commits. They are pushed normally but hidden from
musical history and do not consume the four-revision musical safety window.

## Semantic conflicts

Conflicts are identified by musical identity and meaning: different changes to
one note or property, incompatible measure or section structure, competing
section moves, delete-versus-edit, and incompatible tempo, meter, repeat, or
ending changes.

Each conflict shows authors and musical previews. The reviewer may select one
result, construct a manual result, or defer it. The normal interface never uses
ours, theirs, heads, or branches.

## Portable change packages

The .scorec extension identifies a portable Sashimi change package containing:

- composition identity and base revision or content fingerprint;
- one or more consecutive author revisions grouped as one proposal;
- semantic musical and structural changes;
- connected comments and replies;
- declared author and provenance;
- minimum base content needed for safe comparison.

It need not duplicate the complete composition, but it is self-contained
offline for visual comparison and playback of every touched scope. It includes
the required before and after material, tempo and structural context, and
dependencies even when the recipient lacks the base revision and remote
access. Matching identity and ancestry opens review directly. Divergence
triggers semantic comparison and reconciliation; unsafe mapping is refused.

Packages may form reply chains. The interface presents only Reply; internally a
response may carry decisions, explanations, comments, corrections, and the
resulting revision. Packages are untrusted, bounded, validated, and never
execute embedded code or repository configuration.

## Attribution and trust

Each installation has a local author profile with name and optional email.
Sashimi distinguishes identity verified through a remote, a package signed by a
known local identity, and an author merely declared in package metadata.

Unverified packages may be compared, but trust is shown before application.
Credentials and private keys stay in operating-system secure storage and never
enter .score, .scorep, or .scorec.

## Unversioned compositions

Comments and .scorec review remain available without persistent versioning.

- Comparison uses composition identity and content fingerprints.
- Application first creates protected recovery data and remains undoable in
  the current session.
- Persistent timelines, milestones, remotes, and historical selective restore
  are unavailable.
- Sashimi may offer versioning but never enables it implicitly.

An unversioned .score retains a small append-only discussion audit containing
comment edits, resolutions, reopenings, and deletion tombstones. This is not
musical revision history and cannot restore score content. Ordinary cleanup
never removes it. The owner may permanently purge a complete discussion only
through an explicit destructive operation that explains the audit loss.

## Real-time collaboration boundary

Real-time presence, selections, simultaneous operations, reconnection, and a
collaboration service belong to a later specification.

This design preserves that path through stable operation identities, authors,
bases, deterministic validation, incremental proposals, and comments
independent from screen coordinates. Local files, portable packages, and
asynchronous remotes remain functional without a live service.

## Storage and integrity

- Musical revisions and technical commits are separate presentation categories
  over one integrity-checked history.
- Technical commits do not consume the four-revision musical safety window.
- Unpushed revisions, pending proposals, unresolved conflicts, protected named
  revisions without a remote, and required merge bases may not be pruned.
- Remote-only content retains enough local metadata to explain downloads.
- Apply, reject, revert, conflict resolution, comment changes, and proposal
  closure are attributable and atomic.
- Invalid or incomplete operations leave the composition unchanged.

## Remaining design work

- Prototype overlaid and side-by-side semantic comparison. **Done (2026-12-15).** Both layouts were built on the same `Change[]`
  (`app/src/history/compare.ts`, `compareView.ts`, Playwright `app/e2e/compare.mjs`, screenshots from that run in
  `docs/specs/evidence/005-compare-overlay.png` and `005-compare-side-by-side.png`: the demo song after a one-note edit in bar 2). Decision: keep both. The overlay is the default for
  edits that leave the structure alone (notes, rhythm, techniques, text, tempo); side-by-side is chosen when measures are inserted
  or removed, a section moves, the meter changes, repeats or endings differ, or a track is added or removed. The user can switch
  either way. Every change carries a glyph and a word (`+ added`, `− removed`, `~ changed`, `↦ moved`); colour only reinforces it.
  The overlay draws the marks of both sides on the new score, because the structure is the same. Side-by-side scrolls the two
  scores in proportion, which is enough while the two sides have similar length; aligning by bar is future work.
- Define compact History and Changes received information architecture. **Prototype shell built (2026-12-16); layout not fixed.**
  The Review tab of the sidebar holds three sub-tabs, History, Changes received and Comments (`app/src/history/reviewPanel.ts`, view models in
  `panels.ts`, every term in `strings.ts` over the two locale catalogs; Playwright `app/e2e/proposals.mjs`, screenshot in
  `docs/specs/evidence/005-review-panel.png`). Changes received carries a discreet count and a line of text, never a modal. A proposal shows who sent it
  and how far that is verified before anything else, lists its changes one by one with Accept and Reject, and offers Compare, Apply the accepted changes,
  Reply and Close without deciding; Apply stays disabled until the result of what is accepted has been shown in Compare, and shown again after any new
  decision. The prototype has **not** been tried with a musician who does not know Git: that is still required before the layout, the labels and the
  position of the actions are fixed.
- Specify dependency expansion for partial acceptance and revert. **Prototype for revert done (2026-12-15)**, partial acceptance
  reuses it in Task 11. Rule: take the semantic differences between the current and the earlier state, pick the ones the selection
  names, apply them to a copy and validate. If the result introduces an invalid rhythm, a dangling identity or an unsynchronized
  linked section that the current state did not have, add the unselected differences closest to the failing one and try again:
  first those in the same measure, then those of the same linked section, then the structural ones (measures and tracks added,
  removed or moved). The added differences are reported to the user as "also restored". If nothing is left to add and the result is
  still invalid, the whole restore is refused and names the differences that block it. Measures and tracks of a selection are those of
  the earlier state; a measure that exists only now is addressed by its present position. Evidence: `app/src/history/revert.ts`,
  `revert.test.ts`. Open: the structural ring can pull in more than the user expects (a re-added measure brings the earlier content of
  every track), so the interface must show the expansion before confirming.
- Define signing-key lifecycle and trust presentation.
- Measure .scorec size across realistic histories. Prototype result, on a synthetic history (a song of 40 bars and 3 tracks, 31,469 bytes
  as `.score` text, 7,155 deflated; every revision adds one note): a proposal of 1 revision is 2,019 bytes of JSON, 746 deflated; 3 revisions,
  4,203 and 1,250; 10 revisions, 11,856 and 2,782; 50 revisions, 47,822 and 9,507; 200 revisions, 95,877 and 14,160. The size grows with the
  number of changes (about 0.5 KB of JSON and 70 bytes deflated per change) while the context stops at the whole song (40 bars after 50
  revisions), so a package never carries more than the song plus its changes, and deflate gives four to seven times less. No budget is fixed
  yet. The reader's limits are far above this (32 MiB the file, 128 MiB declared uncompressed, 100,000 changes, 16 entries) and can only be
  tightened once real histories exist. Open: edits that restructure bars carry whole bars in their changes, so the measure must be repeated
  on real histories after Task 16. Evidence: `app/src/history/package.test.ts` (`size is recorded, not asserted`, run with `--silent=false`),
  `crates/changes/tests/package.rs`.
- Design real-time collaboration after asynchronous collaboration is proven.

## Approval

Approved for implementation planning on 2026-11-17. The semantic-diff,
information-architecture, signing, dependency-expansion, and package-size
prototypes listed under Remaining design work must produce evidence before
their mechanics or final interface are fixed for production.

## Composition identity in the prototype

The identity of a composition is the document identity that the `.score` container already writes at the first save, keeps across saves and
replaces on Save As and on duplicate (Spec 003, `NativeDoc.id`, read as `SourceProfile.identity`). A `.scorec` carries it, and a package with
another identity is refused. Two files with the same title and artist are two compositions. A document that has not been saved as `.score`
(a new one, or an import) has no identity yet: until it has, the identity of the first package accepted, or the fingerprint of its first
version when it sends, stands in, and a package carrying the identity the file receives later is still accepted. Nothing was added to the file format.

## Unversioned compositions in the prototype

Until the lasting history of Spec 003 is stored in the `.score` (plan 005, Task 16), every composition is unversioned: the revision list lives
in memory for the session and `offersVersioning` is true for every song. Applying accepted changes first copies the song as it is into
protected recovery data (a copy in memory for the session, and the document's regular recovery write as far as the disk allows), and the
application stays one undoable change. If the recovery data cannot be written, nothing is applied. The Comments sub-tab adds, replies to,
resolves, reopens, edits and removes comments; these do not go through the undo list, so undoing music never takes comments away. A record of
edits, resolutions, reopenings and removals stays with the discussion and is read in words. Deleting the whole discussion first says that the
record cannot be brought back, and the music is untouched. Moderation by the owner, which leaves a tombstone, waits for roles in the interface.

## Technical revisions in the prototype

The history of a versioned `.score` (Spec 003) holds two categories in one integrity-checked chain. Musical revisions are what the history
panel lists. Technical revisions record a comment-only change, a review decision or a proposal state: they carry the head's music unchanged
and a small payload beside it, name their author and time, and are hidden from the musical list. They do not count in the four-revision
safety window and are never pruned. The category is the entry's own field in `history/meta.json`, not a word in the commit text, and the
checker refuses an entry whose tree disagrees with it. A state equal to the head's never makes a second musical revision, even after
technical revisions in between. Every commit is built on a copy, checked, and only then replaces the history, so a failed commit leaves the
document as it was. What may be pruned is decided by the retention rule of Spec 003 (`retained`) with the protected revisions (unpushed,
pending proposals, unresolved conflicts, named without a remote, merge bases) added to the kept set. The chain is one line: the separate
reference for technical commits that the remote needs belongs to Task 17.

## The history in the file, in the prototype

A `.score` is versioned when it carries a history (`history/meta.json` and `history/pack`). Opening such a file brings the history back; a file
without one is unversioned, and the History tab offers "Keep the history of this composition" with a plain warning that the names and e-mail
of the authors travel with the file. That choice is the only way a document becomes versioned: nothing turns it on by itself, and for now it
cannot be turned off. Every Save of a versioned document sends the revisions of the session with the music. The container adds the new ones,
updates names and flags of the known ones, and applies the four-revision window of Spec 003; the app drops the revisions the file did not
keep. The application keeps its own revision id in the entry, so a comment anchored to a revision stays anchored. A history-only write
(clean close, replacing the document, naming a version) leaves the music, the identity and the lock of the file as they were. With unsaved
edits a close writes nothing: revisions made before it (a package sent, a proposal applied, "Go back here") carry music the user is
discarding, and none of it enters the file. The music save and the history writes of one file go one after the other, each starting from
the fingerprint the previous one left. Opening a file checks its history (every revision resolves to its state, one entry per revision and per
application id) and refuses one that does not check out. Save As and Save a Copy write the whole
history into the new file, which has its own identity. Revisions whose content lives only on a remote are not shown yet.

## The remote in the prototype

The remote is an interface and not a transport: it holds a primary reference and named proposal references, and a real server, a Git host or a
shared folder plugs in behind it later, with credentials from the operating system's store. Fetching only reads. It checks what arrives (a
bounded pack, a commit whose tree holds a state), says whether the remote primary is the local head, behind it, ahead of it or divergent, and
never changes the open composition: that changes only after the user has reviewed what came. Publishing never believes the remote: it reads the
reference back, and a revision counts as synchronized only when the reference points to exactly that revision. Before the remote is asked, the
role is checked by meaning: can view reads only, can comment may publish only the record of a comment, never music, and only when the music it carries is what the remote already holds;
an editor publishes records of comments and decisions in any mode, and music to the main version only in Direct collaboration or as a
designated reviewer, and otherwise offers a proposal under a plain name. The main version only moves forward: a remote primary that holds
work this document does not have, or a newer revision than the one offered, is refused until it is fetched. Proposals are never the main version and never
make anything synchronized. Reject is for a proposal that is not yet in the main version. For a change that is already in, the interface says
so and offers Keep my version: it shows my version laid over the main state as a new inverse change, keeps the main state as a safety record,
then adds my version as a new revision after the user confirms. Nothing is removed and nothing is rewritten, and publishing it is a separate
step.
