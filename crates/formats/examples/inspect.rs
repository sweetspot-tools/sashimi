//! `inspect FILE [OUT.json]`: prints a summary and optionally writes the interchange document.
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let o = match sashimi_formats::open(&std::fs::read(&a[1]).expect("file")) {
        Ok(o) => o,
        Err(e) => return println!("RIFIUTATO: {e}"),
    };
    println!("{} — «{}» / «{}», {} battute", o.format, o.song.title, o.song.artist, o.song.bars.len());
    let q = |b: &sashimi_formats::model::Beat| {
        4.0 / b.d as f64 * [1.0, 1.5, 1.75][b.dots.unwrap_or(0) as usize] * b.tup.map_or(1.0, |t| t[1] as f64 / t[0] as f64)
    };
    for t in &o.song.tracks {
        let beats = || t.bars.iter().flatten().flatten();
        let odd: Vec<String> = t.bars.iter().enumerate().filter_map(|(i, vs)| {
            let cap = 4.0 * o.song.bars[i].ts[0] as f64 / o.song.bars[i].ts[1] as f64;
            vs.iter().map(|v| v.iter().map(q).sum::<f64>()).find(|s| *s > 0.0 && (s - cap).abs() > 1e-6).map(|s| format!("{}:{s:.2}/{cap}", i + 1))
        }).collect();
        println!("  {:<24} {:<8} {:?} capo {} {} | {} beat, {} note | battute irregolari: {:?}", t.name, t.kind, t.strings, t.capo, t.clef, beats().count(), beats().map(|b| b.notes.len()).sum::<usize>(), odd);
    }
    for i in &o.issues { println!("  [{}] {} ×{} {:?}", i.level, i.what, i.count, &i.at[..i.at.len().min(3)]); }
    if let Some(p) = a.get(2) { std::fs::write(p, serde_json::to_vec(&o).unwrap()).unwrap(); }
}
