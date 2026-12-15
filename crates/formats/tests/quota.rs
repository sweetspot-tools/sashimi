use sashimi_formats::fsio::fingerprint;
use sashimi_formats::quota::{Candidate, Category, DEFAULT_QUOTA, MIN_QUOTA, Unit, parse_quota, plan_eviction, usage_report};
use sashimi_formats::workcopy::{Entry, Key, Protection};
use std::path::PathBuf;
use std::time::{Duration, UNIX_EPOCH};

const MB: u64 = 1024 * 1024;
fn cand(id: &str, category: Category, size_mb: u64, used: u64) -> Candidate {
    Candidate { id: id.into(), category, size: size_mb * MB, last_used: UNIX_EPOCH + Duration::from_secs(used), protection: Protection::Clean, regenerable: true, unsynchronized: false, active_recovery: false }
}

#[test]
fn default_is_512_mb() {
    assert_eq!(DEFAULT_QUOTA, 512 * MB);
    assert_eq!(MIN_QUOTA, 128 * MB);
}

#[test]
fn parse_quota_rejects_below_128_mb() {
    assert!(parse_quota(127.0, Unit::Mb).is_err());
    assert!(parse_quota(0.1, Unit::Gb).is_err());
    assert_eq!(parse_quota(128.0, Unit::Mb).unwrap(), 128 * MB);
    assert_eq!(parse_quota(0.125, Unit::Gb).unwrap(), 128 * MB);
    assert_eq!(parse_quota(2.0, Unit::Gb).unwrap(), 2048 * MB);
}

#[test]
fn parse_quota_rejects_values_that_are_not_sizes() {
    for v in [f64::NAN, f64::INFINITY, -512.0, 0.0, 1e30] {
        assert!(parse_quota(v, Unit::Mb).is_err(), "{v}");
    }
}

#[test]
fn evicts_oldest_clean_first() {
    let list = [cand("new", Category::WorkingCopy, 100, 300), cand("old", Category::WorkingCopy, 100, 100), cand("mid", Category::WorkingCopy, 100, 200)];
    // 300 MB used, quota 250: dropping the oldest is enough
    assert_eq!(plan_eviction(&list, 250 * MB), vec!["old".to_string()]);
    // quota 150: the two oldest go, in age order
    assert_eq!(plan_eviction(&list, 150 * MB), vec!["old".to_string(), "mid".to_string()]);
    assert!(plan_eviction(&list, 300 * MB).is_empty());
}

#[test]
fn never_evicts_exclusive_unsynchronized_or_active_recovery_states() {
    let mut a = cand("exclusive", Category::WorkingCopy, 200, 1);
    a.protection = Protection::Exclusive;
    let mut b = cand("unsynced", Category::WorkingCopy, 200, 2);
    b.unsynchronized = true;
    let mut c = cand("active", Category::Recovery, 200, 3);
    c.active_recovery = true;
    // far over the quota, and still nothing may go
    assert!(plan_eviction(&[a, b, c], 10 * MB).is_empty());
}

#[test]
fn evicts_regenerable_before_clean_non_regenerable() {
    let mut keep_longer = cand("clean-not-regenerable", Category::Recovery, 100, 1); // older, but not regenerable
    keep_longer.regenerable = false;
    let regenerable = cand("regenerable", Category::WorkingCopy, 100, 500);
    assert_eq!(plan_eviction(&[keep_longer.clone(), regenerable.clone()], 150 * MB), vec!["regenerable".to_string()]);
    assert_eq!(plan_eviction(&[keep_longer, regenerable], 50 * MB), vec!["regenerable".to_string(), "clean-not-regenerable".to_string()]);
}

#[test]
fn protected_entries_count_toward_use_but_are_skipped() {
    let mut p = cand("p", Category::WorkingCopy, 400, 1);
    p.protection = Protection::Exclusive;
    let list = [p, cand("c", Category::WorkingCopy, 100, 2)];
    // 500 MB used against 450: the clean entry is evicted although that leaves the quota exceeded
    assert_eq!(plan_eviction(&list, 450 * MB), vec!["c".to_string()]);
}

#[test]
fn usage_report_sums_by_category() {
    let mut p = cand("p", Category::WorkingCopy, 40, 5);
    p.protection = Protection::Exclusive;
    let list = [cand("a", Category::WorkingCopy, 10, 100), p, cand("r", Category::Recovery, 5, 700)];
    let u = usage_report(&list);
    assert_eq!(u.total, 55 * MB);
    let wc = u.categories.iter().find(|c| c.category == Category::WorkingCopy).unwrap();
    assert_eq!((wc.count, wc.size, wc.protected_size), (2, 50 * MB, 40 * MB));
    assert_eq!(wc.last_use, Some(UNIX_EPOCH + Duration::from_secs(100)));
    let r = u.categories.iter().find(|c| c.category == Category::Recovery).unwrap();
    assert_eq!((r.count, r.size, r.protected_size), (1, 5 * MB, 0));
    assert_eq!(usage_report(&[]).total, 0);
}

#[test]
fn a_working_copy_entry_becomes_a_candidate() {
    let e = Entry { key: Key { identity: None, path: PathBuf::from("/m/a.gp5"), source_fp: fingerprint(b"s"), source_rev: None }, native_fp: fingerprint(b"n"), protection: Protection::Exclusive, size: 7, last_used: UNIX_EPOCH };
    let c = Candidate::from_entry(&e);
    assert_eq!((c.category, c.size, c.protection, c.regenerable), (Category::WorkingCopy, 7, Protection::Exclusive, false));
    let clean = Candidate::from_entry(&Entry { protection: Protection::Clean, ..e });
    assert!(clean.regenerable);
}
