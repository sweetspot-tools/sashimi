//! Out-of-process execution of an adapter that is not part of this binary.
//!
//! What the child gets: the input on stdin, nothing else. Its output is read from stdout and capped. The environment is empty (no home,
//! no tokens, no `PATH`), the working directory is `/`, stderr is discarded, the memory and CPU ceilings are set with `ulimit` (a
//! `setrlimit` in the shell that execs the program; if a ceiling cannot be set the program does not run), and the whole process group
//! is killed on a timeout, on an oversized output and on any exit. A descendant that leaves the group on purpose (`setsid`) is out of
//! that signal's reach: it keeps the memory and CPU ceilings it inherited, and it can no longer hold this call open, because the read of
//! the output is given a short grace after the exit and then let go.
//!
//! Validated platform policy, Linux: the child is started in a new network namespace (`unshare -n`, or `unshare -rn` when not root and
//! user namespaces are allowed), which leaves it only a loopback interface. That is the only isolation of the network this host
//! offers, and it does not restrict the filesystem: a program that is not trusted must therefore also be signed or run in developer
//! mode (see `trust.ts`). When the namespace cannot be created, `Trust::Official` still runs (the program ships with Sashimi) and any
//! other trust level is refused. Other platforms have no validated policy yet: they refuse every program that is not official.

use crate::Result;
use crate::limits::Limits;
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// How long the output is still collected after the child has gone: what it wrote before exiting is already in the pipe.
const READER_GRACE: Duration = Duration::from_millis(400);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trust {
    /// Ships with Sashimi.
    Official,
    Signed,
    Unsigned,
}

/// Address space a child may use, in KiB.
pub const MEMORY_KB: u64 = 2 * 1024 * 1024;

/// The command prefix that gives a child its own network namespace, if this machine allows one.
fn netns() -> Option<&'static [&'static str]> {
    if !cfg!(target_os = "linux") {
        return None;
    }
    static CHOICE: std::sync::OnceLock<Option<&'static [&'static str]>> = std::sync::OnceLock::new();
    *CHOICE.get_or_init(|| {
        [&["unshare", "-n", "--"][..], &["unshare", "-rn", "--"][..]].into_iter().find(|p| {
            Command::new(p[0]).args(&p[1..p.len() - 1]).arg("true").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().map(|s| s.success()).unwrap_or(false)
        })
    })
}

/// Whether a program that is not official can be run with its network cut.
pub fn isolation_available() -> bool {
    netns().is_some()
}

fn stop(group: u32) {
    // the child is the leader of its own group: one signal reaches whatever it started
    let _ = Command::new("kill").args(["-KILL", "--", &format!("-{group}")]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
}

/// Runs `cmd` with `input` on stdin and returns what it wrote to stdout. Never panics, never leaves the child running.
pub fn run_isolated(cmd: &Path, input: &[u8], limits: &Limits, trust: Trust) -> Result<Vec<u8>> {
    run_with(netns(), cmd, input, limits, trust)
}

/// `run_isolated` with the network-namespace prefix given, so the refusal on a machine without one can be tested on a machine with one.
#[doc(hidden)]
#[cfg(not(unix))]
pub fn run_with(_ns: Option<&[&str]>, _cmd: &Path, _input: &[u8], _limits: &Limits, _trust: Trust) -> Result<Vec<u8>> {
    Err("Questo sistema non esegue adattatori esterni.".into())
}

/// `run_isolated` with the network-namespace prefix given, so the refusal on a machine without one can be tested on a machine with one.
#[cfg(unix)]
#[doc(hidden)]
pub fn run_with(ns: Option<&[&str]>, cmd: &Path, input: &[u8], limits: &Limits, trust: Trust) -> Result<Vec<u8>> {
    use std::os::unix::process::CommandExt;
    if ns.is_none() && trust != Trust::Official {
        return Err("Questo sistema non può isolare la rete di un adattatore non ufficiale: non lo eseguo.".into());
    }
    let cpu = limits.deadline.as_secs().saturating_add(2);
    let wrapper = format!("ulimit -v {MEMORY_KB} && ulimit -t {cpu} && exec \"$0\"");
    let mut c = match ns {
        Some(p) => {
            let mut c = Command::new(p[0]);
            c.args(&p[1..]).arg("sh");
            c
        }
        None => Command::new("sh"),
    };
    c.arg("-c").arg(&wrapper).arg(cmd).env_clear().current_dir("/").process_group(0).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    let mut child = c.spawn().map_err(|e| format!("Non riesco ad avviare l'adattatore: {e}"))?;
    let group = child.id();
    let started = Instant::now();

    let mut stdin = child.stdin.take().expect("piped");
    let data = input.to_vec();
    let writer = std::thread::spawn(move || {
        let _ = stdin.write_all(&data); // a child that stops reading closes the pipe: the exit status says what happened
    });

    let mut stdout = child.stdout.take().expect("piped");
    let cap = limits.max_bytes;
    let out = Arc::new(Mutex::new(Vec::<u8>::new()));
    let over = Arc::new(AtomicBool::new(false));
    let reader = {
        let (out, over) = (out.clone(), over.clone());
        std::thread::spawn(move || {
            let mut buf = [0u8; 64 * 1024];
            while let Ok(n) = stdout.read(&mut buf) {
                if n == 0 {
                    break;
                }
                let mut o = out.lock().unwrap();
                if (o.len() + n) as u64 > cap {
                    over.store(true, Ordering::SeqCst);
                    break;
                }
                o.extend_from_slice(&buf[..n]);
            }
        })
    };

    let outcome = loop {
        if over.load(Ordering::SeqCst) {
            break Err(format!("L'output dell'adattatore è troppo grande (oltre {cap} byte): fermato."));
        }
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) => {}
            Err(e) => break Err(format!("Non riesco a seguire l'adattatore: {e}")),
        }
        if started.elapsed() >= limits.deadline {
            break Err(format!("L'adattatore ha superato il tempo massimo ({} ms): fermato.", limits.deadline.as_millis()));
        }
        std::thread::sleep(Duration::from_millis(2));
    };
    stop(group);
    let _ = child.kill();
    let status = child.wait();
    let _ = writer.join();
    // a descendant outside the group may still hold the pipe: the output is collected for a moment and then let go
    let until = Instant::now() + READER_GRACE;
    while !reader.is_finished() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(5));
    }
    if reader.is_finished() {
        let _ = reader.join();
    }
    if over.load(Ordering::SeqCst) {
        return Err(format!("L'output dell'adattatore è troppo grande (oltre {cap} byte): fermato."));
    }
    let _ = status;
    let status = outcome?;
    if !status.success() {
        return Err(match status.code() {
            Some(code) => format!("L'adattatore è terminato con codice {code}."),
            None => "L'adattatore è stato interrotto da un segnale.".into(),
        });
    }
    Ok(std::mem::take(&mut *out.lock().unwrap()))
}
