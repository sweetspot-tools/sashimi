use sashimi_formats::model::Level;
use std::io::Write;

/// A `.gp` archive holding a one-track score of `bars` bars. `voice(i)` gives the voice list of bar `i`; `beats` the beat table.
fn gp(bars: usize, time: &str, voice: impl Fn(usize) -> String, beats: &str) -> Vec<u8> {
    let masters: String = (0..bars).map(|i| format!("<MasterBar><Time>{time}</Time><Bars>{i}</Bars></MasterBar>")).collect();
    let bar_table: String = (0..bars).map(|i| format!("<Bar id=\"{i}\"><Voices>{}</Voices></Bar>", voice(i))).collect();
    let xml = format!(
        "<GPIF><Score><Title>T</Title><Artist>A</Artist></Score><MasterTrack><Tracks>0</Tracks></MasterTrack>\
         <Tracks><Track id=\"0\"><Name>Chitarra</Name></Track></Tracks><MasterBars>{masters}</MasterBars><Bars>{bar_table}</Bars>\
         {beats}\
         <Notes><Note id=\"0\"><Properties><Property name=\"String\"><String>0</String></Property><Property name=\"Fret\"><Fret>3</Fret></Property></Properties></Note></Notes>\
         <Rhythms><Rhythm id=\"0\"><NoteValue>Quarter</NoteValue></Rhythm></Rhythms></GPIF>"
    );
    let mut out = Vec::new();
    {
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(&mut out));
        z.start_file("Content/score.gpif", zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(xml.as_bytes()).unwrap();
        z.finish().unwrap();
    }
    out
}
const GOOD_BEATS: &str = "<Voices><Voice id=\"0\"><Beats>0</Beats></Voice></Voices><Beats><Beat id=\"0\"><Rhythm ref=\"0\"/><Notes>0</Notes></Beat></Beats>";
const OK: &str = "0 -1 -1 -1";

#[test]
fn bounded_damage_opens_in_recovery_level() {
    let o = sashimi_formats::open(&gp(8, "4/4", |i| if i == 1 { "99 -1 -1 -1".into() } else { OK.into() }, GOOD_BEATS)).unwrap();
    assert_eq!(o.level, Level::Recovery);
    assert_eq!(o.damaged, vec![[0, 1]]);
    assert!(o.issues.iter().any(|i| i.level == "missing" && i.at == vec![[0, 1]]), "the review pane must show the damaged bar");
}

#[test]
fn recovery_never_invents_notes() {
    let whole = sashimi_formats::open(&gp(8, "4/4", |_| OK.into(), GOOD_BEATS)).unwrap();
    let hurt = sashimi_formats::open(&gp(8, "4/4", |i| if i == 1 { "99 -1 -1 -1".into() } else { OK.into() }, GOOD_BEATS)).unwrap();
    assert_eq!(whole.level, Level::Normal);
    assert!(whole.damaged.is_empty());
    let bars = |o: &sashimi_formats::model::Opened| serde_json::to_value(&o.song.tracks[0].bars).unwrap();
    let (a, b) = (bars(&whole), bars(&hurt));
    for i in (0..8).filter(|i| *i != 1) {
        assert_eq!(a[i], b[i], "bar {i} must be read exactly as in the undamaged file");
    }
    assert_eq!(hurt.song.tracks[0].bars[1].iter().map(Vec::len).sum::<usize>(), 0, "the damaged bar holds no beats");
}

#[test]
fn a_broken_beat_reference_is_damage_too() {
    let tables = "<Voices><Voice id=\"0\"><Beats>0</Beats></Voice><Voice id=\"1\"><Beats>1</Beats></Voice></Voices>\
        <Beats><Beat id=\"0\"><Rhythm ref=\"0\"/><Notes>0</Notes></Beat><Beat id=\"1\"><Rhythm ref=\"7\"/></Beat></Beats>";
    let o = sashimi_formats::open(&gp(8, "4/4", |i| if i == 3 { "1 -1 -1 -1".into() } else { OK.into() }, tables)).unwrap();
    assert_eq!((o.level, o.damaged), (Level::Recovery, vec![[0, 3]]));
}

#[test]
fn unsafe_timing_is_refused() {
    assert!(sashimi_formats::open(&gp(8, "7/3", |_| OK.into(), GOOD_BEATS)).is_err());
    assert!(sashimi_formats::open(&gp(8, "0/4", |_| OK.into(), GOOD_BEATS)).is_err());
}

#[test]
fn widespread_damage_is_refused() {
    assert!(sashimi_formats::open(&gp(8, "4/4", |i| if i % 2 == 0 { "99 -1 -1 -1".into() } else { OK.into() }, GOOD_BEATS)).is_err());
}

#[test]
fn a_clean_file_stays_at_the_normal_level() {
    let o = sashimi_formats::open(&gp(4, "3/4", |_| OK.into(), GOOD_BEATS)).unwrap();
    assert_eq!((o.level, o.damaged.len()), (Level::Normal, 0));
}
