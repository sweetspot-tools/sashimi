# Deferred items

A living backlog for what a plan chose to postpone: minors from final reviews, interface work a plan did not cover, and parts that wait on a later spec. Append under the plan that produced the item. When an item is done, check it and name the commit. Rulings behind each item are in that plan's `*-rulings.md`.

## From plan 009 (Library and Virtual Projects)

### Do before the next plan wires more of the library to the interface

- [ ] Symlinked directories inside an authorized root are followed out of it (`crates/library/src/scan.rs`, bounded only by depth and file count). Do not follow links that leave the root.
- [ ] `catalog_authorize_root`, `scorep_export` (overwrites), `scorep_apply_import` and `rebuild_plan` act on any path the webview sends. Ask for confirmation natively, or take the path from a native dialog.
- [ ] Interface controls for flows that already have commands: rescan a root, list and restore from quarantine, write a backup, plan and apply a rebuild, create and edit a project, labels and favorites, save a collection, revoke a root. The panel text about restoring within 30 days is true of the data, but nothing lists it yet.
- [ ] Scan and package reads hold the catalog lock for their whole duration (`app/src-tauri/src/catalog.rs`). Add progress and cancellation, and scan against a second connection or in chunks.
- [ ] Remove the committed test artifacts `crates/library/music/` and `crates/library/relative/`.

### Wait for spec 005 (history, remote)

- [ ] Real remote provider. Until then only `NoRemote` exists.
- [ ] Permanent delete takes remote references from the project. Take them from the catalog's own record, or have the provider verify the reference holds the composition, before a real provider is wired.
- [ ] A package revision is dropped when the local copy is older or divergent. Write it as a replica or keep a revision cache.
- [ ] A complete package cannot carry an unversioned pin or an occurrence whose composition is missing. A purely local project cannot be exported complete, and a deletion backup is refused for such a composition.
- [ ] "Nuova identità" is not carried through. `PendingRewrite` is returned and then dropped. The save pipeline must write the new identity. Until then the copy still declares the old one and a rename makes it a duplicate again.
- [ ] Materialize choice control in the panel (three-way open of a remote-only song).
- [ ] Permanent deletion of remote history.

### Minors

- [ ] Project folders live inside the catalog folder. Move `projects/` beside it, or make the library take a separate projects directory.
- [ ] `finish_item` in `delete.rs` trashes the first live non-backup path, which may be a replica, not the primary. Other copies stay and the next scan brings the composition back.
- [ ] Hard-linked files show as duplicates. The plan asked for `(dev, inode)` pairs.
- [ ] `remove_offline` trusts the recorded state instead of re-reading the file, unlike `cleanup_unpinned`.
- [ ] A downloaded file is mapped Primary and Clean without probing its identity.
- [ ] `project_open_mode` decides from the recorded revision without re-probing the primary.
- [ ] `Destinations` stores one global project override, so per-project folders cannot be stored.
- [ ] `validate()` does not check `Project.id` with `safe_id` for projects built in code.
- [ ] An `ImportPlan` stays in app state (up to 1 GiB) until applied or replaced. Clear it on cancel.
- [ ] Search loads one item per id with an unprepared query. Prepare it and load in one pass before the 50,000 item target.
- [ ] `remove_from_library` and `remove_offline` leave `downloads` rows behind, and `restore` does not put memberships back.
- [ ] Schema `init` handles only 0 to 1. Add a migration path before the first schema change.
