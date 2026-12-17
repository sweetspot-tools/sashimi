//! The wire shape between the TypeScript side and this crate. The fixtures are written by `app/src/history/wire.test.ts` from what
//! `buildPackage` and `buildReply` produce, which is what the Tauri command `write_package` receives. They must deserialize into
//! `Package`, survive a write and a read unchanged, and read back as the same JSON, so nothing is dropped or renamed in between.
use sashimi_changes::package::{Limits, Package, read_package, write_package};
use serde_json::Value;

fn fixture(name: &str) -> String {
    std::fs::read_to_string(format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap_or_else(|e| panic!("{name}: {e}"))
}

fn round_trip(name: &str) {
    let text = fixture(name);
    let sent: Value = serde_json::from_str(&text).unwrap();
    // what TypeScript sends to `write_package` must be a `Package`
    let package: Package = serde_json::from_str(&text).unwrap_or_else(|e| panic!("{name} is not a Package: {e}"));
    let bytes = write_package(&package);
    // and what `read_package` hands back, serialized for the page, must be what was sent
    let back = read_package(&bytes, &Limits::default()).unwrap_or_else(|e| panic!("{name} is not accepted: {e}"));
    assert_eq!(back, package);
    assert_eq!(serde_json::to_value(&back).unwrap(), sent, "{name} changed on the way through the file");
}

#[test]
fn the_package_typescript_builds_is_read_and_written_unchanged() {
    round_trip("ts-package.json");
}

#[test]
fn the_reply_typescript_builds_is_read_and_written_unchanged() {
    round_trip("ts-reply.json");
    let reply = serde_json::from_str::<Package>(&fixture("ts-reply.json")).unwrap();
    assert!(reply.reply.is_some() && reply.changes.is_empty());
}

#[test]
fn a_field_unknown_to_the_manifest_is_refused_not_dropped() {
    let mut v: Value = serde_json::from_str(&fixture("ts-package.json")).unwrap();
    v["author"]["token"] = Value::String("x".into());
    assert!(serde_json::from_value::<Package>(v).is_err());
}
