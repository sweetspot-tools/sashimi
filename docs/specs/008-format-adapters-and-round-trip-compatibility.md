# Spec 008 — Format adapters and round-trip compatibility

Status: approved on 2026-11-20

## Intent

Sashimi must behave as a direct editor for supported external notation and
tablature formats without pretending that every format can represent Sashimi's
complete musical model. Users may remain in an external format for an entire
working session, save repeatedly to that format, or migrate deliberately to
`.score`. Every conversion must be attributable, testable, and understandable
in musical terms.

This specification defines the shared adapter architecture, direct-save
semantics, round-trip preservation, compatibility reporting, experimental and
third-party adapters, and validation policy. Exact product names, proprietary
format mappings, licenses, corpora, and target-application results remain in
ignored private research.

## Goals

- Open supported external files through ordinary Open, without an Import
  command.
- Keep ordinary Save associated with the opened format and version when a
  verified writer exists.
- Permit continued work in a less capable external format without discarding
  richer session-only Sashimi data prematurely.
- Compare the complete semantic state with the file actually produced and
  re-read before accepting a lossy write.
- Preserve unknown source data conservatively while its associations remain
  valid.
- Use one conversion, provenance, diagnostic, and validation pipeline for all
  adapters.
- Support official, experimental, and future third-party adapters without
  compromising the main process or document model.
- Normalize imported notation into Sashimi's visual language while retaining
  source data needed for functional round trips.
- Make compatibility claims evidence-based and version-specific.

## Non-goals

- Pixel-identical reproduction of another editor's interface or page layout.
- Publishing exact third-party product and version priorities in public docs.
- Embedding every original source file in `.score` by default.
- Providing full portable revision history inside external file formats.
- Automatically trusting, installing, or updating community adapters.
- Silently interpreting future format versions as officially supported.
- A marketplace for adapters in the first release.
- Byte-identical regeneration of an external source unless its original bytes
  are explicitly archived.

## Anti-goals

- Forcing users to convert ordinary supported files to `.score` before editing.
- Repeating the same blocking loss dialog on every save during one session.
- Leaving a file apparently saved while silently dropping native-only work at
  tab or application closure.
- Letting format limitations interrupt composition before the user first
  chooses to save to that external target.
- Treating an adapter that can emit bytes as a certified writer.
- Allowing a malformed or hostile file or adapter to compromise Sashimi.

## Approaches considered

### Direct adapter access to the canonical model

Each adapter reads and writes Sashimi objects directly. This minimizes initial
indirection but makes every adapter reimplement provenance, opaque data,
diagnostics, loss analysis, and validation. Behavioral drift and unsafe model
coupling make it unsuitable. Rejected.

### Shared conversion pipeline with a provenance-bearing interchange model

Adapters translate between source bytes and a versioned transient interchange
model. Shared conversion stages map that model to and from Sashimi's canonical
semantics, preserve source identities and opaque payloads, classify certainty,
and generate diagnostics. Candidate output is re-read through the same pipeline
and compared before replacement. Chosen.

### Fully independent external converters

Every adapter runs as an isolated converter that exchanges whole documents.
This offers strong isolation but makes fine-grained round trips, stable musical
identity, and consistent diagnostics harder. Retained as an execution option
for external or license-constrained adapters, not as the semantic architecture.

## Scope and relationship to prior specifications

Spec 003 owns the general file lifecycle, recovery, native containers,
versioning, remotes, atomic writes, and broad security policy. This
specification refines and supersedes its direct-save behavior for writable
external formats:

- Save writes the currently associated external format and version.
- A complete native session state remains available while the tab is open.
- Native-only information is not discarded merely because the external file
  was saved without it.
- Final consolidation is checked when the tab or application closes.

Specs 001 and 002 own canonical musical meaning and edit semantics. Spec 005
owns semantic comparison and review interaction. Spec 007 owns MIDI export and
playback. Format adapters consume these services rather than redefining them.

## Supported capability levels

Support is declared per adapter, format family, and version. The capabilities
are independent:

- detect by content and version;
- read normally;
- read in recovery mode;
- preserve unknown data for same-family round trip;
- write the same version;
- write another version in the family;
- perform semantic loss analysis;
- validate by re-reading;
- validate with an independent parser;
- validate in the original target application.

The public application describes formats generically. The exact first-release
matrix is maintained in private research and must be reflected by automated
capability manifests rather than duplicated in public prose.

The required direction remains:

- direct reading across selected modern and legacy tablature families;
- writing for the most important legacy target and current modern targets;
- reading but not writing one intermediate legacy generation;
- reading historical formats from selected external editors;
- reading and writing their selected current native formats.

Native Sashimi remains the only target guaranteed to preserve every Sashimi
feature.

## Format detection

Opening uses content signatures before extensions. The detector returns a
ranked set of adapter and version candidates with evidence and confidence.

- An extension may guide but never override contradictory content.
- Ambiguous results require an explicit choice and show why.
- Detection performs bounded reads and never expands an archive fully.
- Password-protected, encrypted, or otherwise inaccessible content is reported
  without speculative parsing.
- A file may be rejected before adapter execution when container safety limits
  fail.

The chosen adapter identity and version, source format and version, detector
evidence, content fingerprint, and conversion report become session
provenance. They do not make the external file depend on Sashimi.

## Provenance-bearing interchange model

The interchange model is transient, deterministic, and versioned. It is not a
second authoritative composition format and is not offered as a user file.

It carries at least:

- normalized musical entities and stable source-local identities;
- source paths within containers and byte or node provenance where safe;
- format/version feature identifiers;
- exact rational positions and durations where known;
- source values before semantic normalization;
- certainty: exact, interpreted, approximated, unknown, damaged, or inferred;
- opaque payloads and the identities to which they are attached;
- diagnostics and source recovery boundaries;
- visual-source hints that may be retained for round trip but are not canonical
  Sashimi layout.

The adapter is responsible for source syntax. Shared converters are responsible
for canonical Sashimi semantics and common policy. No adapter may retain live
pointers into the canonical document or mutate it outside a semantic import or
export transaction.

The interchange schema evolves compatibly. Adapter manifests declare the schema
range they support. Unsupported schema versions disable the adapter cleanly.

## Read pipeline

An ordinary read follows these stages:

1. Detect format and version with bounded input.
2. Select a compatible adapter and execution mode.
3. Parse into the interchange model without mutating a Sashimi document.
4. Validate structural invariants and resource limits.
5. Convert semantic entities into a candidate canonical document.
6. Compile timing, structure, identities, and diagnostics.
7. Classify exact, approximated, opaque, damaged, and unsupported material.
8. Open normally, open in recovery mode, or refuse according to the result.

The source is never rewritten merely by opening. An adapter crash or timeout
does not create a partial document.

## Normal, recovery, and refused opening

The three levels in Spec 003 apply consistently:

- Normal: fundamental music is reliable. Approximations and opaque data may
  exist and are reported non-modally.
- Recovery: bounded regions are damaged, uncertain, or from a cautiously
  recognized future version. The document is read-only until saved under a new
  supported target.
- Refused: timing, structure, identity, or resource safety cannot be
  established without inventing intent.

Opening a recognized future version is allowed only after isolated bounded
analysis validates fundamental structure. It is never described as official
support, never overwrites the source, and permits only Save As or Save a Copy.

Sashimi does not invent missing notes, durations, structural paths, or musical
intent to make a damaged file look complete.

## Imported approximations and unknown data

The opening report classifies every non-exact item. Its detailed panel may be
closed, but a discreet tab indicator remains while musically relevant
approximations, unknown data, or recovery conditions exist.

Presentation is impact-based:

- data that may change notation, music, or playback receives a contextual
  score indicator at the affected position;
- layout, source-application state, external audio configuration, attachments,
  and other non-musical data appear in the compatibility panel;
- harmless technical data that can be conserved exactly remains visually
  silent but is listed in the full report;
- modifying an anchor warns only when that operation will actually invalidate
  conserved opaque data.

Approximations are not hidden permanently. Filters may reduce the visible list
temporarily, but every loss and approximation remains discoverable and no
"never show again" state suppresses it.

## Sashimi-native presentation

Every imported document uses Sashimi's notation, tablature, spacing, continuous
view, and workspace profiles. Adapters do not reproduce another application's
visual identity.

Explicit source choices with musical or publication meaning may be mapped when
supported, including representation visibility, names, colors, and recognized
forced breaks. Other source layout metadata may be retained only for
round-trip purposes. An edit that invalidates retained layout data is diagnosed
like any other opaque association.

## Direct external editing and Save

When a verified writer supports the opened format and version, ordinary Save
targets that same format and version.

- A lossless candidate is written without a compatibility decision.
- The first candidate with material incompatibilities opens the semantic loss
  comparison.
- The user may cancel, migrate through Save As to `.score`, or save the external
  representation while keeping richer session data.
- A read-only source makes the first Save become Save As.
- Experimental writers are not selected implicitly.

For the first-save decision, a material incompatibility is any change that:

- alters canonical music, structure, timing, playback, editable notation,
  lyrics, author-visible text, or meaningful publication choices;
- deletes, approximates, or invalidates source data that cannot be re-emitted
  or recovered from the current external target; or
- changes a user-authored property that appears in the semantic comparison.

Equivalent serialization, byte ordering, source-application UI state, cache
data, and harmless technical metadata that remains safely preserved do not
trigger the blocking choice. Non-musical but author-visible losses remain
material even though Sashimi displays imported content in its own visual style.

Choosing to remain external establishes an accepted external-target session:

- the produced external file becomes the last verified external state;
- the complete canonical state remains active in memory and persistent
  recovery;
- content absent from the verified external state remains editable and usable
  by Sashimi playback;
- only after this first accepted lossy save does Sashimi visually distinguish
  session-only information;
- subsequent Save commands update the external file without more blocking loss
  questions during that session;
- new incompatibilities are marked and added to the final report immediately,
  but do not interrupt composition.

The UI distinguishes "external file saved" from "native-only session data not
consolidated". It never claims that the complete document is present in the
external file.

## Session-only compatibility markers

Before the first external save decision, Sashimi does not gray or pre-emptively
mark features merely because the current source format cannot write them. This
keeps early composition free of target-format pressure.

After the user accepts the first lossy external save, objects or properties not
present in the last verified external state receive a subdued compatibility
treatment. The treatment means "active in Sashimi, absent from the external
file," never "musically disabled." It should favor a small indicator, outline,
or overlay rather than fading whole notes into apparent inactivity.

Markers update against each newly verified external save. The detailed panel
groups them by section, structure group, track, measure, and feature.

## Closing a rich external session

The final consolidation check runs only when:

- the affected document tab is closed; or
- the application closes and therefore closes that tab.

Opening another document, switching tabs, saving, comparing, or navigating does
not trigger it.

If the complete session contains data absent from the external file, the final
check offers:

- Save As `.score` and preserve the complete state;
- return to the document;
- close and explicitly discard the session-only information.

The report includes every current difference, including those already accepted
during the session. Explicit discard ends the session and its exclusive clean
working copy; crash recovery is not used later to undo a deliberate discard.
Abnormal termination instead offers recovery of the complete native session.

## Save As and Save a Copy

Notation and tablature formats use ordinary file language rather than an
Import/Export split.

- Save As writes the selected format/version and makes it the active target for
  the tab after successful verification.
- Save a Copy writes the selected format/version but leaves the active target,
  tab identity, and session unchanged.
- Export remains the term for PDF, image, MIDI, and future rendered-audio
  outputs rather than editable score formats.

The target chooser has a stable order by format family and descending version.
The least destructive suitable destination receives a Recommended badge and
every writable destination shows a compact compatibility summary. The order
does not jump between documents. Filters may show writable or lossless targets.

Changing the selected version updates the comparison without writing a file.
Read-only versions never appear as writable destinations.

Save a Copy is an independent transaction. Every invocation that has material
losses presents and requires acceptance of its current comparison; it does not
inherit the active session's earlier acceptance because the destination may be
different and no ongoing target state is established.

## Semantic loss comparison

Loss analysis compiles a complete candidate, writes it to a temporary target,
re-reads it through the declared adapter, and compares the resulting canonical
semantics with the active complete state. A theoretical capability table alone
is not accepted as proof of the output.

The comparison reuses the semantic diff concepts in Spec 005 and groups:

- deleted content;
- approximated content;
- flattened structure or independence;
- changed notation;
- changed playback;
- invalidated or non-reemittable opaque data;
- format-level validation warnings.

It supports navigation to affected music, adaptive overlay or side-by-side
comparison, and before/after playback where meaningful. A large document opens
with counts and severity summaries before details. Every difference remains
visible; users may filter the view but not permanently suppress a category.

Ordinary repeat expansion or other target-mandated transformations are still
reported when they change editable semantics. Pure byte ordering or equivalent
serialization differences are not musical losses.

## Write transaction and verification

All writers use one transaction:

1. Freeze the source canonical revision and target profile.
2. Convert to the interchange model with provenance and diagnostics.
3. Serialize to a private temporary location.
4. Re-read using a fresh adapter instance.
5. Validate syntax, container integrity, and canonical invariants.
6. Produce semantic and opaque-data comparison.
7. Obtain any first-session decision required by the direct-save policy.
8. Replace the destination atomically where the platform permits.
9. Verify the destination fingerprint and update session provenance.

Failure at any stage leaves the previous destination intact. A target changed
externally during the transaction is never overwritten silently. Candidate and
comparison caches are bounded and removable after the transaction.

## Conservative round trip

Opaque payloads attach to stable source and musical identities with validity
conditions.

- A same-format compatible write re-emits valid payloads unchanged where safe.
- A semantic edit invalidates only payloads whose stated conditions no longer
  hold.
- Invalid opaque data remains available to the native session and final report
  but is not emitted blindly.
- Cross-family writes never copy opaque payloads without a declared mapping.
- Provenance records distinguish preserved, reinterpreted, invalidated,
  approximated, omitted, and lost data.

When a newer adapter can interpret stored opaque data, Sashimi offers a discreet
manual reinterpretation action. It presents a semantic comparison and creates
a safety revision in versioned documents. Even an apparently lossless
reinterpretation never changes the document silently.

## Source retention and file-size policy

Saving to `.score` is a native migration, not automatic archival of the source.

- The normal `.score` contains canonical music plus compact opaque fragments
  needed for functional round trip.
- It does not contain the complete original file by default.
- The original user file remains untouched at its existing location.
- A verified migration makes any cached complete source copy eligible for
  ordinary cache eviction.
- An explicit archival option may embed the complete original after showing
  the exact size increase.
- Large audio, attachments, or other resources are not silently embedded.

Functional recreation means producing a semantically equivalent supported
target. Byte-identical recreation requires the archived original and is never
implied by ordinary round-trip support. Unchanged opaque blobs are deduplicated
in version history when technically possible.

## Versioning boundary for external documents

An external-only document has persistent recovery and the complete native
session state described above, but not Sashimi's portable bounded Git history.
Full musical versioning begins only after migration to `.score`.

Sashimi does not create permanent invisible repositories or sidecars merely to
version a legacy file. A user who wants both Sashimi history and a current
external deliverable keeps `.score` authoritative and uses Save a Copy for the
external format.

## Official, experimental, and external adapters

Every adapter has a stable identifier, semantic version, provenance, manifest,
and declared interchange-schema and Sashimi API ranges.

### Official adapters

- Ship with Sashimi and update with the whole application in the first release.
- Are enabled normally after compatibility and license review.
- May use an optimized in-process implementation only behind the same bounded
  contract and test suite.
- Record their identifier and version in conversion provenance.

The architecture may later support signed emergency adapter updates, but the
first release has no independent official-adapter updater.

### Experimental writers

- Are hidden by default.
- Require a deliberate advanced preference.
- Display experimental status in the target chooser and result report.
- Never become the implicit target of Save or an automatically recommended
  destination.
- Must still obey atomic output, isolation, bounds, and re-read validation.

After the user has deliberately enabled experimental writers and explicitly
chooses one through Save As, it may become that tab's active target. Subsequent
Save commands may use it and its experimental status remains persistently
visible. It is never selected merely because an experimental source was opened,
because another adapter suggested it, or because it appears least lossy.

### External adapters

- Are versioned packages installed and updated manually in the first release.
- Execute outside the main process with a restricted interchange contract.
- Have no implicit network, credential, repository, or unrelated-file access.
- Fail independently without closing Sashimi.
- Remain experimental writers until certified.

There is no first-release marketplace. A mature external adapter may later be
promoted to official while preserving its stable identifier and migrating its
settings and provenance deliberately.

Unsigned adapters are accepted only when the user explicitly enables developer
mode and performs a manual installation. They remain visibly untrusted. An
incompatible adapter is disabled without preventing Sashimi startup.

## Adapter permissions and isolation

An external adapter receives only:

- the explicitly selected source or private temporary target;
- bounded working storage;
- the versioned interchange payload;
- the manifest-approved operation and capability context.

It does not receive the live canonical document, application credentials,
remote configuration, arbitrary filesystem access, or network access by
default. Resource ceilings include wall time, memory, output size, archive
expansion, entity count, recursion, and diagnostic volume.

Platform sandbox facilities are used where available. A platform that cannot
provide an equivalent boundary must fall back to a clearly disclosed reduced
trust mode or refuse an untrusted adapter; the implementation plan must validate
the target-platform policy before enabling external packages.

## Adapter promotion and updates

Updating an adapter changes capability, not existing documents automatically.
The adapter's stable identifier remains constant across compatible versions.
Breaking lineage requires a new identifier.

Documents and reports record the adapter version used for reproducibility, but
do not require that exact binary to reopen canonical `.score` content.
Re-reading a source with a newer adapter produces a new conversion report.
Reinterpretation of retained data follows the manual comparison rule.

## Certification policy

An official writer is certified per format and version only after:

- unit and property tests for syntax and boundary cases;
- generated valid, invalid, and adversarial fixtures;
- round-trip semantic comparison over a representative corpus;
- independent-parser validation where available;
- opening, playback, editing, resaving, and reopening in the original target
  application;
- explicit feature and known-loss matrices;
- regression fixtures for every corrected compatibility defect;
- license and code-provenance review.

Readers may be more permissive because recovery mode can preserve uncertainty.
Writers require stronger evidence. A feature is not advertised as writable
merely because a serializer exists.

Exact corpora, application names, versions, licenses, and observed results are
private research. Public status exposes only the supported capability and known
limitations.

## Test corpus and provenance

Test material is classified as:

- freely redistributable fixtures stored with the project;
- generated fixtures with deterministic builders;
- private licensed or user-provided samples stored outside the public repo;
- malformed and adversarial samples with documented origin;
- golden canonical expectations and semantic-diff expectations.

No copyrighted third-party library is published merely because it is useful
for testing. Private fixtures are referenced by hashes and manifest metadata so
authorized environments can reproduce the test selection without exposing
content.

## Performance and caching

Detection and opening stream or bound input where possible. Adapters must not
require loading an expanded archive without limits. Cache keys include source
fingerprint, adapter identity/version, interchange schema, and relevant
conversion options.

Cached interchange or candidate data is never authoritative. A cache hit still
validates the source fingerprint and policy version. Native recovery state is
not a discardable adapter cache and follows Spec 003 retention guarantees.

Large files expose cancellable progress. Cancellation leaves no destination
change and removes incomplete temporary artifacts safely.

## Accessibility and interaction constraints

Every compatibility state has text and accessible names, not color alone.
The gray compatibility treatment after an accepted external save includes an
accessible explanation. Reports, target selection, filters, navigation, and
before/after controls are keyboard operable.

Normal opening and lossless saving remain direct. Modal interaction is limited
to ambiguity, fundamental recovery decisions, the first lossy external-save
choice, explicit experimental activation, and final session consolidation.

## Builder decisions

The builder may choose, subject to evidence and the approved semantics:

- interchange encoding and schema-evolution mechanism;
- internal versus isolated execution for each official adapter after license
  and threat review;
- sandbox technology per platform;
- cache implementation and safe resource ceilings;
- exact compact score indicator for imported unknown data;
- exact post-save compatibility marker treatment;
- functional-round-trip payload threshold and archival-source warning levels;
- certification corpus size per format/version;
- deterministic canonicalization and equivalent-byte filtering;
- stable family ordering in the target chooser.

## Remaining research and validation

- Complete the private read/write feature matrix for every selected target.
- Review all candidate parser, writer, and format-documentation licenses.
- Document clean-room and code-provenance decisions before implementation.
- Prototype the interchange model against at least one legacy binary and one
  modern archive-based format.
- Measure opaque-payload size, native conversion size, and Git deduplication.
- Validate first-loss save, repeated external saves, crash recovery, final tab
  closure, explicit discard, and later native consolidation.
- Test future-version recovery and adapter-upgrade reinterpretation.
- Prove that candidate re-read catches deliberately injected writer defects.
- Test sandbox escape boundaries, archive bombs, malformed graphs, timeouts,
  excessive diagnostics, and adapter crashes on all target platforms.
- Prototype the semantic loss comparison with real independent structures,
  linked sections, experiments, pickups, techniques, and formatting data.
- Verify every certified writer in the original target application and retain
  private evidence.

## Approval

Approved for implementation planning on 2026-11-20. The private capability
matrix, license and provenance review, interchange prototypes, sandbox tests,
round-trip corpus, target-application verification, and lifecycle validations
listed under Remaining research and validation must produce evidence before an
adapter or writer is advertised as supported.
