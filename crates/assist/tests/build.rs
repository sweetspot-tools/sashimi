use sashimi_assist::{ConnectorConfig, ConnectorError, MemorySecrets, ProviderRequest, SecretStore, build, send_with};

fn cfg(kind: &str, base: Option<&str>) -> ConnectorConfig {
    ConnectorConfig { id: "main".into(), kind: kind.into(), base_url: base.map(str::to_owned), model: "m".into() }
}
fn request() -> ProviderRequest {
    ProviderRequest { contract: "c".into(), mode: "arrange".into(), preset: None, instruction: "i".into(), context: serde_json::json!({}), notes: vec![], profile: None }
}

#[test]
fn local_connector_needs_no_key_and_names_its_host() {
    let c = build(&cfg("local", Some("http://127.0.0.1:11434")), &MemorySecrets::default()).unwrap();
    assert_eq!(c.destination(), "127.0.0.1:11434");
}

#[test]
fn local_connector_without_address_is_refused() {
    assert!(matches!(build(&cfg("local", None), &MemorySecrets::default()), Err(ConnectorError::Config(_))));
}

#[test]
fn anthropic_without_a_stored_key_is_refused_before_any_request() {
    let r = build(&cfg("anthropic", None), &MemorySecrets::default());
    assert!(matches!(r, Err(ConnectorError::Config(m)) if m.contains("chiave")));
}

#[test]
fn anthropic_uses_the_stored_key_and_its_own_host() {
    let s = MemorySecrets::default();
    s.set("main", "sk-ant-secret-123456").unwrap();
    let c = build(&cfg("anthropic", None), &s).unwrap();
    assert_eq!(c.destination(), "api.anthropic.com");
    assert_eq!(c.id(), "anthropic");
}

#[test]
fn account_names_are_restricted() {
    for bad in ["", "a b", "../x", "x\n", &"a".repeat(65)] {
        let mut c = cfg("local", Some("http://127.0.0.1:1"));
        c.id = bad.to_string();
        assert!(matches!(build(&c, &MemorySecrets::default()), Err(ConnectorError::Config(_))), "{bad:?}");
    }
}

#[test]
fn unknown_kind_is_refused() {
    assert!(matches!(build(&cfg("gopher", Some("http://127.0.0.1:1")), &MemorySecrets::default()), Err(ConnectorError::Config(_))));
}

#[test]
fn a_failing_provider_returns_a_message_that_has_no_key() {
    let s = MemorySecrets::default();
    s.set("main", "sk-secret-123456").unwrap();
    let e = send_with(&cfg("local", Some("http://127.0.0.1:9")), &s, &request()).unwrap_err();
    assert!(!e.contains("sk-secret-123456"));
    assert!(!e.is_empty());
}
