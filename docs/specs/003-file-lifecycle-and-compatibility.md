# Spec 003 — File lifecycle and compatibility

Status: approved on 2026-11-15; direct external-save lifecycle revised and
reapproved through Spec 008 on 2026-11-20

## Intent

Sashimi must open supported native and external score files directly, preserve
the author's work without silent conversion, and make every lossy save
understandable before it occurs. A document may optionally include bounded
version history and connect to a private remote, but ordinary unversioned files
must remain supported.

This specification records the approved product decisions. Container mechanics
that are explicitly assigned to a prototype remain implementation-planning
constraints rather than unresolved product behavior.

## Goals

- Use ordinary Open, Save, Save As, and Save a Copy workflows for editable score
  formats while reserving Export for rendered or non-editable outputs.
- Preserve an external source unchanged on open. Ordinary Save may replace it
  only through a verified writer for the same associated format and version.
- Preserve unsupported source data for conservative round trips when safe.
- Explain semantic loss by musical object before writing a less capable target.
- Keep a complete native working state when an external format is lossy.
- Support both unversioned files and self-contained versioned documents.
- Make remote discovery automatic but integration of remote changes manual.
- Keep all remotes private and access invitation-based.

## Non-goals

- Publishing an online score library or store.
- Requiring an account, remote, or version history to use Sashimi.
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

Sashimi opens supported formats as documents, remembers their source profile, and
uses a complete native state for editing. Ordinary Save writes the associated
writable external format and version; migrating to native or writing another
target is explicit. Lossy external saves preserve richer session-only state
until final tab or application closure under Spec 008. Chosen.

### Central hidden document repositories with scattered working files

Each composition's history lives only in application data while its visible
file may live anywhere. This separates the portable composition from its
history and makes manual exchange difficult to understand. Rejected for
composition history. An application-managed catalog remains appropriate for
virtual project metadata and remote discovery.

### User-visible Git working directories

The containing directory is the repository. This makes ordinary Git tooling
and remote checkout straightforward but imposes a folder-shaped project even
for one composition. Retained as a possible advanced workflow, not selected as
the default.

### Self-contained versioned document

One Sashimi container carries the current canonical state and a bounded Git
history. It is portable and keeps manual file exchange coherent, at the cost of
file growth and atomic archive rewriting. Chosen for single compositions,
subject to an early storage prototype.

## Direct file lifecycle

The native composition extension is `.score`. The optional portable export of
a virtual multicomposition project uses `.scorep`; it is an interchange and
backup package, not the authoritative everyday representation of a project.
Content signatures and registered desktop metadata identify both formats in
addition to their extensions.

- Open detects the format from content as well as extension and never rewrites
  the source merely by opening it.
- Save updates the associated writable external format and version while
  retaining the complete native session state described by Spec 008.
- Save As creates a native document or selects another supported format and
  version and makes it the active target after verification. Save a Copy writes
  another target without changing the active document.
- When the source adapter is read-only, the first Save becomes Save As, offers
  supported native and external targets, and never overwrites the source.
- The first lossy external write requires semantic review. After the user
  chooses to remain in that format, later saves in the same session remain
  non-blocking and the final closure review protects native-only data.
- A failed write leaves the previous file intact.
- Writes use a verified temporary output and atomic replacement where the
  platform permits it.
- The native Sashimi format preserves invalid provisional states and diagnostics
  described by Spec 001.

## Conservative round trip

When an adapter encounters source data it cannot yet interpret fully, Sashimi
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

Before a lossy save, Sashimi compiles the target representation without changing
the document and produces a navigable semantic comparison.

The comparison groups effects by section, structure group, track, measure, and
feature. It identifies deletions, approximations, flattening, changed playback,
changed notation, and source data that cannot be re-emitted. The user may
cancel, accept the target, or save a complete native copy.

## Native working copies for external files

An external document may have an associated complete native working copy.
Association uses document identity where available, together with source path,
content fingerprint, and source revision metadata.

- After the user begins editing, the native working copy is the authoritative
  in-session state. Ordinary Save updates a supported writable external source
  while retaining content the target cannot represent.
- Reopening the external file offers the newer native working state when one
  exists.
- Restarting from the external file does not immediately delete the previous
  native state.
- If both external and native states changed, Sashimi offers comparison rather
  than silently choosing one.
- After a lossy external save, the complete native state remains active until
  the tab or application closes. Closure offers native consolidation, return to
  editing, or explicit discard as defined by Spec 008.
- Native states containing exclusive changes are never deleted automatically;
  explicit discard during the final closure check is the deliberate exception.
- Regenerable and clean entries may follow configurable age, count, and disk
  quota policies.
- Settings expose size, last use, protection, conversion to a permanent native
  document, and selective or complete cleanup.

If the external source changes while its native working state is open, Sashimi
suspends ordinary saving and offers a semantic comparison, merge, save as a
separate copy, or explicit rejection of the external change. It never silently
chooses one state.

## Recovery

Crash recovery is distinct from version history. Unversioned documents may
still use a small rotating set of temporary recovery states.

- Recovery data lives in Sashimi's persistent application-state area, not in the
  document and not in an ordinary discardable cache.
- The initial default is three rotating states captured after two minutes of
  changed work.
- Recovery entries are deleted after a verified clean save and closure.
- Entries surviving an abnormal termination are offered on reopen and retained
  for a configurable period, initially 30 days.
- Interval, state count, and retention are user preferences; recovery snapshots
  never become visible musical revisions.
- Recovery and clean native working copies share an application-storage quota
  initially set to 512 MB. Settings provide a numeric value with MB or GB as
  the unit and enforce an initial minimum of 128 MB.
- Settings show total and categorized use and permit safe global or selective
  cleanup. Sashimi evicts the oldest clean, regenerable, and least recently used
  entries first. Unrecovered changes, unsynchronized data, and the three active
  recovery states are never removed merely to meet the quota, which may
  therefore be exceeded temporarily.

## Imperfect and damaged inputs

Sashimi uses three handling levels:

- A structurally valid file with unsupported constructs opens normally; unknown
  data is preserved where possible and diagnostics identify affected objects.
- A locally damaged but bounded file opens in recovery mode. Uncertain or
  reconstructed regions remain visible, and the result can be saved only to a
  new file.
- A file whose fundamental structure, timing, or identities cannot be
  established safely is not opened for editing. Sashimi provides a report and
  may offer separate future recovery tools.

Sashimi never invents notes, durations, or structural intent silently.

## Optional versioning

The user's preference determines whether a new or imported Sashimi document is
created as versioned or unversioned.

- An unversioned document contains only its current state, round-trip data, and
  minimal recovery metadata.
- A document created as versioned remains versioned during ordinary use.
- Disconnecting a remote does not remove local history.
- Removing versioning is an explicit destructive project operation, never a
  simple toggle.
- Re-enabling versioning after removal begins a new, unrelated history.

The container stores canonical deterministic musical data and a packed shallow
Git repository. The default local safety window contains the current state plus
four preceding synchronized automatic revisions. The creator may configure the
window when creating the document.

Periodic recovery checkpoints are not musical revisions. By default, Sashimi
creates one automatic revision when a changed composition is closed cleanly;
multiple saves within that editing session are therefore compacted into that
revision. The user may create an intermediate named revision explicitly. Sashimi
also creates a safety revision before applying remote changes, restoring an
older state, converting data, or performing another operation that could
replace substantial work. Confirmed crash recovery becomes a revision marked
as recovered when the user accepts and saves it. Identical states never produce
duplicate revisions.

A revision is synchronized only after its commit has been uploaded and Sashimi
has verified that the intended remote reference resolves to that exact object.
A local save, a fetch, or an attempted but unconfirmed push does not qualify.
New revisions are pushed automatically when a remote is available; failed or
offline pushes remain local and protected until later confirmation.

The local container also retains, irrespective of that window:

- every revision not yet present on the remote;
- active local branch tips and data required to complete an in-progress merge;
- named revisions when no remote can recover them;
- objects explicitly marked available offline.

When a remote exists, older synchronized automatic and named revisions may be
remote-only. The document retains their identity and descriptive metadata and
downloads their content on demand. Unused synchronized experiments follow the
same rule. After successful push, Sashimi repacks and returns to the ordinary
window. Offline or unpushed work may therefore grow the file temporarily and
must never be removed merely to satisfy a size target.

The format target is a normal composition file well below several megabytes,
with storage measured by an early prototype against realistic edit histories.
The current state is directly readable for fast opening; packed history loads
only when needed and is stored without redundant archive recompression.

## Detaching and deleting version history

A non-owner may detach a local copy from its history and remote. This affects
only that copy, preserves the current musical state, and assigns a new document
identity. It does not alter the remote or other collaborators.

For the owner, the destructive project operation includes deletion of the
private remote, revocation of remote access, and conversion of the owner's copy
to an unversioned document. Sashimi must explain that already downloaded copies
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
  facilities, never inside the Sashimi document.
- Fetch is automatic when a remote exists: on open, periodically, after network
  reconnection, before push, and on explicit request.
- Fetch never changes the open score, current branch, or working selection.
- Available remote changes activate a discreet indicator showing authors,
  revisions, and affected musical areas.
- Applying, merging, or selectively accepting remote changes is always manual.
- Guided connections initially cover the selected mainstream hosted Git
  providers. An advanced connection accepts an arbitrary compatible Git remote.

Opening the same local `.score` concurrently is guarded by an application lock.
A second opener defaults to read-only. If another process changes the file on
disk, Sashimi suspends ordinary replacement and offers semantic comparison,
merge, save as a separate copy, or explicit rejection of the external state.

Each versioned composition has one independent private repository and remote.
A multicomposition project is a virtual entity materialized in Sashimi's
persistent application data rather than a required directory or user-visible
project file. Its private project repository stores project metadata and pins
exact revisions of independently versioned compositions through repository
references, initially expected to use submodules. Sashimi maps each composition's
stable identity to a `.score` file that may live anywhere in the user's file
system; it does not require an ordinary visible submodule checkout.

A private catalog repository maintained by Sashimi, or an equivalent scan limited
to repositories explicitly authorized by the user, discovers project and
composition manifests. After installation and provider authentication, the
library can show remote-only projects and compositions. The user chooses where
to download each composition; Sashimi then updates its identity-to-path mapping.
Provider authorization must be limited to granted repositories.

Adding an already versioned composition preserves its repository, history, and
identity. Adding an unversioned composition requires explicit conversion to a
versioned composition first. Removing a composition removes only the project
reference; duplicating it as a new composition assigns a new identity and
repository while retaining non-propagating provenance.

The `.scorep` export may carry project metadata and the material needed for
manual interchange or backup. It is never the live project's authority: the
project repository is authoritative and the local library is its application
materialization. Export policy for embedding or referencing member `.score`
files is left to the container prototype.

## Adapter capability profiles

Every adapter declares independently whether it can:

- detect and read a format/version;
- preserve unknown data for round trip;
- write the same format/version;
- write another version in the same family;
- provide loss analysis;
- validate its output by re-reading it.

The first release requires direct reading across the selected modern and legacy
tablature families. Required writers cover the most important legacy target,
the current modern targets, and the current native formats of selected external
editors. One intermediate legacy target and historical editor formats are
read-only. Exact products, versions, licenses, test corpora, and mappings belong
in ignored private research, not this public specification.

Every required writer is tested by re-reading its output, by independent
parsers where available, and by the original target application. Compatibility
means valid read/write behavior and semantic fidelity for representable
features; impossible mappings require explicit loss analysis rather than silent
omission.

## Revision-system boundary

This specification defines persistence requirements for revision objects but
not their complete interaction design. A later revision specification defines
named checkpoints, comments, selective revert, semantic merge, permissions,
and experiments.

Experiments are persistent semantic change sets scoped to a section, track set,
time range, structure group, arrangement, or whole score. Distinct experiment
groups combine when their effective semantic changes are compatible; variants
inside one group are mutually exclusive and use `Original`, `A`, `B`, `C`
labels with optional names. The composition stores one shared active
combination. The later specification owns their detailed behavior.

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

## Remaining decisions

- Validate packed shallow-history size, save latency, and integrity through a
  prototype before fixing container details.
- Validate project repository references, catalog discovery, and `.scorep`
  interchange through the same prototype before fixing container details.

## Approval

Approved for implementation planning on 2026-11-15. The storage and project
prototypes listed under Remaining decisions must produce evidence before their
container mechanics are fixed or production implementation begins. The direct
external-save lifecycle was revised and reapproved through Spec 008 on
2026-11-20.
