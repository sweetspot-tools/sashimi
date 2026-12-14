//! Built-in voices. Each one is rendered once per pitch, away from the audio thread, then replayed.
use std::f32::consts::TAU;

#[derive(Clone, Debug, PartialEq, Eq, Hash, serde::Deserialize)]
pub struct Voice {
    /// `keys`, `electric`, `bass`, `drums`, `click`; anything else is an acoustic string.
    pub kind: String,
    /// Pitch, drum piece, or 1 for an accented click.
    pub midi: u8,
    #[serde(default)]
    pub muted: bool,
}

struct Noise(u32);
impl Noise {
    fn next(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        self.0 as f32 / u32::MAX as f32 * 2.0 - 1.0
    }
}

pub fn render(v: &Voice, sr: f32) -> Vec<f32> {
    let mut noise = Noise(0x9e37_79b9 ^ (u32::from(v.midi) << 8 | 1));
    match v.kind.as_str() {
        "drums" => drum(v.midi, sr, &mut noise),
        "click" => click(v.midi == 1, sr),
        "keys" => keys(pitch(v.midi), sr, v.muted),
        kind => pluck(pitch(v.midi), sr, kind, v.muted, &mut noise),
    }
}

fn pitch(midi: u8) -> f32 {
    440.0 * 2f32.powf((f32::from(midi) - 69.0) / 12.0)
}
fn seconds(muted: bool) -> f32 {
    if muted { 0.4 } else { 3.0 }
}

/// Sum of partials, the higher ones dying sooner.
fn keys(f: f32, sr: f32, muted: bool) -> Vec<f32> {
    let len = (sr * seconds(muted)) as usize;
    let mut out = vec![0.0; len];
    for h in (1..=6).map(|h| h as f32).take_while(|h| f * h < sr / 2.0) {
        // A rotating phasor: no sine or exponential per sample.
        let (mut s, mut c) = (0f32, 1f32);
        let (ds, dc) = (TAU * f * h / sr).sin_cos();
        let mut a = 0.4 / h.powf(1.5);
        let fall = (-(1.1 + h * 0.9) / sr).exp();
        for o in &mut out {
            *o += s * a;
            (s, c) = (s * dc + c * ds, c * dc - s * ds);
            a *= fall;
        }
    }
    let (rise, fade) = (sr * 0.004, sr * 0.05);
    for (i, o) in out.iter_mut().enumerate() {
        *o *= (i as f32 / rise).min(1.0) * ((len - i) as f32 / fade).min(1.0);
    }
    out
}

/// Plucked string (Karplus-Strong).
fn pluck(f: f32, sr: f32, kind: &str, muted: bool, noise: &mut Noise) -> Vec<f32> {
    let bass = kind == "bass";
    let period = sr / f - 0.5;
    let n = period.floor() as usize;
    let frac = period - n as f32;
    let soft = if bass { 0.25 } else { 0.55 };
    let mut lp = 0.0;
    let mut line: Vec<f32> = (0..=n)
        .map(|_| {
            lp += soft * (noise.next() - lp);
            lp
        })
        .collect();
    let decay = match (muted, bass) {
        (true, _) => 0.93,
        (_, true) => 0.997,
        _ => 0.9965,
    };
    let drive = match kind {
        "electric" => 5.0,
        "bass" => 2.0,
        _ => 1.2,
    };
    let len = (sr * seconds(muted)) as usize;
    let fade = sr * 0.05;
    let (mut p, mut prev) = (0, 0.0);
    (0..len)
        .map(|i| {
            let q = if p == n { 0 } else { p + 1 };
            let raw = line[p];
            let cur = raw * (1.0 - frac) + line[q] * frac;
            line[p] = decay * 0.5 * (cur + prev);
            (prev, p) = (cur, q);
            (raw * drive).tanh() * 0.42 * ((len - i) as f32 / fade).min(1.0)
        })
        .collect()
}

fn drum(n: u8, sr: f32, noise: &mut Noise) -> Vec<f32> {
    let cymbal = [49, 57, 51, 53].contains(&n);
    let hat = [42, 44, 46].contains(&n);
    let snare = [37, 38, 40].contains(&n);
    let secs = match () {
        () if cymbal => 1.3,
        () if n == 46 => 0.4,
        () if hat => 0.07,
        () if snare => 0.22,
        () => 0.35,
    };
    let f0 = if n <= 36 { 52.0 } else { 75.0 + (f32::from(n) - 40.0) * 12.0 };
    let (mut last, mut ph) = (0.0, 0f32);
    (0..(sr * secs) as usize)
        .map(|i| {
            let t = i as f32 / sr;
            let x = noise.next();
            let high = x - last;
            last = x;
            if cymbal || hat {
                return high * (-t * 5.0 / secs).exp() * if cymbal { 0.16 } else { 0.22 };
            }
            ph += TAU * f0 * (1.0 + 2.2 * (-t * 45.0).exp()) / sr;
            if snare {
                x * (-t * 22.0).exp() * 0.45 + (ph * 2.0).sin() * (-t * 28.0).exp() * 0.35
            } else {
                ph.sin() * (-t * 11.0).exp() * 0.95
            }
        })
        .collect()
}

fn click(strong: bool, sr: f32) -> Vec<f32> {
    let f = if strong { 1600.0 } else { 1050.0 };
    (0..(sr * 0.06) as usize)
        .map(|i| {
            let t = i as f32 / sr;
            (TAU * f * t).sin() * 0.35 * (-t * 117.0).exp()
        })
        .collect()
}
