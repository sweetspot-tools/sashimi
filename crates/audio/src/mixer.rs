//! Sums the sounding notes. Runs on the audio thread: no locks, no allocation.
use std::sync::Arc;

pub const BENDS: usize = 6;
const TRACKS: usize = 256;
const NOTES: usize = 1024;
/// Pitch is recomputed once every this many frames.
const STEP: usize = 32;

#[derive(Clone)]
pub struct Note {
    pub data: Arc<[f32]>,
    /// First frame on the engine clock; a past frame means "now".
    pub start: u64,
    /// Frames before the release; `None` lets the sound die by itself.
    pub len: Option<u64>,
    pub gain: f32,
    /// `None` goes straight to the master.
    pub track: Option<usize>,
    /// Pitch envelope: (frames from the start, cents), linear in between.
    pub bends: [(f32, f32); BENDS],
    pub bent: usize,
    pub vibrato: f32,
}

pub enum Command {
    Note(Note),
    /// Left and right gain of every track.
    Mix(Box<[[f32; 2]]>),
    /// Forgets what is scheduled and quickly fades what is sounding.
    Halt,
}

struct Live {
    note: Note,
    pos: f64,
    /// Release: first frame and length of the fade.
    off: Option<(u64, f32)>,
}

pub struct Mixer {
    sr: f32,
    pub clock: u64,
    live: Vec<Live>,
    now: Vec<[f32; 2]>,
    target: Vec<[f32; 2]>,
    env: f32,
}

impl Mixer {
    pub fn new(sr: f32) -> Self {
        let flat = vec![[std::f32::consts::FRAC_1_SQRT_2; 2]; TRACKS];
        Self { sr, clock: 0, live: Vec::with_capacity(NOTES), now: flat.clone(), target: flat, env: 0.0 }
    }

    pub fn apply(&mut self, c: Command) {
        match c {
            Command::Note(mut note) => {
                if self.live.len() == NOTES {
                    return;
                }
                note.start = note.start.max(self.clock);
                let off = note.len.map(|l| ((note.start + l).saturating_sub((self.sr * 0.02) as u64).max(note.start), self.sr * 0.06));
                self.live.push(Live { note, pos: 0.0, off });
            }
            Command::Mix(g) => {
                for (t, g) in self.target.iter_mut().zip(g.iter()) {
                    *t = *g;
                }
                // Silent: nothing to smooth.
                if self.live.is_empty() {
                    self.now.copy_from_slice(&self.target);
                }
            }
            Command::Halt => {
                let (clock, fade) = (self.clock, self.sr * 0.006);
                self.live.retain(|l| l.note.start < clock);
                for l in &mut self.live {
                    l.off = Some((clock, fade));
                }
            }
        }
    }

    /// Fills interleaved stereo frames and advances the clock.
    pub fn fill(&mut self, out: &mut [[f32; 2]]) {
        out.fill([0.0; 2]);
        let (from, sr) = (self.clock, self.sr);
        let n = out.len();
        // Track gains glide over the block, so faders never click.
        let slope = 1.0 - (-(n as f32) / (sr * 0.01)).exp();
        let (now, target) = (&self.now, &self.target);
        self.live.retain_mut(|l| {
            let skip = l.note.start.saturating_sub(from) as usize;
            if skip >= n {
                return true;
            }
            let (g0, g1) = match l.note.track {
                Some(t) if t < TRACKS => {
                    let (a, b) = (now[t], target[t]);
                    (a, [a[0] + (b[0] - a[0]) * slope, a[1] + (b[1] - a[1]) * slope])
                }
                _ => ([1.0; 2], [1.0; 2]),
            };
            let last = l.note.data.len() - 1;
            let plain = l.note.bent == 0 && l.note.vibrato == 0.0;
            let mut rate = 1.0;
            for (k, o) in out.iter_mut().enumerate().skip(skip) {
                let t = from + k as u64;
                if !plain && (k - skip) % STEP == 0 {
                    rate = 2f64.powf(f64::from(l.note.cents((t - l.note.start) as f32, sr)) / 1200.0);
                }
                let i = l.pos as usize;
                if i >= last {
                    return false;
                }
                let d = &l.note.data;
                let mut x = d[i] * l.note.gain;
                if !plain {
                    let f = (l.pos - i as f64) as f32;
                    x = (d[i] * (1.0 - f) + d[i + 1] * f) * l.note.gain;
                }
                if let Some((at, fade)) = l.off
                    && t >= at
                {
                    let left = 1.0 - (t - at) as f32 / fade;
                    if left <= 0.0 {
                        return false;
                    }
                    x *= left;
                }
                let m = k as f32 / n as f32;
                o[0] += x * (g0[0] + (g1[0] - g0[0]) * m);
                o[1] += x * (g0[1] + (g1[1] - g0[1]) * m);
                l.pos += rate;
            }
            true
        });
        for (a, b) in self.now.iter_mut().zip(&self.target) {
            a[0] += (b[0] - a[0]) * slope;
            a[1] += (b[1] - a[1]) * slope;
        }
        self.clock += n as u64;
        self.glue(out);
    }

    /// Gentle compressor, so that a full score does not clip and a single note is not faint. No look-ahead: it adds no delay.
    fn glue(&mut self, out: &mut [[f32; 2]]) {
        let (up, down) = (1.0 - (-1.0 / (self.sr * 0.003)).exp(), 1.0 - (-1.0 / (self.sr * 0.2)).exp());
        for o in out {
            let peak = o[0].abs().max(o[1].abs());
            self.env += (peak - self.env) * if peak > self.env { up } else { down };
            let over = self.env / 0.2;
            let g = if over > 1.0 { over.powf(-0.7) } else { 1.0 };
            for x in o {
                *x = soft(*x * g * 1.5);
            }
        }
    }
}

/// Linear up to 0.8, then bends towards 1 without ever reaching it.
fn soft(x: f32) -> f32 {
    let a = x.abs();
    if a <= 0.8 { x } else { (0.8 + 0.2 * ((a - 0.8) / 0.2).tanh()).copysign(x) }
}

impl Note {
    fn cents(&self, t: f32, sr: f32) -> f32 {
        let pts = &self.bends[..self.bent];
        let mut c = 0.0;
        if let Some(k) = pts.iter().rposition(|p| p.0 <= t) {
            let (a, b) = (pts[k], pts.get(k + 1).copied().unwrap_or(pts[k]));
            c = if b.0 > a.0 { a.1 + (b.1 - a.1) * (t - a.0) / (b.0 - a.0) } else { b.1 };
        }
        let s = t / sr;
        c + self.vibrato * (s / 0.3).min(1.0) * (std::f32::consts::TAU * 5.5 * s).sin()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(start: u64, len: Option<u64>) -> Note {
        Note { data: vec![0.1; 48_000].into(), start, len, gain: 1.0, track: Some(0), bends: Default::default(), bent: 0, vibrato: 0.0 }
    }
    fn run(m: &mut Mixer, frames: usize) -> Vec<[f32; 2]> {
        let mut all = Vec::new();
        while all.len() < frames {
            let mut b = [[0.0; 2]; 128];
            m.fill(&mut b);
            all.extend_from_slice(&b);
        }
        all
    }
    fn first(v: &[[f32; 2]]) -> Option<usize> {
        v.iter().position(|o| o[0] != 0.0)
    }

    #[test]
    fn starts_on_the_exact_frame() {
        let mut m = Mixer::new(48_000.0);
        m.apply(Command::Note(note(1000, None)));
        assert_eq!(first(&run(&mut m, 2048)), Some(1000));
    }

    #[test]
    fn a_late_note_sounds_at_once() {
        let mut m = Mixer::new(48_000.0);
        run(&mut m, 1280);
        m.apply(Command::Note(note(0, None)));
        assert_eq!(first(&run(&mut m, 128)), Some(0));
    }

    #[test]
    fn release_and_halt_end_in_silence() {
        let mut m = Mixer::new(48_000.0);
        m.apply(Command::Note(note(0, Some(4800))));
        let out = run(&mut m, 9600);
        assert!(out[3000][0] > 0.0 && out[7000][0] == 0.0);
        m.apply(Command::Note(note(0, None)));
        m.apply(Command::Note(note(1 << 40, None)));
        run(&mut m, 256);
        m.apply(Command::Halt);
        let out = run(&mut m, 1280);
        assert!(out[0][0] > 0.0 && out[400][0] == 0.0 && m.live.is_empty());
    }

    #[test]
    fn mute_and_pan_follow_the_mix() {
        let mut m = Mixer::new(48_000.0);
        m.apply(Command::Mix(Box::new([[0.0, 1.0]])));
        m.apply(Command::Note(note(0, None)));
        let out = run(&mut m, 256);
        assert!(out.iter().all(|o| o[0] == 0.0) && out[10][1] > 0.0);
    }

    #[test]
    fn never_clips() {
        let mut m = Mixer::new(48_000.0);
        for _ in 0..200 {
            m.apply(Command::Note(Note { data: vec![1.0; 48_000].into(), ..note(0, None) }));
        }
        assert!(run(&mut m, 9600).iter().all(|o| o[0].abs() <= 1.0));
    }

    #[test]
    fn bends_interpolate() {
        let mut n = note(0, None);
        n.bends[..2].copy_from_slice(&[(0.0, 0.0), (100.0, 200.0)]);
        n.bent = 2;
        assert_eq!((n.cents(50.0, 48e3), n.cents(900.0, 48e3)), (100.0, 200.0));
    }
}
