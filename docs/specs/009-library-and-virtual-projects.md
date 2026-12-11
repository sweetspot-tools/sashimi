# Spec 009 — Library and virtual projects

Status: approved on 2026-11-28

## Intent

Sashimi must let a musician find, organize, download, exchange, and assemble
compositions without forcing those compositions into one physical directory.
The library is an index over user-owned files and authorized private remotes;
it is not a hidden replacement for the filesystem. A project is an ordered,
version-aware collection of composition occurrences, not a folder that owns or
duplicates its songs.

This specification expands the project and catalog boundaries established by
Spec 003. It defines product behavior and durable identities. Exact database,
filesystem-watching, archive, and repository-provider mechanics remain
implementation choices to be validated during planning and prototypes.

## Goals

- Keep ordinary `.score` files in locations chosen by the user.
- Discover local compositions only from explicitly authorized folders or files.
- Preserve composition identity across moves and renames.
- Represent projects as ordered references to exact composition revisions.
- Permit the same composition to occur more than once in one project.
- Support progressive remote discovery and selective offline availability.
- Keep remote repositories private and operations that change content manual.
- Distinguish shared organization from personal library organization.
- Make portable project exchange self-contained by default.
- Recover the local catalog without modifying source documents.

## Non-goals

- Replacing the user's filesystem with application-controlled storage.
- Requiring a project before a composition can be opened or edited.
- Requiring versioning, a remote, or an account for ordinary local use.
- Silently synchronizing, merging, moving, deleting, or deduplicating files.
- Acting as a public score store or scanning every repository in an account.
- Defining real-time collaborative editing.
- Importing per-track audio in the first implementation phase.

## Anti-goals

- A project must not become a second authoritative copy of every member song.
- A missing removable drive must not make compositions disappear from the
  library.
- A shared project must not expose personal labels, filters, or workspace
  habits.
- A remote update must not silently change a project's reproducible musical
  content.
- The application must not infer which of two divergent copies is authoritative.

## Approaches considered

### Repository subtrees for every member composition

The project repository could materialize each song as a nested repository.
This exposes conventional version-control structure but ties a virtual project
to concrete checkout directories. It also fits poorly with arbitrary local
paths, lazy download, repeated occurrences, and one composition shared by many
projects. Rejected as the product model.

### Revision manifest plus identity-resolving catalog

The project stores ordered occurrences that identify a composition, its
authorized repository when present, and an exact revision. The local catalog
resolves that identity to a local file, a remote-only item, or a temporarily
unavailable item. Chosen because it preserves free file placement, exact
reproducibility, progressive download, and composition reuse without copies.

A repository implementation may use lower-level reference mechanisms, but
those mechanisms must not leak into the user-facing project model or require a
visible nested checkout.

### Embedded member copies in every live project

The live project could contain copies of all member compositions. This is
immediately portable but creates competing authorities, duplicated histories,
larger repositories, and ambiguous propagation. Rejected for live projects;
self-contained embedding belongs to explicit `.scorep` export.

## Core identities and entities

### Composition

Every native composition has a stable identifier independent of filename,
path, project membership, or remote location. Moving or renaming its file does
not create a new composition. Duplicating as a genuinely new song assigns a
new identifier and retains non-propagating provenance from the source.

An external-format document may appear in the library through its path and a
content fingerprint. Durable native identity and native project versioning
begin when it is saved as `.score`, consistently with Specs 003 and 008.

### Composition occurrence

A project contains an ordered list of occurrences rather than a set of unique
files. Each occurrence records at least:

- stable composition identity;
- exact selected revision or unversioned content fingerprint;
- remote repository reference when one is authorized;
- contextual display title and notes;
- group membership and order;
- lock and offline intentions relevant to that occurrence.

The same composition may occur multiple times, for example in a live setlist.
Editing the composition changes one underlying song, while occurrence-specific
titles, notes, and ordering remain project metadata.

### Virtual project

A project is an application entity backed by a private metadata repository
when versioned. A purely local project may remain unversioned and may reference
unversioned compositions through stable identity and content fingerprint. A
project is not required to be a user-visible directory or everyday project
file. Its manifest stores project metadata, profile definition, ordered
occurrences, revision pins or fingerprints, named project versions when
available, and shared tags.

Enabling project versioning is explicit. Before conversion, Sashimi lists every
unversioned member composition and requires each one to be saved as a native
`.score` composition and explicitly versioned. Cancellation leaves the local
project and its members unchanged. A versioned project never silently imports
an unversioned file into its repository or assigns it fabricated history.

### Local catalog

The local catalog maps identities to known local paths and authorized remotes.
It caches searchable metadata and remote availability, but it is not the
authority for musical content. Deleting or rebuilding it must not rewrite a
composition or project.

### Private remote catalog

On first remote connection, Sashimi may propose creating one private catalog for
the user. It contains only the manifests needed to discover authorized Sashimi
projects and compositions. Sashimi must not enumerate or inspect unrelated
repositories. A compatible remote may also be added explicitly without using
the private catalog.

## Local discovery and indexing

The user may authorize zero or more library folders. An authorized folder is
scanned recursively by default, subject to configurable exclusions, bounded
resource use, symlink-loop protection, and permission errors that do not abort
the rest of the scan.

Sashimi never scans a new folder merely because it exists. Opening a supported
file outside the authorized folders adds that file as an individual library
item. Sashimi may discreetly propose adding its parent folder, but scanning
begins only after confirmation.

The searchable index may include:

- title, subtitle, authorship, and composition credits;
- instruments, tunings, and track count;
- key, duration, and tempo summary;
- project memberships and occurrence context;
- local, remote-only, offline, modified, and update-available states;
- shared tags, personal labels, and personal notes;
- relevant creation, modification, and recent-open dates.

Indexing must be incremental and must not keep large musical or audio payloads
in the catalog merely to support search.

## Moves, missing files, and duplicate identities

When a known file is moved or renamed inside indexed locations, Sashimi uses its
internal identity to update the path mapping. A matching file found later in a
different authorized location may repair a missing mapping without changing
the composition.

A file on an unavailable device or otherwise missing remains visible without
expiry. Its cached metadata, project relationships, revision selection, and
remote state remain available. Only the user removes it from the local library.
Removing a missing item from the catalog does not delete a remote or project
reference.

If two accessible files declare the same composition identity, Sashimi does not
choose automatically. It shows their paths, timestamps, revisions, and local
modification states and asks the user to classify them. Available outcomes are:

- choose one primary writable copy;
- retain the other as a read-only replica;
- classify it as an unindexed backup;
- assign it a new composition identity with provenance;
- compare divergent content before deciding.

There is at most one primary writable local copy of a composition per Sashimi
installation. Promotion of a replica is always explicit.

## Shared and personal organization

Shared tags are composition or project data. They follow collaboration,
portable exchange, and version history. They are appropriate for facts or team
organization intended for every collaborator.

Personal labels, favorites, private notes, filters, and saved dynamic
collections belong to the local catalog. They never enter a composition,
project repository, portable project, or collaborator's library.

A dynamic collection is a saved local query over indexed fields and states. It
does not copy, move, or alter its results. Examples include recently changed
compositions, unavailable local files, remote updates, and material marked for
personal study.

## Project profiles

Every project uses the same underlying occurrence and revision model. A profile
changes the fields, views, and default summaries presented for a purpose; it
does not create an incompatible project type or impose hard musical rules.

The first release supports curated profiles for generic collections,
album-like collections, live setlists, repertoires, and teaching paths. Users
may create custom profiles in the first release.

A custom profile may define named, typed fields at project, group, and
occurrence scope. The first release supports text, multiline text, number,
boolean, date, duration, and finite-choice fields; optional defaults,
requiredness, choices, display order, and visibility; and default grouping,
sorting, and summary views. Profile definitions cannot contain scripts,
formulas, executable validation, network access, or arbitrary UI components.

A shared profile definition travels with the project. Personal column widths,
sorting, filters, collapsed groups, and visual layout remain local. A project
may detach from the profile it started from and evolve its own shared profile
definition without changing other projects or the source template.

## Exact revisions, updates, and locks

Every versioned project occurrence points to an exact composition revision.
This makes a project reproducible even when a member composition continues to
change elsewhere.

Remote fetch and catalog refresh may detect newer revisions, but they never
change a selected revision. The project shows that updates exist, who authored
them when known, and enough semantic summary to decide. Updating is manual and
offers comparison first. A bulk action may update multiple occurrences only
after a reviewable summary.

An occurrence may be locked to its revision. A whole project may also be
frozen. Locked and frozen views still report available newer revisions; the
lock prevents accidental adoption rather than hiding change.

A named project version is an immutable snapshot of project metadata and every
selected composition revision, suitable for states such as a sent demo or a
rehearsal edition. Continuing work creates a later project state rather than
mutating the named snapshot.

When a project occurrence is pinned to a revision other than the writable
primary composition, opening it from the project presents the pinned revision
exactly and read-only. Sashimi never substitutes the current primary content and
never creates an invisible writable temporary copy. The user may explicitly:

- compare the pinned revision with the current primary revision;
- update the project occurrence to the current primary revision;
- adopt the pinned revision as a visible new working base through the normal
  protected history workflow.

Adopting an older pinned state preserves the newer history and requires an
ordinary revision rather than destructive history rewriting.

## Remote discovery and progressive materialization

Remote access is limited to explicitly authorized private repositories and
catalog manifests. Metadata discovery must not make repositories public or
grant access to other users.

Adding a remote project downloads its manifest, profile, groups, occurrence
order, exact revision references, and compact metadata such as title, authors,
duration, state, and estimated download size. It does not download every song
by default.

The user may choose:

- catalog metadata only, which is the default;
- selected compositions;
- the entire project for offline use.

Opening a remote-only song downloads the exact project-selected revision. A
configurable base folder provides the default destination. Each project may
override it, and individual songs may override the project destination. Sashimi
asks for a destination only when no applicable default exists.

Changing a project's preferred folder offers a previewed move of already
downloaded primary files. The user may exclude individual files, leaving them
where they are without breaking the virtual project.

“Available offline” may be applied to one composition, a project group, or a
whole project. Sashimi never automatically removes unsynchronized changes,
locally modified content, or explicitly offline-pinned data.

## Project and library deletion semantics

The interface distinguishes these operations:

- remove one occurrence from a project;
- remove an item from the local library without deleting its file;
- remove offline availability while preserving remote references;
- delete only the local primary file;
- permanently delete a composition and its owned remote history.

Removing an occurrence never deletes the composition. Local file deletion uses
the operating-system trash when available and leaves remote content intact.

Permanent deletion is available directly from the library through a protected
owner-only flow. Before it proceeds, Sashimi shows every current project and
named version that references the composition, offers a backup, and explains
that copies already downloaded by collaborators cannot be recalled. Current
projects retain an explicit missing-composition occurrence rather than silently
changing their structure.

Removing an item from the library places its catalog record, cached metadata,
personal labels, and prior path mapping in an application quarantine for 30
days by default. The duration is configurable. This does not copy or retain the
musical file itself. A file explicitly deleted through Sashimi uses the
operating-system trash when available; recovery of that payload belongs to the
operating system. Removing an offline download uses the same recoverable file
operation where available and never deletes its remote authority. Quarantine
does not promise recovery of content deleted outside Sashimi or permanently
deleted from all storage.

## Portable `.scorep` projects

The live virtual project and its metadata repository remain authoritative.
`.scorep` is an explicit interchange and backup package.

The default export is complete and self-contained. It embeds the project
manifest, shared profile and metadata, and exactly the selected revisions of
member compositions needed to open the project offline. It does not include
the complete history of each song by default.

An explicit lightweight export contains project metadata and authorized remote
references instead. The export flow clearly states that recipients require
access and a network connection to retrieve missing compositions.

On import, identity-matched compositions are compared rather than duplicated
silently. Newer or divergent local content is never overwritten merely because
the package contains a pinned revision. If the package declares the identity
of an existing project, Sashimi compares project manifests, named versions, and
member revisions and offers an explicit update, reconciliation, or import as a
new independent project identity. It never silently replaces the existing
project or creates an indistinguishable duplicate.

## Catalog backup, recovery, and rebuild

Sashimi keeps a lightweight local backup of catalog structure and user
preferences. This backup may include projects known to the installation,
profile templates, personal labels, dynamic collections, path preferences, and
non-secret remote descriptors. Credentials and keys remain in operating-system
secure storage and are never copied into this backup.

If the working catalog is deleted or damaged, Sashimi can rebuild it from:

- explicitly selected local library folders and individual files;
- stable identities and metadata stored inside native documents;
- authorized remote project and composition manifests;
- the latest valid local catalog-preference backup.

Rebuild is previewed, reports unresolved duplicates and missing paths, and does
not rewrite source files. Personal state is restored when a valid backup is
available; otherwise musical and shared project data remain recoverable without
inventing personal organization.

## Relationship to composition history and collaboration

Composition history remains governed by Specs 003 and 005. A project manifest
selects revisions; it does not absorb or duplicate their complete histories.
Fetch may be automatic, while adopting remote changes remains manual.

A versioned project applies the same revision, authorship, review, and remote
integration principles as a versioned composition. Changes to ordering,
groups, shared profile definitions, contextual notes, shared tags, and revision
pins are semantic project changes. Nearby automatic revisions may be compacted
under the configured history policy; explicit named versions remain immutable.
Direct collaboration and review-required collaboration use the permissions
already defined for shared versioned content. Conflicts are presented at the
project-semantic level rather than as raw manifest text.

Collaborator permissions apply to the complete composition or project. This
specification does not introduce per-song-region or per-project-field access
control. Project locks protect against accidental edits; they are not a
security boundary.

## Future per-track audio material

A second phase may associate imported audio with individual musical tracks and
allow playback to switch each track between synthesized and recorded sound.
Audio payloads should normally remain external to `.score`, with associations
and synchronization metadata stored separately or by reference. A portable
project may offer explicit audio inclusion because it can increase package size
substantially. Ordinary composition history should not silently version large
audio media.

The following product decisions are deliberately deferred:

- whether and how audio follows tempo, meter, and structural edits;
- time-stretch quality and automatic realignment;
- multiple takes and take selection;
- missing-media and relinking behavior;
- mixed recorded and synthesized playback rules;
- whether audio associations belong to the composition, project, or a separate
  media layer in each use case.

This future capability must remain score-oriented and must not turn Sashimi into
a general audio production workstation.

## Failure and offline behavior

- Catalog or metadata failure never deletes a composition file.
- A failed remote refresh retains the last known metadata and marks it stale.
- A failed lazy download leaves the remote-only occurrence intact and retryable.
- A failed move keeps the original primary mapping and reports partial results.
- An unresolved duplicate identity blocks automatic writable-primary selection.
- A missing pinned revision is reported as a project integrity problem; Sashimi
  does not silently substitute the newest revision.
- Project browsing, cached metadata, downloaded files, labels, and dynamic
  collections remain useful offline.

## Privacy and security

- Folder access and recursive scans require explicit authorization.
- Remote discovery is restricted to authorized private repositories.
- Credentials, tokens, and private keys never enter documents, projects,
  portable packages, catalog backups, or searchable indexes.
- Lightweight project exports do not grant remote access to their recipient.
- Search indexes and personal organization remain local unless the user invokes
  an explicit backup mechanism designed for them.
- Imported manifests, archives, and metadata are untrusted, bounded, validated,
  and incapable of executing embedded code or repository configuration.

## Acceptance scenarios

1. A user opens a `.score` outside all library folders. It appears as an
   individual item, while adding its parent folder remains optional.
2. A composition is moved between authorized folders. Its projects and labels
   still resolve through the stable identity.
3. A removable disk is disconnected. Its compositions remain searchable and
   visibly unavailable until the disk returns or the user removes them.
4. Two divergent files expose one identity. Sashimi asks which is primary and
   offers semantic comparison; neither is overwritten.
5. A setlist contains the same song twice with different contextual notes.
   Both occurrences point to one composition revision without copying it.
6. A remote project with many songs is added. The library first downloads only
   metadata; opening one song downloads its pinned revision to the configured
   location.
7. A newer song revision exists remotely. The frozen project reports it but
   retains the selected revision until an explicit reviewed update.
8. A complete `.scorep` opens offline on another installation with every pinned
   song required by the project.
9. A lightweight `.scorep` opens its structure without falsely claiming that
   inaccessible remote songs are locally available.
10. The local catalog is deleted. A rebuild restores shared project structure
    from files and authorized remotes and restores personal labels only from a
    valid local backup.
11. Permanent deletion reports all affected projects and named versions and
    leaves explicit missing occurrences where historical structure requires
    them.

## Implementation-planning constraints

- Prototype identity resolution across moves, renamed files, replicas, and
  removable volumes before fixing watcher mechanics.
- Measure catalog size and incremental indexing cost on large libraries.
- Validate revision-manifest behavior for repeated occurrences and lazy
  materialization without visible nested checkouts.
- Define a transactional manifest update and recovery strategy.
- Prototype complete and lightweight `.scorep` packages, including size and
  hostile-input limits.
- Define secure, portable backup boundaries for personal catalog state without
  copying credentials.
- Specify migration from the preliminary repository-reference language in Spec
  003 to this manifest model without losing existing project identity.
- Design accessible conflict, duplicate, missing-file, and deletion reviews.

## Approval

Builder review completed on 2026-11-28. The resulting product questions and
clarifications have been incorporated. Approved for implementation planning on
2026-11-28. The identity-resolution, catalog-scale, manifest-transaction,
portable-package, backup-boundary, and repository-reference prototypes listed
under Implementation-planning constraints must produce evidence before their
mechanics are fixed for production.
