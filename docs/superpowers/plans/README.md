# Implementation plans

One plan per approved spec in `docs/specs/`. Each plan follows the
`superpowers:writing-plans` format and cites its spec in the `Spec:` header.
Tasks that the prototype already delivers are checked (`- [x]`) and carry an
`Evidence:` line naming the file and symbol. Unchecked tasks are the remaining
work.

Execution uses `superpowers:executing-plans` or
`superpowers:subagent-driven-development`.

## Conventions shared by all plans

- Language of the plans: English, like the specs.
- Prototype frontend: `app/` (Tauri 2, vanilla TypeScript, canvas score). The
  in-memory model lives in `app/src/model.ts`. The spec model
  (`docs/specs/001-musical-model.md`) is meant to move to a Rust core later;
  until then plans target the TypeScript prototype unless a spec says Rust.
- Rust crates: `crates/formats` (gp5, gpx, gpif readers), `crates/audio`
  (synth and mixer).
- Tests: TypeScript tests use Vitest, files named `app/src/**/*.test.ts`, run
  with `pnpm --dir app test`. Rust tests use `cargo test` inside the crate.
  Plan 000 introduces Vitest.
- Type check and build gate: `pnpm --dir app exec tsc --noEmit` and
  `pnpm --dir app exec vite build`.
- Commit messages: conventional commits, lower case, imperative.

## Index

Work a plan postponed is tracked in [deferred-items.md](deferred-items.md).

Counts come from the checkboxes. Regenerate them after each task.

| Plan | Spec | Tasks | Done | Partial | Open |
| --- | --- | --- | --- | --- | --- |
| [000 Test Infrastructure](2026-12-15-000-test-infrastructure.md) | none | 2 | 2 | 0 | 0 |
| [001 Fundamental Musical Model](2026-12-15-001-musical-model.md) | docs/specs/001-musical-model.md | 21 | 21 | 0 | 0 |
| [002 Editing Operations](2026-12-15-002-editing-operations.md) | docs/specs/002-editing-operations.md | 27 | 27 | 0 | 0 |
| [003 File Lifecycle and Compatibility](2026-12-15-003-file-lifecycle-and-compatibility.md) | docs/specs/003-file-lifecycle-and-compatibility.md | 23 | 23 | 0 | 0 |
| [004 Experiments](2026-12-15-004-experiments.md) | docs/specs/004-experiments.md | 16 | 16 | 0 | 0 |
| [005 History, Review, and Asynchronous Collaboration](2026-12-15-005-history-review-and-collaboration.md) | docs/specs/005-history-review-and-collaboration.md | 18 | 18 | 0 | 0 |
| [006 Workspace, Notation Presentation and Layout](2026-12-15-006-workspace-notation-and-layout.md) | docs/specs/006-workspace-notation-and-layout.md | 22 | 22 | 0 | 0 |
| [007 Playback, MIDI, and Tempo-Map Export](2026-12-15-007-playback-midi-and-tempo-map-export.md) | docs/specs/007-playback-midi-and-tempo-map-export.md | 20 | 20 | 0 | 0 |
| [008 Format Adapters and Round-Trip Compatibility](2026-12-15-008-format-adapters-and-round-trip-compatibility.md) | docs/specs/008-format-adapters-and-round-trip-compatibility.md | 23 | 3 | 0 | 20 |
| [009 Library and Virtual Projects](2026-12-15-009-library-and-virtual-projects.md) | docs/specs/009-library-and-virtual-projects.md | 21 | 21 | 0 | 0 |
| [010 Harmonic Guidance](2026-12-15-010-harmonic-guidance.md) | docs/specs/010-harmonic-guidance.md | 15 | 1 | 0 | 14 |
| [011 AI Assistance](2026-12-15-011-ai-assistance.md) | docs/specs/011-ai-assistance.md | 20 | 1 | 2 | 17 |
| [012 DAW Link and Synchronization](2026-12-15-012-daw-link-and-synchronization.md) | docs/specs/012-daw-link-and-synchronization.md | 16 | 1 | 0 | 15 |
