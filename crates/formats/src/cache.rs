//! A bounded cache of opened documents. A key says which bytes, read by which adapter, under which interchange schema and options,
//! so a different adapter version or option is a different entry. A hit is only valid while the source still has the fingerprint
//! the entry was made from, and the caller says what that is now.

use crate::model::Opened;
use std::collections::VecDeque;

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct CacheKey {
    pub fingerprint: String,
    pub adapter: String,
    pub adapter_version: String,
    pub schema: u32,
    /// The conversion options that change what is read, in a stable text form.
    pub options: String,
}

pub struct Cache {
    entries: VecDeque<(CacheKey, Opened, usize)>,
    max_entries: usize,
    max_bytes: usize,
    bytes: usize,
    hits: std::sync::atomic::AtomicUsize,
}

impl Default for Cache {
    fn default() -> Self {
        Cache::with_limits(64, 64 * 1024 * 1024)
    }
}

impl Cache {
    pub fn with_limits(max_entries: usize, max_bytes: usize) -> Cache {
        Cache { entries: VecDeque::new(), max_entries, max_bytes, bytes: 0, hits: Default::default() }
    }

    /// What a document costs in the cache: the size of its serialized form, which is what crosses to the interface.
    pub fn size_of(v: &Opened) -> usize {
        serde_json::to_vec(v).map_or(usize::MAX, |b| b.len())
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn bytes(&self) -> usize {
        self.bytes
    }

    /// How many times `get` has answered from the cache.
    pub fn hits(&self) -> usize {
        self.hits.load(std::sync::atomic::Ordering::Relaxed)
    }

    pub fn clear(&mut self) {
        self.entries.clear();
        self.bytes = 0;
    }

    /// The cached document for `k`, only while the source still has `current_fingerprint`.
    pub fn get(&self, k: &CacheKey, current_fingerprint: &str) -> Option<Opened> {
        if k.fingerprint != current_fingerprint {
            return None;
        }
        let hit = self.entries.iter().find(|(key, ..)| key == k).map(|(_, v, _)| v.clone());
        if hit.is_some() {
            self.hits.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        }
        hit
    }

    /// Keeps `v` under `k`, dropping the oldest entries to stay within both bounds. A document bigger than the whole byte budget is not kept.
    pub fn put(&mut self, k: CacheKey, v: Opened) {
        if let Some(at) = self.entries.iter().position(|(key, ..)| *key == k) {
            let (_, _, old) = self.entries.remove(at).expect("position is in range");
            self.bytes -= old;
        }
        let size = Cache::size_of(&v);
        if size > self.max_bytes || self.max_entries == 0 {
            return;
        }
        while self.entries.len() >= self.max_entries || self.bytes + size > self.max_bytes {
            let Some((_, _, old)) = self.entries.pop_front() else { break };
            self.bytes -= old;
        }
        self.bytes += size;
        self.entries.push_back((k, v, size));
    }
}
