# Spec 003 — File lifecycle and compatibility

Status: working draft, not approved

## Intent

Score must open supported native and external score files directly, preserve
the author's work without silent conversion, and make every lossy save
understandable before it occurs. A document may optionally include bounded
version history and connect to a private remote, but ordinary unversioned files
must remain supported.

This draft records decisions made so far. Storage details, format matrices,
recovery behavior, and several version-history rules remain open and require
further discussion before approval.

## Goals

- Use ordinary Open, Save, and Save As workflows rather than separate import
  and export concepts.
- Preserve the source format and version on ordinary Save.
- Preserve unsupported source data for conservative round trips when safe.
- Explain semantic loss by musical object before writing a less capable target.
- Keep a complete native working state when an external format is lossy.
- Support both unversioned files and self-contained versioned documents.
- Make remote discovery automatic but integration of remote changes manual.
- Keep all remotes private and access invitation-based.

## Non-goals

- Publishing an online score library or store.
- Requiring an account, remote, or version history to use Score.
- Defining exact third-party format mappings in public documentation.
- Real-time collaboration protocols.
- Final semantic merge algorithms and revision-browser interface design.

## Approaches considered

### Explicit import and export

External files are converted into a native document and later exported. This
makes ownership clear but adds workflow friction and conflicts with direct
editing of legacy libraries. Rejected as the normal workflow.

### Silent conversion to native format

Opening an external file immediately changes its working format. This protects
native features but makes the user's source and Save destination surprising.
Rejected.

### Direct open and save with a native working state

Score opens supported formats as documents, remembers their source profile, and
saves back to that profile unless the user chooses another. A complete native
working state protects information that the source cannot represent. Chosen.

### Central hidden repositories with scattered working files

History lives in application data while user-visible files may live anywhere.
This separates files from their histories and makes manual exchange and remote
materialization difficult to understand. Rejected.

### User-visible Git working directories

The containing directory is the repository. This makes ordinary Git tooling
and remote checkout straightforward but imposes a folder-shaped project even
for one composition. Retained as a possible advanced workflow, not selected as
the default.

### Self-contained versioned document

One Score container carries the current canonical state and a bounded Git
history. It is portable and keeps manual file exchange coherent, at the cost of
file growth and atomic archive rewriting. Provisionally selected; exact
container and shallow-history mechanics require a prototype.

## Direct file lifecycle

- Open detects the format from content as well as extension and never rewrites
  the source merely by opening it.
- Save retains the source format and version.
- Save As selects another supported format or version.
- A lossy write never proceeds silently.
- A failed write leaves the previous file intact.
- Writes use a verified temporary output and atomic replacement where the
  platform permits it.
- The native Score format preserves invalid provisional states and diagnostics
  described by Spec 001.

## Conservative round trip

When an adapter encounters source data it cannot yet interpret fully, Score
preserves it as opaque data associated with stable source and musical
identities.

- Saving to the same format and compatible version re-emits still-valid opaque
  data unchanged where possible.
- An edit that invalidates an opaque association marks it invalid rather than
  retaining it blindly.
- Saving to another format does not copy opaque data without an explicit,
  defined mapping.
- Compatibility reports distinguish preserved, reinterpreted, invalidated,
  approximated, omitted, and lost information.
- The native working state may retain source data for a later round trip.

## Loss analysis

Before a lossy save, Score compiles the target representation without changing
the document and produces a navigable semantic comparison.

The comparison groups effects by section, structure group, track, measure, and
feature. It identifies deletions, approximations, flattening, changed playback,
changed notation, and source data that cannot be re-emitted. The user may
cancel, accept the target, or save a complete native copy.

## Native working copies for external files

An external document may have an associated complete native working copy.
Association uses document identity where available, together with source path,
content fingerprint, and source revision metadata.

- Reopening the external file offers the newer native working state when one
  exists.
- Restarting from the external file does not immediately delete the previous
  native state.
- If both external and native states changed, Score offers comparison rather
  than silently choosing one.
- After a lossy external save, the complete native state remains the preferred
  working version until explicitly discarded.
- Native states containing exclusive changes are never deleted automatically.
- Regenerable and clean entries may follow configurable age, count, and disk
  quota policies.
- Settings expose size, last use, protection, conversion to a permanent native
  document, and selective or complete cleanup.

## Recovery

Crash recovery is distinct from version history. Unversioned documents may
still use a small rotating set of temporary recovery states. Recovery entries
are removed after verified clean closure according to a separate policy.

## Optional versioning

The user's preference determines whether a new or imported Score document is
created as versioned or unversioned.

- An unversioned document contains only its current state, round-trip data, and
  minimal recovery metadata.
- A document created as versioned remains versioned during ordinary use.
- Disconnecting a remote does not remove local history.
- Removing versioning is an explicit destructive project operation, never a
  simple toggle.
- Re-enabling versioning after removal begins a new, unrelated history.

The provisional container design stores canonical deterministic musical data
and an embedded packed Git repository. History is bounded by a document policy
copied from the creator's preferences. The limit counts saved automatic
revisions, not individual editing commands. Exact treatment of named revisions,
active branches, merge bases, shallow boundaries, and size caps remains open.

## Detaching and deleting version history

A non-owner may detach a local copy from its history and remote. This affects
only that copy, preserves the current musical state, and assigns a new document
identity. It does not alter the remote or other collaborators.

For the owner, the destructive project operation includes deletion of the
private remote, revocation of remote access, and conversion of the owner's copy
to an unversioned document. Score must explain that already downloaded copies
cannot be recalled. Both paths offer a backup before destruction and complete
atomically.

## Remote behavior

Remotes are optional and exist only for versioned documents or projects.

- Remote repositories are private by default and must never become public
  through an implicit operation.
- Access requires an explicit invitation and acceptance.
- The owner selects each collaborator's permissions and whether changes require
  approval before entering the primary version.
- Credentials and private keys are stored through operating-system credential
  facilities, never inside the Score document.
- Fetch is automatic when a remote exists: on open, periodically, after network
  reconnection, before push, and on explicit request.
- Fetch never changes the open score, current branch, or working selection.
- Available remote changes activate a discreet indicator showing authors,
  revisions, and affected musical areas.
- Applying, merging, or selectively accepting remote changes is always manual.

The organization of one library remote, per-document repositories, projects,
and possible repository references remains provisional. Product behavior must
be specified before choosing submodules or another Git mechanism.

## Adapter capability profiles

Every adapter declares independently whether it can:

- detect and read a format/version;
- preserve unknown data for round trip;
- write the same format/version;
- write another version in the same family;
- provide loss analysis;
- validate its output by re-reading it.

The first release targets direct read and version-selectable write for the
primary modern and legacy tablature family. Additional legacy editor formats
are accepted as read-only migration sources initially. Exact products,
versions, licenses, test corpora, and mappings belong in ignored private
research, not this public specification.

## Security and integrity

- Treat every archive, adapter payload, embedded repository, and change object
  as untrusted input.
- Enforce bounds on archive expansion, entity counts, recursion, strings, and
  history objects.
- Reject path traversal, links escaping extraction roots, malformed object
  graphs, invalid checksums, and unsupported repository features.
- Never execute hooks, configuration, filters, or binaries contained in an
  embedded or fetched repository.
- Verify newly written containers and repositories before replacing the prior
  file.

## Open questions for the next discussion

- Should imperfect files open partially with diagnostics, in recovery mode, or
  fail as a whole for each class of corruption?
- Which revision types are exempt from the automatic-history limit?
- Should history also have a byte-size ceiling, and how do count and size
  limits interact?
- How is a bounded embedded Git history represented without breaking shared
  commit identities and future merges?
- What exactly is stored in a single-document container versus a multibranch or
  multicomposition project container?
- How does a single document join a project while preserving its provenance and
  history?
- Is the remote topology one repository per document, one repository per
  project, one private library index, or a hybrid?
- How are named checkpoints, experiments, comments, selective reverts, and
  conflict resolution divided between this spec and a later revision spec?
- What are the initial read/write guarantees for every privately documented
  adapter version?
- What defaults apply to recovery retention and native external working-copy
  quotas?

## Approval gate

This document is deliberately incomplete and not approved. It must not be used
as authorization to implement the file format, adapters, embedded repository,
remote synchronization, or destructive history operations.
