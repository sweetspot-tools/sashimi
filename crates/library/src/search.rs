//! Finding things. A query is structured data, not an expression: nothing a user types is run, and the same query saved as a
//! dynamic collection is only a way to ask again. Search never changes an item, a file or a project.

use crate::catalog::{Availability, Catalog, CatalogError, Item, ItemId, PersonalState};
use crate::probe::ModifiedState;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Field {
    Title,
    Subtitle,
    Artist,
    Credits,
    Instrument,
    Tuning,
    TrackCount,
    Key,
    Duration,
    Tempo,
    Project,
    SharedTag,
    Label,
    State,
    Created,
    Modified,
    RecentOpen,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum State {
    Local,
    RemoteOnly,
    Offline,
    Unavailable,
    /// A local copy differs from the revision it was saved as.
    Modified,
    UpdateAvailable,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Cmp {
    Eq,
    Lt,
    Le,
    Gt,
    Ge,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Filter {
    /// Words inside one field, without regard to case or accents (project, shared tag and label match as text, case-insensitively).
    Contains(Field, String),
    /// Track count and duration (milliseconds); created, modified and recent open (seconds). An item with no value never matches.
    Number(Field, Cmp, u64),
    State(State),
    Favorite(bool),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Sort {
    pub field: Field,
    pub descending: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Query {
    /// Words looked for in every text field of the index. All of them must be found, each as a prefix.
    pub text: Option<String>,
    pub filters: Vec<Filter>,
    /// Empty means by title. Ties always end by the item number, so the order never wobbles.
    pub sort: Vec<Sort>,
}

/// A saved local query over indexed fields and states. It copies, moves and alters nothing; it is personal and stays in the catalog.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DynamicCollection {
    pub name: String,
    pub query: Query,
}

/// The words of a text, as the index splits them. Punctuation and search operators are gone: what is left cannot be syntax.
fn words(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_string).collect()
}

fn column(field: Field) -> Option<&'static str> {
    Some(match field {
        Field::Title => "title",
        Field::Subtitle => "subtitle",
        Field::Artist => "artist",
        Field::Credits => "credits",
        Field::Instrument => "instruments",
        Field::Tuning => "tunings",
        Field::Key => "key",
        Field::Tempo => "tempo",
        _ => return None,
    })
}

#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Key {
    Num(i64),
    Text(String),
    None,
}

fn key_of(item: &Item, field: Field) -> Key {
    let text = |s: &str| Key::Text(s.to_lowercase());
    match field {
        Field::Title => text(&item.meta.title),
        Field::Subtitle => text(&item.meta.subtitle),
        Field::Artist => text(&item.meta.artist),
        Field::Credits => text(&item.meta.credits.join(" ")),
        Field::Instrument => text(&item.meta.instruments.join(" ")),
        Field::Tuning => text(&item.meta.tunings.join(" ")),
        Field::Key => item.meta.key.as_deref().map_or(Key::None, text),
        Field::Tempo => item.meta.tempo_summary.as_deref().map_or(Key::None, text),
        Field::TrackCount => Key::Num(item.meta.track_count as i64),
        Field::Duration => item.meta.duration_ms.map_or(Key::None, |d| Key::Num(d as i64)),
        Field::Created => Key::Num(item.created),
        Field::Modified => item.paths.iter().map(|m| m.mtime / 1_000_000_000).max().map_or(Key::None, Key::Num),
        Field::RecentOpen => item.opened.map_or(Key::None, Key::Num),
        Field::Project | Field::SharedTag | Field::Label | Field::State => Key::None,
    }
}

fn number_of(item: &Item, field: Field) -> Option<i64> {
    match key_of(item, field) {
        Key::Num(n) => Some(n),
        _ => None,
    }
}

fn compare(a: i64, cmp: Cmp, b: u64) -> bool {
    let b = b as i64;
    match cmp {
        Cmp::Eq => a == b,
        Cmp::Lt => a < b,
        Cmp::Le => a <= b,
        Cmp::Gt => a > b,
        Cmp::Ge => a >= b,
    }
}

fn has_state(item: &Item, s: State) -> bool {
    match s {
        State::Local => item.availability == Availability::Local,
        State::RemoteOnly => item.availability == Availability::RemoteOnly,
        State::Offline => item.availability == Availability::Offline,
        State::Unavailable => item.availability == Availability::Unavailable,
        State::Modified => item.paths.iter().any(|m| !m.missing && m.modified == ModifiedState::Modified),
        State::UpdateAvailable => item.update_available,
    }
}

impl Catalog {
    pub fn search(&self, q: &Query) -> Result<Vec<ItemId>, CatalogError> {
        // the words go through the full-text index; everything else is decided on the items it returns
        let mut clauses: Vec<String> = Vec::new();
        for w in q.text.as_deref().map(words).unwrap_or_default() {
            clauses.push(format!("\"{w}\"*"));
        }
        for f in &q.filters {
            if let Filter::Contains(field, value) = f {
                if let Some(col) = column(*field) {
                    for w in words(value) {
                        clauses.push(format!("{col} : \"{w}\"*"));
                    }
                } else if !matches!(field, Field::Project | Field::SharedTag | Field::Label) {
                    return Err(CatalogError::BadQuery(format!("{field:?} non è un campo di testo")));
                }
            }
            if let Filter::Number(field, _, _) = f {
                if !matches!(field, Field::TrackCount | Field::Duration | Field::Created | Field::Modified | Field::RecentOpen) {
                    return Err(CatalogError::BadQuery(format!("{field:?} non è un campo numerico")));
                }
            }
        }
        let ids: Vec<i64> = if clauses.is_empty() {
            let mut st = self.conn.prepare("SELECT id FROM items ORDER BY id")?;
            st.query_map([], |r| r.get::<_, i64>(0))?.collect::<Result<_, _>>()?
        } else {
            let mut st = self.conn.prepare("SELECT rowid FROM item_fts WHERE item_fts MATCH ?1 ORDER BY rowid")?;
            st.query_map([clauses.join(" AND ")], |r| r.get::<_, i64>(0))?.collect::<Result<_, _>>()?
        };
        let personal: HashMap<i64, PersonalState> = {
            let mut st = self.conn.prepare("SELECT item, data FROM personal")?;
            let rows = st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?;
            let mut map = HashMap::new();
            for row in rows {
                let (id, data) = row?;
                map.insert(id, serde_json::from_str(&data).map_err(|e| CatalogError::Sql(e.to_string()))?);
            }
            map
        };
        let projects: HashMap<i64, Vec<String>> = {
            let mut st = self.conn.prepare("SELECT item, project FROM memberships")?;
            let rows = st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?;
            let mut map: HashMap<i64, Vec<String>> = HashMap::new();
            for row in rows {
                let (id, p) = row?;
                map.entry(id).or_default().push(p);
            }
            map
        };
        let mut found: Vec<Item> = Vec::new();
        for id in ids {
            let Some(item) = self.item(ItemId(id))? else { continue };
            let empty = PersonalState::default();
            let mine = personal.get(&id).unwrap_or(&empty);
            let in_projects = projects.get(&id).map(Vec::as_slice).unwrap_or(&[]);
            let ok = q.filters.iter().all(|f| match f {
                Filter::Contains(Field::Label, v) => mine.labels.iter().any(|l| l.to_lowercase().contains(&v.to_lowercase())),
                Filter::Contains(Field::Project, v) => in_projects.iter().any(|p| p.to_lowercase().contains(&v.to_lowercase())),
                Filter::Contains(Field::SharedTag, v) => item.meta.shared_tags.iter().any(|t| t.to_lowercase().contains(&v.to_lowercase())),
                Filter::Contains(..) => true, // decided by the index above
                Filter::Number(field, cmp, v) => number_of(&item, *field).is_some_and(|n| compare(n, *cmp, *v)),
                Filter::State(s) => has_state(&item, *s),
                Filter::Favorite(want) => mine.favorite == *want,
            });
            if ok {
                found.push(item);
            }
        }
        let sorts = if q.sort.is_empty() { vec![Sort { field: Field::Title, descending: false }] } else { q.sort.clone() };
        found.sort_by(|a, b| {
            for s in &sorts {
                let (ka, kb) = (key_of(a, s.field), key_of(b, s.field));
                // an item with no value for the field is listed last, whichever way the field sorts
                let o = match (&ka, &kb) {
                    (Key::None, Key::None) => Ordering::Equal,
                    (Key::None, _) => return Ordering::Greater,
                    (_, Key::None) => return Ordering::Less,
                    _ if s.descending => kb.cmp(&ka),
                    _ => ka.cmp(&kb),
                };
                if o != Ordering::Equal {
                    return o;
                }
            }
            a.id.cmp(&b.id)
        });
        Ok(found.into_iter().map(|i| i.id).collect())
    }

    /// Saves a query under a name, replacing a collection of the same name.
    pub fn save_collection(&mut self, c: DynamicCollection) -> Result<(), CatalogError> {
        let text = serde_json::to_string(&c.query).map_err(|e| CatalogError::Sql(e.to_string()))?;
        self.conn.execute("INSERT INTO collections(name, query) VALUES (?1,?2) ON CONFLICT(name) DO UPDATE SET query = excluded.query", params![c.name, text])?;
        Ok(())
    }

    pub fn delete_collection(&mut self, name: &str) -> Result<(), CatalogError> {
        self.conn.execute("DELETE FROM collections WHERE name = ?1", [name])?;
        Ok(())
    }

    pub fn collections(&self) -> Result<Vec<DynamicCollection>, CatalogError> {
        let mut st = self.conn.prepare("SELECT name, query FROM collections ORDER BY name")?;
        let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        let mut out = Vec::new();
        for row in rows {
            let (name, query) = row?;
            out.push(DynamicCollection { name, query: serde_json::from_str(&query).map_err(|e| CatalogError::Sql(e.to_string()))? });
        }
        Ok(out)
    }

    /// Asks a saved query again, now.
    pub fn collection_results(&self, name: &str) -> Result<Vec<ItemId>, CatalogError> {
        let text: Option<String> = self.conn.query_row("SELECT query FROM collections WHERE name = ?1", [name], |r| r.get(0)).optional()?;
        let query: Query = serde_json::from_str(&text.ok_or(CatalogError::NotFound)?).map_err(|e| CatalogError::Sql(e.to_string()))?;
        self.search(&query)
    }
}
