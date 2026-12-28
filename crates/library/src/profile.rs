//! What a project profile is made of. A profile is data: named fields with a kind and a scope, defaults, and a few fixed summaries.
//! There is no script, no formula, no validation code and no network behind any of it: every type is closed and strict, so a
//! definition that asks for more than the list below cannot even be read.

use crate::project::{GroupId, OccurrenceId, Project};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const MAX_PROFILE_BYTES: usize = 256 * 1024;
const MAX_FIELDS: usize = 100;
const MAX_CHOICES: usize = 100;
const MAX_TEXT: usize = 1_000;
const MAX_MULTILINE: usize = 64 * 1024;
const MAX_DURATION_MS: u64 = 100 * 3600 * 1000;

/// A value a field holds. Dates are `YYYY-MM-DD` text and durations are milliseconds, so a manifest never needs a clock or a locale.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
pub enum FieldValue {
    Text(String),
    Number(f64),
    Bool(bool),
    Date(String),
    DurationMs(u64),
    Choice(String),
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
pub enum FieldKind {
    Text,
    Multiline,
    Number,
    Boolean,
    Date,
    Duration,
    Choice(Vec<String>),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Scope {
    Project,
    Group,
    Occurrence,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FieldDef {
    pub key: String,
    pub label: String,
    pub kind: FieldKind,
    pub scope: Scope,
    #[serde(default)]
    pub default: Option<FieldValue>,
    #[serde(default)]
    pub required: bool,
    #[serde(default)]
    pub order: u32,
    #[serde(default = "yes")]
    pub visible: bool,
}

fn yes() -> bool {
    true
}

/// A summary the interface can show over a project. A fixed list of kinds: there is no expression to evaluate.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
pub enum SummaryKind {
    Count,
    SumNumber(String),
    TotalDuration(String),
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SummaryDef {
    pub label: String,
    pub kind: SummaryKind,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProfileDef {
    pub name: String,
    /// The built-in template this profile was started from, if any. Kept after the profile is changed, so the link is visible.
    #[serde(default)]
    pub source_template: Option<String>,
    #[serde(default)]
    pub fields: Vec<FieldDef>,
    #[serde(default)]
    pub default_group_by: Option<String>,
    #[serde(default)]
    pub default_sort: Vec<String>,
    #[serde(default)]
    pub summaries: Vec<SummaryDef>,
}

impl ProfileDef {
    /// The profile of a collection with no particular shape.
    pub fn generic() -> ProfileDef {
        ProfileDef { name: "Raccolta".into(), source_template: Some("generic".into()), fields: Vec::new(), default_group_by: None, default_sort: Vec::new(), summaries: Vec::new() }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ProfileError {
    TooLarge,
    WrongKind,
    NotInChoices,
    Invalid(String),
}
impl std::fmt::Display for ProfileError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ProfileError::TooLarge => write!(f, "Il profilo è troppo grande."),
            ProfileError::WrongKind => write!(f, "Il valore non è del tipo del campo."),
            ProfileError::NotInChoices => write!(f, "Il valore non è tra le scelte del campo."),
            ProfileError::Invalid(why) => write!(f, "{why}"),
        }
    }
}
impl std::error::Error for ProfileError {}

fn bad<T>(why: impl Into<String>) -> Result<T, ProfileError> {
    Err(ProfileError::Invalid(why.into()))
}

/// The five curated profiles, in the order they are offered.
pub fn builtin_profiles() -> Vec<ProfileDef> {
    let f = |key: &str, label: &str, kind: FieldKind, scope: Scope, order: u32| FieldDef { key: key.into(), label: label.into(), kind, scope, default: None, required: false, order, visible: true };
    let choice = |items: &[&str]| FieldKind::Choice(items.iter().map(|s| s.to_string()).collect());
    let sum = |label: &str, kind: SummaryKind| SummaryDef { label: label.into(), kind };
    let mut album = ProfileDef { name: "Album".into(), source_template: Some("album".into()), ..ProfileDef::generic() };
    album.fields = vec![f("artist", "Artista", FieldKind::Text, Scope::Project, 0), f("release_date", "Uscita", FieldKind::Date, Scope::Project, 1), f("disc", "Disco", FieldKind::Number, Scope::Occurrence, 2), f("duration", "Durata", FieldKind::Duration, Scope::Occurrence, 3)];
    album.default_group_by = Some("disc".into());
    album.default_sort = vec!["order".into()];
    album.summaries = vec![sum("Brani", SummaryKind::Count), sum("Durata totale", SummaryKind::TotalDuration("duration".into()))];
    let mut setlist = ProfileDef { name: "Scaletta dal vivo".into(), source_template: Some("setlist".into()), ..ProfileDef::generic() };
    setlist.fields = vec![f("venue", "Locale", FieldKind::Text, Scope::Project, 0), f("event_date", "Data", FieldKind::Date, Scope::Project, 1), f("break_after", "Pausa dopo", FieldKind::Boolean, Scope::Group, 2), f("tempo_bpm", "BPM", FieldKind::Number, Scope::Occurrence, 3), f("duration", "Durata", FieldKind::Duration, Scope::Occurrence, 4), f("segue", "Attacca", FieldKind::Boolean, Scope::Occurrence, 5), f("cue", "Note di scena", FieldKind::Multiline, Scope::Occurrence, 6)];
    setlist.default_sort = vec!["order".into()];
    setlist.summaries = vec![sum("Brani", SummaryKind::Count), sum("Durata totale", SummaryKind::TotalDuration("duration".into()))];
    let mut status = f("status", "Stato", choice(&["da imparare", "in studio", "pronto", "da ripassare"]), Scope::Occurrence, 0);
    status.required = true;
    status.default = Some(FieldValue::Choice("da imparare".into()));
    let mut repertoire = ProfileDef { name: "Repertorio".into(), source_template: Some("repertoire".into()), ..ProfileDef::generic() };
    repertoire.fields = vec![status, f("priority", "Priorità", choice(&["alta", "media", "bassa"]), Scope::Occurrence, 1), f("last_played", "Ultima esecuzione", FieldKind::Date, Scope::Occurrence, 2)];
    repertoire.default_group_by = Some("status".into());
    repertoire.default_sort = vec!["title".into()];
    repertoire.summaries = vec![sum("Brani", SummaryKind::Count)];
    let mut teaching = ProfileDef { name: "Percorso didattico".into(), source_template: Some("teaching".into()), ..ProfileDef::generic() };
    teaching.fields = vec![f("student", "Allievo", FieldKind::Text, Scope::Project, 0), f("level", "Livello", choice(&["principiante", "intermedio", "avanzato"]), Scope::Project, 1), f("goal", "Obiettivo del gruppo", FieldKind::Multiline, Scope::Group, 2), f("objective", "Obiettivo", FieldKind::Multiline, Scope::Occurrence, 3), f("practice_minutes", "Minuti di studio", FieldKind::Number, Scope::Occurrence, 4), f("done", "Fatto", FieldKind::Boolean, Scope::Occurrence, 5)];
    teaching.default_sort = vec!["order".into()];
    teaching.summaries = vec![sum("Brani", SummaryKind::Count), sum("Minuti di studio", SummaryKind::SumNumber("practice_minutes".into()))];
    vec![ProfileDef::generic(), album, setlist, repertoire, teaching]
}

pub fn builtin_profile(id: &str) -> Option<ProfileDef> {
    builtin_profiles().into_iter().find(|p| p.source_template.as_deref() == Some(id))
}

/// A field key is a short lowercase word: it is a name in a file, never something that is run.
fn valid_key(k: &str) -> bool {
    let mut chars = k.chars();
    matches!(chars.next(), Some('a'..='z')) && k.len() <= 64 && chars.all(|c| matches!(c, 'a'..='z' | '0'..='9' | '_'))
}

fn valid_date(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return false;
    }
    let digits = |r: std::ops::Range<usize>| -> Option<u32> { if b[r.clone()].iter().all(u8::is_ascii_digit) { s[r].parse().ok() } else { None } };
    let (Some(y), Some(m), Some(d)) = (digits(0..4), digits(5..7), digits(8..10)) else { return false };
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let days = match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => return false,
    };
    y >= 1 && (1..=days).contains(&d)
}

/// `m:ss` or `h:mm:ss` in milliseconds. Nothing negative, nothing past 100 hours.
pub fn parse_duration(s: &str) -> Result<u64, ProfileError> {
    let parts: Vec<&str> = s.split(':').collect();
    let digits = |p: &str, exact2: bool| -> Result<u64, ProfileError> {
        if p.is_empty() || p.len() > 6 || !p.bytes().all(|c| c.is_ascii_digit()) || (exact2 && p.len() != 2) {
            return bad(format!("durata non valida: {s:?}"));
        }
        Ok(p.parse().unwrap_or(0))
    };
    let seconds = match parts.as_slice() {
        [m, sec] => {
            let (m, sec) = (digits(m, false)?, digits(sec, true)?);
            if sec >= 60 {
                return bad(format!("durata non valida: {s:?}"));
            }
            m * 60 + sec
        }
        [h, m, sec] => {
            let (h, m, sec) = (digits(h, false)?, digits(m, true)?, digits(sec, true)?);
            if m >= 60 || sec >= 60 {
                return bad(format!("durata non valida: {s:?}"));
            }
            h * 3600 + m * 60 + sec
        }
        _ => return bad(format!("durata non valida: {s:?}")),
    };
    let ms = seconds * 1000;
    if ms > MAX_DURATION_MS {
        return bad("durata troppo lunga");
    }
    Ok(ms)
}

pub fn validate_value(def: &FieldDef, v: &FieldValue) -> Result<(), ProfileError> {
    match (&def.kind, v) {
        (FieldKind::Text, FieldValue::Text(t)) => {
            if t.chars().count() > MAX_TEXT || t.chars().any(char::is_control) {
                return bad("testo troppo lungo o con a capo");
            }
            Ok(())
        }
        (FieldKind::Multiline, FieldValue::Text(t)) => {
            if t.len() > MAX_MULTILINE {
                return bad("testo troppo lungo");
            }
            Ok(())
        }
        (FieldKind::Number, FieldValue::Number(n)) if n.is_finite() => Ok(()),
        (FieldKind::Number, FieldValue::Number(_)) => bad("il numero non è finito"),
        (FieldKind::Boolean, FieldValue::Bool(_)) => Ok(()),
        (FieldKind::Date, FieldValue::Date(d)) if valid_date(d) => Ok(()),
        (FieldKind::Date, FieldValue::Date(d)) => bad(format!("data non valida: {d:?}")),
        (FieldKind::Duration, FieldValue::DurationMs(ms)) if *ms <= MAX_DURATION_MS => Ok(()),
        (FieldKind::Duration, FieldValue::DurationMs(_)) => bad("durata troppo lunga"),
        (FieldKind::Choice(choices), FieldValue::Choice(c)) => if choices.contains(c) { Ok(()) } else { Err(ProfileError::NotInChoices) },
        _ => Err(ProfileError::WrongKind),
    }
}

/// A profile that can be used: unique plain keys, defaults that fit, summaries and sorting that name real fields.
pub fn validate_profile(p: &ProfileDef) -> Result<(), ProfileError> {
    if p.name.is_empty() || p.name.chars().count() > 256 || p.fields.len() > MAX_FIELDS || p.summaries.len() > MAX_FIELDS || p.default_sort.len() > MAX_FIELDS {
        return bad("profilo vuoto o troppo grande");
    }
    let mut keys = HashSet::new();
    for f in &p.fields {
        if !valid_key(&f.key) {
            return bad(format!("chiave di campo non valida: {:?}", f.key));
        }
        if !keys.insert(f.key.as_str()) {
            return bad(format!("campo ripetuto: {}", f.key));
        }
        if f.label.chars().count() > 256 {
            return bad("etichetta troppo lunga");
        }
        if let FieldKind::Choice(choices) = &f.kind {
            let unique: HashSet<_> = choices.iter().collect();
            if choices.is_empty() || choices.len() > MAX_CHOICES || unique.len() != choices.len() || choices.iter().any(|c| c.is_empty() || c.chars().count() > MAX_TEXT) {
                return bad(format!("scelte non valide per {}", f.key));
            }
        }
        if let Some(d) = &f.default {
            validate_value(f, d).map_err(|e| ProfileError::Invalid(format!("valore predefinito di {}: {e}", f.key)))?;
        }
    }
    let kind_of = |key: &str| p.fields.iter().find(|f| f.key == key).map(|f| &f.kind);
    for s in &p.summaries {
        let ok = match &s.kind {
            SummaryKind::Count => true,
            SummaryKind::SumNumber(k) => matches!(kind_of(k), Some(FieldKind::Number)),
            SummaryKind::TotalDuration(k) => matches!(kind_of(k), Some(FieldKind::Duration)),
        };
        if !ok {
            return bad(format!("riepilogo non valido: {}", s.label));
        }
    }
    let known = |k: &str| k == "title" || k == "order" || kind_of(k).is_some();
    if let Some(g) = &p.default_group_by {
        if kind_of(g).is_none() {
            return bad(format!("raggruppamento su un campo che non esiste: {g}"));
        }
    }
    if let Some(bad_key) = p.default_sort.iter().find(|k| !known(k)) {
        return bad(format!("ordinamento su un campo che non esiste: {bad_key}"));
    }
    Ok(())
}

pub fn parse_profile(bytes: &[u8]) -> Result<ProfileDef, ProfileError> {
    if bytes.len() > MAX_PROFILE_BYTES {
        return Err(ProfileError::TooLarge);
    }
    let p: ProfileDef = serde_json::from_slice(bytes).map_err(|e| ProfileError::Invalid(e.to_string()))?;
    validate_profile(&p)?;
    Ok(p)
}

pub fn to_profile(p: &ProfileDef) -> Result<Vec<u8>, ProfileError> {
    validate_profile(p)?;
    serde_json::to_vec_pretty(p).map_err(|e| ProfileError::Invalid(e.to_string()))
}

/// Where a value sits in a project.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Target {
    Project,
    Group(GroupId),
    Occurrence(OccurrenceId),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Problem {
    /// A required field with no value and no default.
    Missing,
    /// A value for a key the profile does not define at that scope. Kept, never dropped.
    Unknown,
    Invalid(ProfileError),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ValueProblem {
    pub target: Target,
    pub key: String,
    pub problem: Problem,
}

/// Everything in a project that does not fit its profile. Reports only: it never edits a value.
pub fn check_project(p: &Project) -> Vec<ValueProblem> {
    let mut out = Vec::new();
    let mut check = |scope: Scope, target: Target, values: &std::collections::BTreeMap<String, FieldValue>| {
        for def in p.profile.fields.iter().filter(|d| d.scope == scope) {
            if def.required && def.default.is_none() && !values.contains_key(&def.key) {
                out.push(ValueProblem { target: target.clone(), key: def.key.clone(), problem: Problem::Missing });
            }
        }
        for (key, value) in values {
            let problem = match p.profile.fields.iter().find(|d| d.scope == scope && &d.key == key) {
                None => Some(Problem::Unknown),
                Some(def) => validate_value(def, value).err().map(Problem::Invalid),
            };
            if let Some(problem) = problem {
                out.push(ValueProblem { target: target.clone(), key: key.clone(), problem });
            }
        }
    };
    check(Scope::Project, Target::Project, &p.fields);
    for g in &p.groups {
        check(Scope::Group, Target::Group(g.id.clone()), &g.fields);
    }
    for o in &p.occurrences {
        check(Scope::Occurrence, Target::Occurrence(o.id.clone()), &o.fields);
    }
    out
}

/// Cuts the project loose from the template its profile started from. The definition stays and from now on is the project's own;
/// the template and every other project are untouched.
pub fn detach(p: &mut Project) {
    p.profile.source_template = None;
}
