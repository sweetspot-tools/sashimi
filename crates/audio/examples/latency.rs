//! Plays eight plucks half a second apart and prints when each was asked for (Unix ms), to compare with a recording.
use sashimi_audio::{Engine, Sound, Voice};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

fn main() {
    let (engine, t) = (Engine::default(), Instant::now());
    engine.wake().unwrap();
    println!("open {:?}", t.elapsed());
    let voice = Voice { kind: "electric".into(), midi: 52, muted: false };
    let t = Instant::now();
    engine.prepare(std::slice::from_ref(&voice));
    println!("render {:?}", t.elapsed());
    std::thread::sleep(Duration::from_millis(800));
    let mut asked = Vec::new();
    for _ in 0..8 {
        asked.push(SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as f64 / 1000.0);
        let t = Instant::now();
        let clock = engine.play(&[Sound { voice: voice.clone(), at: None, len: Some(0.15), gain: 0.6, track: None, bends: vec![], vibrato: 0.0 }]).unwrap();
        println!("call {:?} {clock:?}", t.elapsed());
        std::thread::sleep(Duration::from_millis(500));
    }
    println!("{asked:?}");
}
