//! One storage quota for recovery states and clean native working copies, and the order in which entries go when it is exceeded.
//! Policy only: this module decides, it deletes nothing.

use crate::workcopy::{Entry, Protection, entry_id};
use std::time::SystemTime;

const MB: u64 = 1024 * 1024;
pub const DEFAULT_QUOTA: u64 = 512 * MB;
pub const MIN_QUOTA: u64 = 128 * MB;

pub type EntryId = String;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Unit {
    Mb,
    Gb,
}

/// A numeric value with its unit, as the settings take it. Below the minimum, or not a size, is an error.
pub fn parse_quota(value: f64, unit: Unit) -> Result<u64, String> {
    let factor = match unit {
        Unit::Mb => MB as f64,
        Unit::Gb => (1024 * MB) as f64,
    };
    let bytes = value * factor;
    if !bytes.is_finite() || bytes <= 0.0 || bytes >= u64::MAX as f64 {
        return Err("La quota deve essere un numero positivo.".into());
    }
    let bytes = bytes.round() as u64;
    if bytes < MIN_QUOTA {
        return Err("La quota minima è 128 MB.".into());
    }
    Ok(bytes)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Category {
    WorkingCopy,
    Recovery,
}

/// What the policy needs to know about one stored entry.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Candidate {
    pub id: EntryId,
    pub category: Category,
    pub size: u64,
    pub last_used: SystemTime,
    /// `Exclusive` holds changes found nowhere else.
    pub protection: Protection,
    /// Can be rebuilt from its source: goes before a clean entry that cannot.
    pub regenerable: bool,
    /// Data that has not reached its remote.
    pub unsynchronized: bool,
    /// One of the three active recovery states of a document.
    pub active_recovery: bool,
}
impl Candidate {
    /// A native working copy: a clean one can be rebuilt from its external file.
    pub fn from_entry(e: &Entry) -> Candidate {
        Candidate {
            id: entry_id(&e.key),
            category: Category::WorkingCopy,
            size: e.size,
            last_used: e.last_used,
            protection: e.protection,
            regenerable: e.protection == Protection::Clean,
            unsynchronized: false,
            active_recovery: false,
        }
    }
    fn evictable(&self) -> bool {
        self.protection == Protection::Clean && !self.unsynchronized && !self.active_recovery
    }
}

/// The entries to remove, in order, to get back under `quota`: regenerable before other clean ones, least recently used first.
/// Protected entries count toward the use but are never listed, so the quota may stay exceeded.
pub fn plan_eviction(entries: &[Candidate], quota: u64) -> Vec<EntryId> {
    let mut total: u64 = entries.iter().map(|c| c.size).sum();
    let mut order: Vec<&Candidate> = entries.iter().filter(|c| c.evictable()).collect();
    order.sort_by_key(|c| (!c.regenerable, c.last_used));
    let mut out = Vec::new();
    for c in order {
        if total <= quota {
            break;
        }
        total -= c.size;
        out.push(c.id.clone());
    }
    out
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CategoryUsage {
    pub category: Category,
    pub count: usize,
    pub size: u64,
    pub last_use: Option<SystemTime>,
    /// Bytes that a cleanup would not remove.
    pub protected_size: u64,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Usage {
    pub total: u64,
    pub categories: Vec<CategoryUsage>,
}

/// Total and per-category use, as the settings show it.
pub fn usage_report(entries: &[Candidate]) -> Usage {
    let mut categories: Vec<CategoryUsage> = Vec::new();
    for c in entries {
        let slot = match categories.iter().position(|u| u.category == c.category) {
            Some(i) => i,
            None => {
                categories.push(CategoryUsage { category: c.category, count: 0, size: 0, last_use: None, protected_size: 0 });
                categories.len() - 1
            }
        };
        let u = &mut categories[slot];
        u.count += 1;
        u.size += c.size;
        u.last_use = Some(u.last_use.map_or(c.last_used, |t| t.max(c.last_used)));
        if !c.evictable() {
            u.protected_size += c.size;
        }
    }
    categories.sort_by_key(|u| u.category);
    Usage { total: entries.iter().map(|c| c.size).sum(), categories }
}
