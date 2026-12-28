# Catalog scale prototype

Evidence for the planning constraint in Spec 009 ("Measure catalog size and incremental indexing cost on large libraries").
Source: `crates/library/tests/catalog_store.rs`, test `catalog_scale_report` (`cargo test --test catalog_store -- --ignored --nocapture`).
Store: SQLite through `rusqlite` (bundled), rollback journal (no WAL), one writer, `synchronous` at its default.
Machine: 4 cores, Linux 6.18, 2026-12.

50,000 items, one path each, metadata of about 165 bytes (title, artist, track count):

| Measure | Debug build | Release build |
| --- | --- | --- |
| Insert 50,000 items in one transaction | 1.80 s | 0.48 s |
| Key lookup (516 lookups) | 62 microseconds each | 37 microseconds each |
| Database size | 19,788 KiB | 19,788 KiB |
| Bytes per item | 405 | 405 |
| Largest stored metadata | 165 bytes | 165 bytes |

Reading: a 50,000-composition library costs about 20 MiB and indexes in well under two seconds in bulk. Lookups by identity stay in
the tens of microseconds. The catalog refuses any item whose metadata exceeds 16 KiB, so no musical payload can hide in it.
These are not thresholds; they are the baseline later changes are compared against. Incremental scan cost is measured separately in
the scanner tests (an unchanged file is not probed again).
