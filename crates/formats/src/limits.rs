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
    /// Issues kept in a report; the rest are folded into one summary issue.
    pub max_diagnostics: usize,
    /// Element nesting depth.
    pub max_recursion: usize,
    /// Wall time for one read.
    pub deadline: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Limits { max_bytes: crate::MAX_BYTES, max_expansion_ratio: 100, max_entities: 5_000_000, max_diagnostics: 500, max_recursion: 64, deadline: Duration::from_secs(30) }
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
}

impl Budget {
    pub fn new(limits: &Limits) -> Budget {
        Budget { limits: limits.clone(), start: Instant::now(), cancel: None }
    }

    /// A budget that also stops when `cancel` is asked.
    pub fn with_cancel(limits: &Limits, cancel: crate::CancelToken) -> Budget {
        Budget { cancel: Some(cancel), ..Budget::new(limits) }
    }

    pub fn check(&self) -> Result<()> {
        if self.cancel.as_ref().is_some_and(|c| c.is_cancelled()) {
            return Err(crate::CANCELLED.into());
        }
        if self.start.elapsed() >= self.limits.deadline {
            return Err("La lettura ha superato il tempo massimo consentito.".into());
        }
        Ok(())
    }

    pub fn entities(&self, n: usize) -> Result<()> {
        if n > self.limits.max_entities {
            return Err("Il file contiene troppe entità: supera il limite di lettura.".into());
        }
        Ok(())
    }
}
