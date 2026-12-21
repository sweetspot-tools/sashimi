//! Resource ceilings for reading untrusted files: size, expansion ratio, entities, nesting, diagnostics and wall time.
//! A file that hits one is refused with a clear message; it never hangs the application or fills memory.

use crate::Result;
use std::time::{Duration, Instant};

#[derive(Clone, Debug)]
pub struct Limits {
    /// Source file size, and the size of any expanded container entry.
    pub max_bytes: u64,
    /// Expanded size over compressed size of one container entry.
    pub max_expansion_ratio: u32,
    /// Tracks, bars and XML nodes.
    pub max_entities: usize,
    /// Beats and notes once every reference of a file that stores them by reference has been followed.
    pub max_expanded: usize,
    /// Issues kept in a report; the rest are folded into one summary issue.
    pub max_diagnostics: usize,
    /// Element nesting depth.
    pub max_recursion: usize,
    /// Wall time for one read.
    pub deadline: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Limits { max_bytes: crate::MAX_BYTES, max_expansion_ratio: 100, max_entities: 5_000_000, max_expanded: 1_000_000, max_diagnostics: 500, max_recursion: 64, deadline: Duration::from_secs(30) }
    }
}

/// An entry this small may expand past the ratio: a tiny valid score is mostly boilerplate. Larger ones may not.
const RATIO_FLOOR: u64 = 256 * 1024;

impl Limits {
    /// The most a container entry of `compressed` bytes may expand to.
    pub fn expansion_cap(&self, compressed: u64) -> u64 {
        compressed.saturating_mul(self.max_expansion_ratio as u64).max(RATIO_FLOOR).min(self.max_bytes)
    }
}

/// Limits plus the clock of one read. Parsers call `check` at each track and bar.
pub struct Budget {
    pub limits: Limits,
    start: Instant,
    cancel: Option<crate::CancelToken>,
    expanded: std::sync::atomic::AtomicUsize,
    checks: std::sync::atomic::AtomicUsize,
}

const TOO_MANY: &str = "Il file contiene troppe entità: supera il limite di lettura.";

impl Budget {
    pub fn new(limits: &Limits) -> Budget {
        Budget { limits: limits.clone(), start: Instant::now(), cancel: None, expanded: 0.into(), checks: 0.into() }
    }

    /// A budget that also stops when `cancel` is asked.
    pub fn with_cancel(limits: &Limits, cancel: crate::CancelToken) -> Budget {
        Budget { cancel: Some(cancel), ..Budget::new(limits) }
    }

    /// How many times a parser has asked whether to go on: a parser that looks only at its headers is slow to stop on a big file.
    pub fn checks(&self) -> usize {
        self.checks.load(std::sync::atomic::Ordering::Relaxed)
    }

    pub fn check(&self) -> Result<()> {
        self.checks.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        if self.cancel.as_ref().is_some_and(|c| c.is_cancelled()) {
            return Err(crate::CANCELLED.into());
        }
        if self.start.elapsed() >= self.limits.deadline {
            return Err("La lettura ha superato il tempo massimo consentito.".into());
        }
        Ok(())
    }

    /// Counts `n` more beats or notes built from references. A file that says the same bar a thousand times is small on disk and huge here.
    pub fn expand(&self, n: usize) -> Result<()> {
        let total = self.expanded.fetch_add(n, std::sync::atomic::Ordering::Relaxed).saturating_add(n);
        if total > self.limits.max_expanded { return Err(TOO_MANY.into()) }
        Ok(())
    }

    /// Fails if `expand` went past the ceiling, whoever swallowed its error.
    pub fn within(&self) -> Result<()> {
        if self.expanded.load(std::sync::atomic::Ordering::Relaxed) > self.limits.max_expanded { return Err(TOO_MANY.into()) }
        Ok(())
    }

    pub fn entities(&self, n: usize) -> Result<()> {
        if n > self.limits.max_entities {
            return Err(TOO_MANY.into());
        }
        Ok(())
    }
}
