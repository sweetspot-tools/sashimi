//! Low-latency playback. The page sends notes with their time; synthesis and mixing happen here, so what is drawn never
//! delays what is heard. The output stream stays open while the application is in use and is released when it is not.
mod mixer;
mod synth;

pub use synth::Voice;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use mixer::{BENDS, Command, Mixer, Note};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// A note to play. Times are seconds on the engine clock.
#[derive(Debug, serde::Deserialize)]
pub struct Sound {
    #[serde(flatten)]
    pub voice: Voice,
    /// `None`: as soon as possible.
    pub at: Option<f64>,
    pub len: Option<f64>,
    pub gain: f32,
    /// `None`: not affected by the track mix.
    pub track: Option<usize>,
    /// Pitch envelope: seconds from the start, cents.
    #[serde(default)]
    pub bends: Vec<(f32, f32)>,
    #[serde(default)]
    pub vibrato: f32,
}

/// `time` is what is being heard now; something scheduled before `time + delay` would be late.
#[derive(Clone, Copy, Debug, serde::Serialize)]
pub struct Clock {
    pub time: f64,
    pub delay: f64,
}

/// Written by the audio thread at every block.
#[derive(Clone, Copy)]
struct Tick {
    frames: u64,
    when: Instant,
    ahead: Duration,
    block: usize,
}

struct Output {
    sr: f32,
    send: Sender<Command>,
    tick: Arc<Mutex<Tick>>,
    broken: Arc<AtomicBool>,
    /// Dropping it ends the thread that owns the stream.
    _keep: Sender<()>,
}

#[derive(Default)]
pub struct Engine {
    output: Mutex<Option<Output>>,
    voices: Mutex<HashMap<(Voice, u32), Arc<[f32]>>>,
    mix: Mutex<Vec<[f32; 2]>>,
}

/// Frames per block asked to the device: under 3 ms at 48 kHz.
const BLOCK: u32 = 128;
const MAX_VOICES: usize = 400;

impl Engine {
    /// Opens the output if needed. Takes some milliseconds: call it before the first note, not with it.
    pub fn wake(&self) -> Result<(), String> {
        let mut out = self.output.lock().unwrap();
        if out.as_ref().is_some_and(|o| !o.broken.load(Ordering::Relaxed)) {
            return Ok(());
        }
        *out = None;
        let new = open()?;
        let _ = new.send.send(Command::Mix(self.mix.lock().unwrap().clone().into()));
        *out = Some(new);
        Ok(())
    }

    /// Releases the output device.
    pub fn sleep(&self) {
        *self.output.lock().unwrap() = None;
    }

    /// Renders voices ahead of time.
    pub fn prepare(&self, voices: &[Voice]) {
        let sr = self.output.lock().unwrap().as_ref().map(|o| o.sr);
        if let Some(sr) = sr {
            for v in voices {
                self.voice(v, sr);
            }
        }
    }

    fn voice(&self, v: &Voice, sr: f32) -> Arc<[f32]> {
        let key = (v.clone(), sr as u32);
        if let Some(d) = self.voices.lock().unwrap().get(&key) {
            return d.clone();
        }
        let data: Arc<[f32]> = synth::render(v, sr).into();
        let mut all = self.voices.lock().unwrap();
        if all.len() >= MAX_VOICES {
            // What is sounding is kept, so the audio thread never frees memory.
            all.retain(|_, d| Arc::strong_count(d) > 1);
        }
        all.entry(key).or_insert(data).clone()
    }

    pub fn play(&self, sounds: &[Sound]) -> Result<Clock, String> {
        self.wake()?;
        let out = self.output.lock().unwrap();
        let o = out.as_ref().ok_or("Uscita audio chiusa.")?;
        let sr = f64::from(o.sr);
        for s in sounds {
            let mut bends = [(0.0, 0.0); BENDS];
            let bent = s.bends.len().min(BENDS);
            for (b, p) in bends.iter_mut().zip(&s.bends) {
                *b = (p.0 * o.sr, p.1);
            }
            let note = Note {
                data: self.voice(&s.voice, o.sr),
                start: s.at.map_or(0, |t| (t.max(0.0) * sr) as u64),
                len: s.len.map(|l| (l.max(0.0) * sr) as u64),
                gain: s.gain,
                track: s.track,
                bends,
                bent,
                vibrato: s.vibrato,
            };
            o.send.send(Command::Note(note)).map_err(|_| "Uscita audio interrotta.")?;
        }
        let t = *o.tick.lock().unwrap();
        let ahead = t.ahead.as_secs_f64();
        let time = t.frames as f64 / sr + t.when.elapsed().as_secs_f64() - ahead;
        Ok(Clock { time, delay: ahead + t.block as f64 / sr })
    }

    /// Left and right gain of every track.
    pub fn mix(&self, gains: Vec<[f32; 2]>) {
        if let Some(o) = self.output.lock().unwrap().as_ref() {
            let _ = o.send.send(Command::Mix(gains.clone().into()));
        }
        *self.mix.lock().unwrap() = gains;
    }

    pub fn halt(&self) {
        if let Some(o) = self.output.lock().unwrap().as_ref() {
            let _ = o.send.send(Command::Halt);
        }
    }
}

fn open() -> Result<Output, String> {
    let (ready, opened) = channel();
    let (keep, end) = channel::<()>();
    // On some systems a stream cannot change thread: this one builds it, holds it and drops it.
    std::thread::Builder::new()
        .name("audio-output".into())
        .spawn(move || match stream() {
            Ok((stream, sr, send, tick, broken)) => {
                let _ = ready.send(Ok(Output { sr, send, tick, broken, _keep: keep }));
                let _ = end.recv();
                drop(stream);
            }
            Err(e) => drop(ready.send(Err(e))),
        })
        .map_err(|e| e.to_string())?;
    opened.recv().map_err(|e| e.to_string())?
}

type Opened = (cpal::Stream, f32, Sender<Command>, Arc<Mutex<Tick>>, Arc<AtomicBool>);

fn stream() -> Result<Opened, String> {
    let fail = |e: cpal::Error| format!("Uscita audio non disponibile: {e}.");
    let device = cpal::default_host().default_output_device().ok_or("Nessuna uscita audio trovata.")?;
    let base = device.default_output_config().map_err(fail)?;
    let mut config: cpal::StreamConfig = base.config();
    config.channels = config.channels.max(2);
    // The smallest block the device accepts, then whatever it prefers.
    let mut last = None;
    for size in [cpal::BufferSize::Fixed(BLOCK), cpal::BufferSize::Fixed(BLOCK * 2), cpal::BufferSize::Default] {
        config.buffer_size = size;
        let (send, recv) = channel();
        let tick = Arc::new(Mutex::new(Tick { frames: 0, when: Instant::now(), ahead: Duration::ZERO, block: BLOCK as usize }));
        let broken = Arc::new(AtomicBool::new(false));
        let lost = broken.clone();
        let run = feed(config.sample_rate as f32, config.channels as usize, recv, tick.clone());
        let built = device.build_output_stream(
            config.clone(),
            run,
            move |e| {
                use cpal::ErrorKind::{DeviceChanged, RealtimeDenied, Xrun};
                if !matches!(e.kind(), DeviceChanged | RealtimeDenied | Xrun) {
                    lost.store(true, Ordering::Relaxed);
                }
            },
            None,
        );
        match built.and_then(|s| s.play().map(|()| s)) {
            Ok(s) => return Ok((s, config.sample_rate as f32, send, tick, broken)),
            Err(e) => last = Some(e),
        }
    }
    Err(last.map_or_else(|| "Uscita audio non disponibile.".into(), fail))
}

/// The audio callback.
fn feed(sr: f32, channels: usize, recv: Receiver<Command>, tick: Arc<Mutex<Tick>>) -> impl FnMut(&mut [f32], &cpal::OutputCallbackInfo) + Send + 'static {
    let mut mixer = Mixer::new(sr);
    let mut part = [[0f32; 2]; 256];
    move |out, info| {
        while let Ok(c) = recv.try_recv() {
            mixer.apply(c);
        }
        let t = info.timestamp();
        // Never waits: if the clock is being read right now, the previous reading is still good.
        if let Ok(mut k) = tick.try_lock() {
            *k = Tick { frames: mixer.clock, when: Instant::now(), ahead: t.playback.duration_since(t.callback), block: out.len() / channels };
        }
        for chunk in out.chunks_mut(part.len() * channels) {
            let part = &mut part[..chunk.len() / channels];
            mixer.fill(part);
            for (frame, o) in chunk.chunks_exact_mut(channels).zip(part) {
                frame.fill(0.0);
                frame[..2].copy_from_slice(o);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_voice_is_audible_and_bounded() {
        for kind in ["electric", "acoustic", "bass", "keys", "drums", "click"] {
            for midi in [21, 36, 42, 49, 60, 108] {
                for muted in [false, true] {
                    let d = synth::render(&Voice { kind: kind.into(), midi, muted }, 48_000.0);
                    let peak = d.iter().fold(0f32, |a, x| a.max(x.abs()));
                    assert!(peak > 0.01 && peak < 1.5 && d.iter().all(|x| x.is_finite()), "{kind} {midi}: {peak}");
                }
            }
        }
    }
}
