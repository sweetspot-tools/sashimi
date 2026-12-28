//! What a project profile is made of. A profile is data: named fields with a kind and a scope, defaults, and a few fixed summaries.
//! There is no script, no formula, no validation code and no network behind any of it. Task 10 adds the built-in profiles and the
//! validation of values; the types live here so a project can carry its profile.

use serde::{Deserialize, Serialize};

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
