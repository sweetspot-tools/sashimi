//! Out-of-process execution of an adapter: stdin and stdout only, an empty environment, no network, bounded time and output.

use sashimi_formats::host::{Trust, run_isolated};
use sashimi_formats::limits::Limits;
use std::path::Path;
use std::time::{Duration, Instant};

fn lim(deadline_ms: u64, max_bytes: u64) -> Limits {
    Limits { deadline: Duration::from_millis(deadline_ms), max_bytes, ..Limits::default() }
}

/// Whether a process whose command line has `marker` is still running. A killed process may take a moment to disappear, so it is asked for up to a second.
fn alive(marker: &str) -> bool {
    for _ in 0..50 {
        if !std::process::Command::new("pgrep").args(["-f", marker]).output().map(|o| o.status.success()).unwrap_or(false) {
            return false;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    true
}

fn script(dir: &Path, name: &str, body: &str) -> std::path::PathBuf {
    use std::os::unix::fs::PermissionsExt;
    let p = dir.join(name);
    std::fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
    std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
    p
}

fn tmp(tag: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-host-{tag}-{}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    d
}

#[test]
fn echoes_input_through_pipes() {
    let d = tmp("echo");
    let c = script(&d, "cat.sh", "cat");
    assert_eq!(run_isolated(&c, b"hello", &lim(5000, 1 << 20), Trust::Official).unwrap(), b"hello");
    assert_eq!(run_isolated(&c, b"", &lim(5000, 1 << 20), Trust::Official).unwrap(), b"");
}

#[test]
fn timeout_kills_child() {
    let d = tmp("timeout");
    let c = script(&d, "slow-timeout-marker-4721.sh", "sleep 5; true");
    let t = Instant::now();
    let r = run_isolated(&c, b"", &lim(200, 1 << 20), Trust::Official);
    assert!(r.is_err(), "{r:?}");
    assert!(t.elapsed() < Duration::from_secs(1), "{:?}", t.elapsed());
    assert!(r.unwrap_err().contains("tempo"));
    assert!(!alive("slow-timeout-marker-4721"));
}

#[test]
fn output_cap() {
    let d = tmp("cap");
    let c = script(&d, "big.sh", "head -c 10485760 /dev/zero");
    let r = run_isolated(&c, b"", &lim(10_000, 1 << 20), Trust::Official);
    assert!(r.unwrap_err().contains("troppo grande"));
    // exactly at the cap is fine
    let ok = script(&d, "ok.sh", "head -c 1048576 /dev/zero");
    assert_eq!(run_isolated(&ok, b"", &lim(10_000, 1 << 20), Trust::Official).unwrap().len(), 1 << 20);
    let over = script(&d, "over.sh", "head -c 1048577 /dev/zero");
    assert!(run_isolated(&over, b"", &lim(10_000, 1 << 20), Trust::Official).is_err());
}

#[test]
fn crash_does_not_panic_parent() {
    let d = tmp("crash");
    let c = script(&d, "crash.sh", "exit 139");
    let e = run_isolated(&c, b"x", &lim(5000, 1 << 20), Trust::Official).unwrap_err();
    assert!(e.contains("139"), "{e}");
    let sig = script(&d, "sig.sh", "kill -SEGV $$");
    assert!(run_isolated(&sig, b"x", &lim(5000, 1 << 20), Trust::Official).is_err());
}

#[test]
fn a_missing_program_is_an_error() {
    assert!(run_isolated(Path::new("/nonexistent/adapter"), b"", &lim(1000, 1 << 20), Trust::Official).is_err());
}

#[test]
fn child_has_empty_environment_and_no_network() {
    let d = tmp("env");
    unsafe { std::env::set_var("SASHIMI_TEST_TOKEN", "secret"); }
    let c = script(&d, "env.sh", "env; echo ---; cat /proc/net/dev | tail -n +3");
    let out = String::from_utf8(run_isolated(&c, b"", &lim(5000, 1 << 20), Trust::Unsigned).unwrap()).unwrap();
    let (env, net) = out.split_once("---").unwrap();
    for bad in ["HOME", "_TOKEN", "secret", "PATH=/usr", "USER", "SSH_"] {
        assert!(!env.contains(bad), "{bad} leaked: {env}");
    }
    let ifaces: Vec<&str> = net.lines().map(|l| l.trim().split(':').next().unwrap()).filter(|n| !n.is_empty()).collect();
    assert!(ifaces.iter().all(|n| *n == "lo"), "network interfaces visible: {ifaces:?}");
}

#[test]
fn the_child_cannot_reach_the_parents_files_by_relative_path() {
    let d = tmp("cwd");
    let c = script(&d, "pwd.sh", "pwd");
    let out = String::from_utf8(run_isolated(&c, b"", &lim(5000, 1 << 20), Trust::Official).unwrap()).unwrap();
    assert_eq!(out.trim(), "/");
}

#[test]
fn memory_ceiling_stops_a_runaway_child() {
    let d = tmp("mem");
    // a shell that asks for far more memory than the ceiling allows
    let c = script(&d, "mem.sh", "x=$(head -c 2000000000 /dev/zero | tr '\\0' a); echo ${#x}");
    let r = run_isolated(&c, b"", &lim(10_000, 1 << 20), Trust::Official);
    assert!(r.is_err(), "{r:?}");
}

#[test]
fn a_child_that_ignores_input_does_not_block_the_parent() {
    let d = tmp("deaf");
    let c = script(&d, "deaf.sh", "echo done");
    let big = vec![7u8; 8 << 20];
    assert_eq!(run_isolated(&c, &big, &lim(5000, 1 << 20), Trust::Official).unwrap(), b"done\n");
}

#[test]
fn untrusted_without_isolation_is_refused_not_run_bare() {
    // a program that would prove it ran by creating a file
    let d = tmp("bare");
    let flag = d.join("ran");
    let c = script(&d, "flag.sh", &format!("touch {}", flag.display()));
    if sashimi_formats::host::isolation_available() {
        run_isolated(&c, b"", &lim(5000, 1 << 20), Trust::Unsigned).unwrap();
    } else {
        assert!(run_isolated(&c, b"", &lim(5000, 1 << 20), Trust::Unsigned).is_err());
        assert!(!flag.exists());
    }
}

#[test]
fn the_memory_and_cpu_ceilings_are_set_on_the_child() {
    let d = tmp("ulimit");
    let c = script(&d, "ul.sh", "echo $(ulimit -v) $(ulimit -t)");
    let out = String::from_utf8(run_isolated(&c, b"", &lim(7000, 1 << 20), Trust::Official).unwrap()).unwrap();
    assert_eq!(out.trim(), format!("{} 9", sashimi_formats::host::MEMORY_KB), "memory in KiB, cpu seconds = deadline + 2");
}

#[test]
fn a_timeout_kills_what_the_child_started_too() {
    let d = tmp("group");
    script(&d, "grandchild-marker-9931.sh", "sleep 5; true");
    let c = script(&d, "parent.sh", &format!("{}/grandchild-marker-9931.sh & wait", d.display()));
    assert!(run_isolated(&c, b"", &lim(300, 1 << 20), Trust::Official).is_err());
    assert!(!alive("grandchild-marker-9931"), "a grandchild outlived the timeout");
}

#[test]
fn a_child_that_exits_normally_leaves_nothing_behind_either() {
    let d = tmp("leftover");
    script(&d, "leftover-marker-5527.sh", "sleep 5; true");
    let c = script(&d, "parent.sh", &format!("{}/leftover-marker-5527.sh & echo ok", d.display()));
    assert_eq!(run_isolated(&c, b"", &lim(5000, 1 << 20), Trust::Official).unwrap(), b"ok\n");
    assert!(!alive("leftover-marker-5527"));
}

#[test]
fn without_a_namespace_only_official_programs_run() {
    use sashimi_formats::host::run_with;
    let d = tmp("nons");
    let flag = d.join("ran");
    let c = script(&d, "flag.sh", &format!("touch {}", flag.display()));
    for t in [Trust::Unsigned, Trust::Signed] {
        assert!(run_with(None, &c, b"", &lim(5000, 1 << 20), t).unwrap_err().contains("isolare la rete"));
        assert!(!flag.exists());
    }
    run_with(None, &c, b"", &lim(5000, 1 << 20), Trust::Official).unwrap();
    assert!(flag.exists());
}

#[test]
fn stderr_never_reaches_the_output() {
    let d = tmp("err");
    let c = script(&d, "err.sh", "echo noise >&2; head -c 2000000 /dev/zero >&2; echo out");
    assert_eq!(run_isolated(&c, b"", &lim(5000, 1 << 20), Trust::Official).unwrap(), b"out\n");
}

#[test]
fn a_descendant_that_leaves_the_process_group_does_not_hold_the_parent_past_the_exit() {
    // `setsid` puts the grandchild in a group of its own, out of the group kill's reach, and it keeps the output pipe open
    if std::process::Command::new("setsid").arg("--version").output().is_err() {
        return;
    }
    let d = tmp("setsid");
    let c = script(&d, "escape.sh", "setsid sleep 6 &\nprintf done");
    let t = Instant::now();
    let out = run_isolated(&c, b"", &lim(20_000, 1 << 20), Trust::Official).unwrap();
    assert_eq!(out, b"done");
    assert!(t.elapsed() < Duration::from_secs(3), "{:?}", t.elapsed());
}

/// Runs `body` in a copy of this test binary whose address-space hard limit is below the host's own ceiling, so that `ulimit -v` fails.
fn under_a_low_hard_limit(name: &str, body: impl FnOnce()) {
    if std::env::var("SASHIMI_LOW_LIMIT_CHILD").is_ok() {
        return body();
    }
    let exe = std::env::current_exe().unwrap();
    let st = std::process::Command::new("sh")
        .arg("-c")
        .arg("ulimit -v 1572864 && exec \"$0\" --exact \"$1\" --test-threads=1")
        .arg(exe)
        .arg(name)
        .env("SASHIMI_LOW_LIMIT_CHILD", "1")
        .output()
        .unwrap();
    assert!(st.status.success(), "{}{}", String::from_utf8_lossy(&st.stdout), String::from_utf8_lossy(&st.stderr));
}

#[test]
fn a_ceiling_that_cannot_be_set_stops_the_program_from_running_unbounded() {
    under_a_low_hard_limit("a_ceiling_that_cannot_be_set_stops_the_program_from_running_unbounded", || {
        let d = tmp("ulimit");
        let marker = d.join("ran");
        let c = script(&d, "mark.sh", &format!("echo x > {}", marker.display()));
        let r = run_isolated(&c, b"", &lim(5_000, 1 << 20), Trust::Official);
        assert!(r.is_err(), "{r:?}");
        assert!(!marker.exists(), "the program ran without its memory ceiling");
    });
}
