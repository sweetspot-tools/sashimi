# Test Infrastructure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the prototype a test runner so every later plan can write its failing test first.

**Architecture:** Vitest runs pure TypeScript modules of `app/src` in Node, with no DOM. Logic that the UI needs is extracted into pure functions in `model.ts`, `sections.ts` and similar files, and tested there. Rust crates keep using `cargo test`.

**Tech Stack:** Vitest 5, TypeScript 6, pnpm, cargo.

**Spec:** none. This plan supports every spec in `docs/specs/`. It exists because the plans assume `pnpm --dir app test`.

## Global Constraints

- Test files are named `app/src/<module>.test.ts` and sit next to the module they test.
- `pnpm --dir app test` must pass before every commit.
- `pnpm --dir app exec tsc --noEmit` must pass before every commit.
- Test files must not import `document`, `window` or Tauri APIs.

## Review Focus

- A module that touches `document` at import time cannot be tested in Node: `commands.ts`, `context.ts`, `dialogs.ts`, `main.ts`. Extract the logic, do not stub the DOM.
- Type-only imports of interfaces from `model.ts` must use `import type` in tests so Node does not look for runtime exports.

---

## Status

| Area | State | Evidence |
| --- | --- | --- |
| Vitest installed, `test` script | done | `app/package.json` script `test` |
| First tests over existing pure logic | done | `app/src/sections.test.ts`, `app/src/model.test.ts` |
| Rust crate tests | partial | `cargo test` in `crates/formats` passes 3 tests in `tests/robustness.rs`. `crates/audio` needs `libasound2-dev` to build, absent in the cloud container |
| CI runs the tests | done, green on commit 731f1de | `.github/workflows/test.yml` |

### Task 1: Vitest and the first pure-logic tests

**Evidence:** `app/package.json`, `app/src/sections.test.ts` (`carve`), `app/src/model.test.ts` (`setRepeat`).

**Files:**
- Modify: `app/package.json`
- Create: `app/src/sections.test.ts`, `app/src/model.test.ts`

**Interfaces:**
- Produces: `pnpm --dir app test` runs `vitest run` and exits non-zero on failure.

- [x] **Step 1: Write the failing test** `carve splits a section and names the rest with a number`: `carve(song(["Strofa",0,0,0,0,0,0,0]), 2, 3, "Ponte")` gives `Strofa:0-1 Ponte:2-3 Strofa 2:4-7`.
- [x] **Step 2: Run it to verify it fails** with `pnpm --dir app test`, expecting a missing runner or missing export.
- [x] **Step 3: Add `vitest` as a dev dependency and the `"test": "vitest run"` script** in `app/package.json`.
- [x] **Step 4: Run `pnpm --dir app test`**, expecting 9 tests passing in 2 files.
- [x] **Step 5: Commit** `git add app/package.json app/pnpm-lock.yaml app/src/*.test.ts && git commit -m "test: add vitest and tests for carve and setRepeat"`.

### Task 2: Rust tests and a CI gate

**Files:**
- Create: `.github/workflows/test.yml`
- Modify: `crates/formats`, `crates/audio` only if their tests do not run

**Interfaces:**
- Consumes: `pnpm --dir app test`, `pnpm --dir app exec tsc --noEmit`, `cargo test` in each crate.
- Produces: a workflow named `test` that runs on every push and pull request.

- [x] **Step 1: Run `cargo test` in `crates/formats` and `crates/audio`** and record which pass. Result: formats passes 3 tests, audio needs the ALSA headers.
- [x] **Step 2: Write the workflow** with three jobs: app tests and type check on Node 24 with pnpm 12 as in `release.yml`, `cargo test` for `crates/formats`, `cargo test` for `crates/audio`.
- [x] **Step 3: Push a branch** and verify the workflow turns green with `gh api repos/sweetspot-tools/sashimi/actions/runs --jq '.workflow_runs[0].conclusion'`. Expected: `success`.
- [x] **Step 4: Commit** `git add .github/workflows/test.yml && git commit -m "ci: run app and crate tests"`.
