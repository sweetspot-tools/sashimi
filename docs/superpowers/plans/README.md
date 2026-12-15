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

| Plan | Spec | Status |
| --- | --- | --- |
