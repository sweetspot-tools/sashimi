use sashimi_library::manifest::{ManifestError, parse_manifest, to_manifest};
use sashimi_library::identity::{CompositionId, RevisionId};
use sashimi_library::profile::{FieldDef, FieldKind, FieldValue, ProfileDef, ProfileError, Problem, Scope, SummaryDef, SummaryKind, Target, builtin_profile, builtin_profiles, check_project, detach, parse_duration, parse_profile, to_profile, validate_profile, validate_value};
use sashimi_library::project::{Occurrence, Pin, Project};

fn field(key: &str, kind: FieldKind, scope: Scope) -> FieldDef {
    FieldDef { key: key.into(), label: key.into(), kind, scope, default: None, required: false, order: 0, visible: true }
}
fn profile(fields: Vec<FieldDef>) -> ProfileDef {
    ProfileDef { name: "Custom".into(), source_template: None, fields, default_group_by: None, default_sort: vec![], summaries: vec![] }
}
fn occ() -> Occurrence {
    Occurrence::new(CompositionId("s".into()), Pin::Revision(RevisionId("r".into())))
}

#[test]
fn builtin_profiles_are_exactly_the_five_curated() {
    let all = builtin_profiles();
    let ids: Vec<_> = all.iter().map(|p| p.source_template.clone().unwrap()).collect();
    assert_eq!(ids, ["generic", "album", "setlist", "repertoire", "teaching"]);
    let mut names: Vec<_> = all.iter().map(|p| p.name.clone()).collect();
    names.sort();
    names.dedup();
    assert_eq!(names.len(), 5);
    for p in &all {
        validate_profile(p).unwrap_or_else(|e| panic!("{}: {e:?}", p.name));
        assert_eq!(&builtin_profile(p.source_template.as_deref().unwrap()).unwrap(), p);
    }
    assert_eq!(all[0], ProfileDef::generic());
    assert!(all[0].fields.is_empty(), "a generic collection imposes nothing");
    assert!(builtin_profile("nope").is_none());
    // a built-in survives its own serialization
    for p in &all {
        assert_eq!(&parse_profile(&to_profile(p).unwrap()).unwrap(), p);
    }
}

#[test]
fn custom_profile_supports_all_seven_kinds() {
    let kinds = vec![
        field("title_note", FieldKind::Text, Scope::Occurrence),
        field("story", FieldKind::Multiline, Scope::Occurrence),
        field("bpm", FieldKind::Number, Scope::Occurrence),
        field("ready", FieldKind::Boolean, Scope::Group),
        field("date", FieldKind::Date, Scope::Project),
        field("length", FieldKind::Duration, Scope::Occurrence),
        field("level", FieldKind::Choice(vec!["easy".into(), "hard".into()]), Scope::Project),
    ];
    let p = profile(kinds.clone());
    validate_profile(&p).unwrap();
    assert_eq!(parse_profile(&to_profile(&p).unwrap()).unwrap(), p);
    let samples = [
        FieldValue::Text("one line".into()),
        FieldValue::Text("two\nlines".into()),
        FieldValue::Number(92.5),
        FieldValue::Bool(true),
        FieldValue::Date("2026-12-31".into()),
        FieldValue::DurationMs(215_000),
        FieldValue::Choice("hard".into()),
    ];
    for (f, v) in kinds.iter().zip(samples) {
        validate_value(f, &v).unwrap_or_else(|e| panic!("{}: {e:?}", f.key));
    }
}

#[test]
fn profile_with_formula_or_script_key_is_rejected() {
    let base = serde_json::to_value(profile(vec![field("a", FieldKind::Text, Scope::Project)])).unwrap();
    assert!(parse_profile(&serde_json::to_vec(&base).unwrap()).is_ok());
    for bad in ["formula", "script", "url", "component", "validate", "on_change"] {
        let mut top = base.clone();
        top[bad] = serde_json::json!("1 + 1");
        assert!(matches!(parse_profile(&serde_json::to_vec(&top).unwrap()), Err(ProfileError::Invalid(_))), "top-level {bad}");
        let mut inner = base.clone();
        inner["fields"][0][bad] = serde_json::json!("x");
        assert!(matches!(parse_profile(&serde_json::to_vec(&inner).unwrap()), Err(ProfileError::Invalid(_))), "in a field: {bad}");
        let mut summary = base.clone();
        summary["summaries"] = serde_json::json!([{"label": "x", "kind": "count", bad: "y"}]);
        assert!(parse_profile(&serde_json::to_vec(&summary).unwrap()).is_err(), "in a summary: {bad}");
    }
    // a kind or summary that is not on the fixed list is not interpreted
    let mut kind = base.clone();
    kind["fields"][0]["kind"] = serde_json::json!("formula");
    assert!(parse_profile(&serde_json::to_vec(&kind).unwrap()).is_err());
    let mut sum = base.clone();
    sum["summaries"] = serde_json::json!([{"label": "x", "kind": {"expression": "a+b"}}]);
    assert!(parse_profile(&serde_json::to_vec(&sum).unwrap()).is_err());
    // the same refusal applies to the profile inside a project manifest
    let mut project: serde_json::Value = serde_json::to_value(Project::new("p")).unwrap();
    project["profile"]["script"] = serde_json::json!("x");
    assert!(matches!(parse_manifest(&serde_json::to_vec(&project).unwrap()), Err(ManifestError::Invalid(_))));
}

#[test]
fn choice_field_rejects_value_outside_choices() {
    let f = field("level", FieldKind::Choice(vec!["easy".into(), "hard".into()]), Scope::Project);
    assert!(validate_value(&f, &FieldValue::Choice("easy".into())).is_ok());
    assert_eq!(validate_value(&f, &FieldValue::Choice("medium".into())).unwrap_err(), ProfileError::NotInChoices);
    assert_eq!(validate_value(&f, &FieldValue::Text("easy".into())).unwrap_err(), ProfileError::WrongKind);
    let no_choices = profile(vec![field("c", FieldKind::Choice(vec![]), Scope::Project)]);
    assert!(validate_profile(&no_choices).is_err(), "a choice with nothing to choose is not a field");
    let twice = profile(vec![field("c", FieldKind::Choice(vec!["a".into(), "a".into()]), Scope::Project)]);
    assert!(validate_profile(&twice).is_err());
}

#[test]
fn required_field_missing_is_reported() {
    let req = |key: &str, kind: FieldKind, scope: Scope| {
        let mut f = field(key, kind, scope);
        f.required = true;
        f
    };
    let mut p = Project::new("Needs");
    p.profile = profile(vec![req("venue", FieldKind::Text, Scope::Project), req("mood", FieldKind::Text, Scope::Group), req("cue", FieldKind::Text, Scope::Occurrence)]);
    let g = p.add_group("Set");
    let o = p.add_occurrence(occ());
    let missing: Vec<_> = check_project(&p).into_iter().map(|v| (v.target, v.key, v.problem)).collect();
    assert_eq!(missing, vec![
        (Target::Project, "venue".to_string(), Problem::Missing),
        (Target::Group(g.clone()), "mood".to_string(), Problem::Missing),
        (Target::Occurrence(o.clone()), "cue".to_string(), Problem::Missing),
    ]);
    p.fields.insert("venue".into(), FieldValue::Text("Hall".into()));
    p.set_group_field(&g, "mood", FieldValue::Text("calm".into())).unwrap();
    p.set_field(&o, "cue", FieldValue::Text("go".into())).unwrap();
    assert!(check_project(&p).is_empty());
    // a default satisfies a required field
    let mut with_default = req("cue", FieldKind::Text, Scope::Occurrence);
    with_default.default = Some(FieldValue::Text("none".into()));
    p.profile = profile(vec![with_default]);
    p.occurrences[0].fields.clear();
    p.fields.clear();
    p.groups[0].fields.clear();
    assert!(check_project(&p).is_empty());
    // a value that does not fit its field, and a value for a field the profile does not have, are reported, never dropped
    p.profile = profile(vec![field("bpm", FieldKind::Number, Scope::Occurrence)]);
    p.set_field(&o, "bpm", FieldValue::Text("fast".into())).unwrap();
    p.set_field(&o, "ghost", FieldValue::Bool(true)).unwrap();
    p.fields.insert("bpm".into(), FieldValue::Number(1.0));
    let got: Vec<_> = check_project(&p).into_iter().map(|v| (v.target, v.key, v.problem)).collect();
    assert!(got.contains(&(Target::Occurrence(o.clone()), "bpm".into(), Problem::Invalid(ProfileError::WrongKind))));
    assert!(got.contains(&(Target::Occurrence(o.clone()), "ghost".into(), Problem::Unknown)));
    assert!(got.contains(&(Target::Project, "bpm".into(), Problem::Unknown)), "a field set at the wrong scope is unknown there");
    assert_eq!(p.occurrence(&o).unwrap().fields.len(), 2, "checking never edits");
}

#[test]
fn duration_value_accepts_mm_ss_and_rejects_negative() {
    assert_eq!(parse_duration("3:45").unwrap(), 225_000);
    assert_eq!(parse_duration("0:05").unwrap(), 5_000);
    assert_eq!(parse_duration("1:02:03").unwrap(), 3_723_000);
    assert_eq!(parse_duration("12:00").unwrap(), 720_000);
    for bad in ["-1:00", "-0:30", "3:60", "1:60:00", "abc", "", ":", "1:2:3:4", "3:", ":30", "3:4.5", " 3:45", "3:45 ", "+3:45", "1:00:00:00"] {
        assert!(parse_duration(bad).is_err(), "{bad:?}");
    }
    assert!(parse_duration("999:00:00").is_err(), "an absurd length is not a duration");
    let f = field("length", FieldKind::Duration, Scope::Occurrence);
    assert!(validate_value(&f, &FieldValue::DurationMs(0)).is_ok());
    assert!(validate_value(&f, &FieldValue::DurationMs(u64::MAX)).is_err());
    // a negative number in a manifest is not a duration either
    let mut p = Project::new("p");
    let id = p.add_occurrence(occ());
    p.set_field(&id, "length", FieldValue::DurationMs(1)).unwrap();
    let text = String::from_utf8(to_manifest(&p).unwrap()).unwrap().replace("\"duration_ms\": 1", "\"duration_ms\": -1");
    assert!(matches!(parse_manifest(text.as_bytes()), Err(ManifestError::Invalid(_))));
}

#[test]
fn detach_keeps_definition_and_leaves_template_and_other_projects_unchanged() {
    let template = builtin_profile("setlist").unwrap();
    let mut mine = Project::from_template("Mine", "setlist").unwrap();
    let other = Project::from_template("Other", "setlist").unwrap();
    assert_eq!(mine.profile, template);
    assert_eq!(mine.profile.source_template.as_deref(), Some("setlist"));
    mine.profile.fields.push(field("extra", FieldKind::Text, Scope::Occurrence));
    let before = mine.profile.clone();
    detach(&mut mine);
    assert_eq!(mine.profile.source_template, None);
    assert_eq!(mine.profile.fields, before.fields, "the definition stays and goes on being the project's own");
    assert_eq!((&mine.profile.name, &mine.profile.summaries, &mine.profile.default_sort), (&before.name, &before.summaries, &before.default_sort));
    assert_eq!(other.profile, template, "another project on the template is untouched");
    assert_eq!(builtin_profile("setlist").unwrap(), template, "so is the template");
    detach(&mut mine);
    assert_eq!(mine.profile.source_template, None, "detaching twice changes nothing more");
    assert!(Project::from_template("x", "nope").is_none());
    // and the detached definition travels with the project
    assert_eq!(parse_manifest(&to_manifest(&mine).unwrap()).unwrap().profile, mine.profile);
}

#[test]
fn personal_view_state_is_not_in_profile() {
    for p in builtin_profiles() {
        let text = String::from_utf8(to_profile(&p).unwrap()).unwrap();
        for word in ["column_width", "filter", "collapsed", "layout", "scroll"] {
            assert!(!text.contains(word), "{word} in {}", p.name);
        }
    }
    let mut v = serde_json::to_value(ProfileDef::generic()).unwrap();
    v["column_width"] = serde_json::json!(120);
    assert!(parse_profile(&serde_json::to_vec(&v).unwrap()).is_err(), "a profile does not accept someone's personal layout");
}

#[test]
fn a_profile_that_contradicts_itself_is_refused() {
    let mut dup = profile(vec![field("a", FieldKind::Text, Scope::Project), field("a", FieldKind::Number, Scope::Group)]);
    assert!(validate_profile(&dup).is_err(), "one key, one field");
    dup.fields.pop();
    assert!(validate_profile(&dup).is_ok());
    for bad in ["", "Has Space", "UPPER", "a-b", "../x", "1st", &"a".repeat(65)] {
        assert!(validate_profile(&profile(vec![field(bad, FieldKind::Text, Scope::Project)])).is_err(), "{bad:?}");
    }
    let mut wrong_default = field("n", FieldKind::Number, Scope::Project);
    wrong_default.default = Some(FieldValue::Text("x".into()));
    assert!(validate_profile(&profile(vec![wrong_default])).is_err());
    let many: Vec<_> = (0..101).map(|i| field(&format!("f{i}"), FieldKind::Text, Scope::Project)).collect();
    assert!(validate_profile(&profile(many)).is_err());
    let mut p = profile(vec![field("n", FieldKind::Number, Scope::Occurrence), field("t", FieldKind::Text, Scope::Occurrence)]);
    p.summaries = vec![SummaryDef { label: "sum".into(), kind: SummaryKind::SumNumber("t".into()) }];
    assert!(validate_profile(&p).is_err(), "a sum of a text field");
    p.summaries = vec![SummaryDef { label: "sum".into(), kind: SummaryKind::SumNumber("nope".into()) }];
    assert!(validate_profile(&p).is_err());
    p.summaries = vec![SummaryDef { label: "sum".into(), kind: SummaryKind::SumNumber("n".into()) }, SummaryDef { label: "n".into(), kind: SummaryKind::Count }];
    assert!(validate_profile(&p).is_ok());
    p.default_group_by = Some("ghost".into());
    assert!(validate_profile(&p).is_err());
    p.default_group_by = Some("t".into());
    p.default_sort = vec!["title".into(), "n".into()];
    assert!(validate_profile(&p).is_ok());
    p.default_sort = vec!["ghost".into()];
    assert!(validate_profile(&p).is_err());
    // the profile inside a manifest gets the same scrutiny
    let mut project = Project::new("p");
    project.profile = profile(vec![field("a", FieldKind::Text, Scope::Project), field("a", FieldKind::Text, Scope::Project)]);
    assert!(parse_manifest(&serde_json::to_vec(&project).unwrap()).is_err());
    assert!(to_manifest(&project).is_err());
}

#[test]
fn values_are_checked_against_their_kind() {
    let num = field("n", FieldKind::Number, Scope::Project);
    assert!(validate_value(&num, &FieldValue::Number(f64::NAN)).is_err());
    assert!(validate_value(&num, &FieldValue::Number(f64::INFINITY)).is_err());
    assert!(validate_value(&num, &FieldValue::Number(-3.5)).is_ok());
    assert_eq!(validate_value(&num, &FieldValue::Bool(true)).unwrap_err(), ProfileError::WrongKind);
    let text = field("t", FieldKind::Text, Scope::Project);
    assert!(validate_value(&text, &FieldValue::Text("a\nb".into())).is_err(), "a one-line field takes one line");
    assert!(validate_value(&text, &FieldValue::Text("x".repeat(100_000))).is_err());
    let multi = field("m", FieldKind::Multiline, Scope::Project);
    assert!(validate_value(&multi, &FieldValue::Text("a\nb".into())).is_ok());
    assert!(validate_value(&multi, &FieldValue::Text("x".repeat(100_000))).is_err());
    let date = field("d", FieldKind::Date, Scope::Project);
    for ok in ["2026-12-31", "2024-02-29", "0001-01-01"] {
        assert!(validate_value(&date, &FieldValue::Date(ok.into())).is_ok(), "{ok}");
    }
    for bad in ["2026-02-30", "2025-02-29", "2026-13-01", "2026-00-10", "2026-12-32", "26-12-31", "2026/12/31", "2026-1-1", "", "tomorrow", "2026-12-31T10:00"] {
        assert!(validate_value(&date, &FieldValue::Date(bad.into())).is_err(), "{bad:?}");
    }
    let b = field("b", FieldKind::Boolean, Scope::Project);
    assert!(validate_value(&b, &FieldValue::Bool(false)).is_ok());
    assert!(validate_value(&b, &FieldValue::Number(1.0)).is_err());
}

#[test]
fn calendar_and_duration_edges() {
    let date = field("d", FieldKind::Date, Scope::Project);
    let v = |s: &str| validate_value(&date, &FieldValue::Date(s.into())).is_ok();
    assert!(!v("0000-01-01"));
    assert!(!v("1900-02-29") && v("2000-02-29") && v("2024-02-29") && !v("2023-02-29"));
    assert!(v("2026-04-30") && !v("2026-04-31") && v("2026-12-31") && v("2026-01-31"));
    assert!(parse_duration("3:4").is_err() && parse_duration("1:5:30").is_err() && parse_duration("1:30:5").is_err());
    assert!(parse_duration("99999999999999999999:00").is_err(), "a number too big to read is not zero");
    assert!(parse_duration("1234567:00").is_err());
    assert_eq!(parse_duration("100:00:00").unwrap(), 360_000_000);
    assert!(parse_duration("100:00:01").is_err());
    assert_eq!(parse_duration("0:00").unwrap(), 0);
}

#[test]
fn only_required_fields_can_be_missing_and_limits_hold() {
    let mut p = Project::new("p");
    p.profile = profile(vec![field("optional", FieldKind::Text, Scope::Project)]);
    assert!(check_project(&p).is_empty());
    assert!(validate_profile(&profile(vec![])).is_ok());
    let mut nameless = profile(vec![]);
    nameless.name.clear();
    assert!(validate_profile(&nameless).is_err());
    let mut many = profile(vec![]);
    many.summaries = (0..101).map(|i| SummaryDef { label: format!("s{i}"), kind: SummaryKind::Count }).collect();
    assert!(validate_profile(&many).is_err());
    let mut sorts = profile(vec![]);
    sorts.default_sort = (0..101).map(|_| "title".to_string()).collect();
    assert!(validate_profile(&sorts).is_err());
    let mut durations = profile(vec![field("t", FieldKind::Text, Scope::Occurrence)]);
    durations.summaries = vec![SummaryDef { label: "total".into(), kind: SummaryKind::TotalDuration("t".into()) }];
    assert!(validate_profile(&durations).is_err(), "a total of something that is not a duration");
    assert_eq!(parse_profile(&vec![b' '; sashimi_library::profile::MAX_PROFILE_BYTES + 1]).unwrap_err(), ProfileError::TooLarge);
}
