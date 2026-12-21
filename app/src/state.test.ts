import { beforeEach, describe, expect, it } from "vitest";
import { bt, plain, songOf, ticks } from "./fixtures";
import { Beat, demoSong, ensureIds } from "./model";
import { sections, isFrozen, linkedImpact } from "./sections";
import { edit, onAsk, prefs, redo, addSection, deleteBar, deleteBeats, detachSection, moveSection, refresh, removeSection, runPrepared, setFret, snap, st, undo, clearSelection, expandSelection, extendToGroups, makeRest, removeNote, selectStructural, typedSelection, copy, copyAll, paste, pasteBlock, duplicateMeasures, swapSections, freezeSection, unfreezeSection, repeatSelection, editOnlyHere, detachTracks } from "./state";

const full = (): Beat[] => [bt(4), bt(4), bt(4), bt(4)];
const reset = (song: ReturnType<typeof songOf>) => {
  st.song = song; st.undo = []; st.redo = []; st.anchor = null; st.structural = null; st.clipboard = null; st.hint = "";
  st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 };
  refresh(true);
};
/** Tre sezioni A, B, C di due battute, ognuna con un contenuto diverso. */
const three = () => {
  const s = songOf([[...[0, 1, 2, 3, 4, 5].map(i => [[bt(4, `${i + 1}/${i}`), bt(4), bt(4), bt(4)]])]]);
  [["A", 0], ["B", 2], ["C", 4]].forEach(([name, at]) => { s.bars[at as number].section = name as string; });
  return s;
};

describe("direct entry", () => {
  beforeEach(() => reset(songOf([[[[bt(4, "6/0"), bt(4), bt(4), bt(4)]]]])));
  it("setFret replaces the fret on the occupied string", () => {
    setFret(3, 5);
    expect(plain(st.song.tracks[0].bars[0][0][0].notes)).toEqual([{ s: 5, f: 3 }]);
  });
  it("setFret on another string adds a simultaneous note", () => {
    setFret(2, 4);
    const notes = st.song.tracks[0].bars[0][0][0].notes;
    expect(notes).toHaveLength(2);
    expect(notes.map(n => n.s)).toEqual([5, 4]);
  });
});

describe("deleting", () => {
  it("deleteBar removes the bar in every track", () => {
    reset(songOf([[[full()], [full()], [full()], [full()]], [[full()], [full()], [full()], [full()]]]));
    st.cur.bar = 1;
    deleteBar();
    expect(st.song.bars).toHaveLength(3);
    expect(st.song.tracks.map(t => t.bars.length)).toEqual([3, 3]);
  });
  it("deleteBeats closes the gap inside the bar only", () => {
    reset(songOf([[[full()], [full()]]]));
    st.cur.beat = 1;
    deleteBeats();
    expect(st.song.tracks[0].bars[0][0]).toHaveLength(3);
    expect(st.song.tracks[0].bars[1][0]).toHaveLength(4);
    expect(ticks(st.song.tracks[0].bars[1][0])).toBe(80640);
  });
});

describe("section operations leave one undo record", () => {
  beforeEach(() => reset(three()));
  it("moveSection", () => {
    moveSection(0, 3);
    expect(st.undo).toHaveLength(1);
    expect(sections(snap).map(x => x.name)).toEqual(["B", "C", "A"]);
  });
  it("addSection linked shares the link", () => {
    addSection(0, 1, false);
    expect(st.undo).toHaveLength(1);
    const list = sections(snap), first = list[0], second = list[1];
    expect(first.link).toBeTruthy();
    expect(second.link).toBe(first.link);
  });
  it("addSection as variation gets a new name and no link", () => {
    addSection(0, 1, true);
    expect(st.undo).toHaveLength(1);
    const list = sections(snap);
    expect(list[1].link).toBeUndefined();
    expect(list[1].name).not.toBe("A");
  });
  it("detachSection unlinks an occurrence", () => {
    addSection(0, 1, false);
    st.undo = [];
    detachSection(1);
    expect(st.undo).toHaveLength(1);
    expect(sections(snap)[1].link).toBeUndefined();
  });
  it("removeSection", () => {
    removeSection(1);
    expect(st.undo).toHaveLength(1);
    expect(st.song.bars).toHaveLength(4);
  });
});

describe("entry step", () => {
  beforeEach(() => { reset(songOf([[[[bt(4), bt(4)]]]])); prefs.entryStep = "next"; });
  it("with entryStep next the caret moves to the following beat on the same string", () => {
    st.cur.s = 5;
    setFret(3);
    expect(st.cur).toMatchObject({ beat: 1, s: 5, voice: 0, bar: 0 });
    expect(st.song.bars).toHaveLength(1);
  });
  it("entry on the last beat of a full bar never creates a bar", () => {
    reset(songOf([[full()].map(v => [v])]));
    prefs.entryStep = "next";
    st.cur.beat = 3;
    setFret(3);
    expect(st.song.bars).toHaveLength(1);
    expect(st.cur.beat).toBe(3);
  });
  it("with entryStep stay the caret does not move", () => {
    prefs.entryStep = "stay";
    setFret(3);
    expect(st.cur.beat).toBe(0);
  });
});

describe("revision and prepared commands", () => {
  beforeEach(() => reset(songOf([[[[bt(4, "6/0"), bt(4)]]]])));
  it("every document change, undo and redo raises the revision", () => {
    const r0 = st.rev;
    setFret(3, 5);
    expect(st.rev).toBe(r0 + 1);
    undo();
    expect(st.rev).toBe(r0 + 2);
  });
  it("runPrepared rejects a stale command and leaves the song untouched", () => {
    const before = structuredClone(st.song);
    const res = runPrepared({ rev: st.rev - 1, label: "Prova", impact: { tracks: [0], occurrences: 1, globalEvents: false, syncAnchors: false, implicitDetach: false, discards: false, lossy: false }, fingerprint: "x", run: s => { s.title = "no"; return { ok: true, diagnostics: [] }; } });
    expect(res).toMatchObject({ ok: false, stale: true });
    expect(st.song).toEqual(before);
    expect(st.undo).toHaveLength(0);
  });
  it("runPrepared applies a current command as one undo record", () => {
    const res = runPrepared({ rev: st.rev, label: "Prova", impact: { tracks: [0], occurrences: 1, globalEvents: false, syncAnchors: false, implicitDetach: false, discards: false, lossy: false }, fingerprint: "x", run: s => { s.title = "nuovo"; return { ok: true, diagnostics: [] }; } });
    expect(res.ok).toBe(true);
    expect(st.song.title).toBe("nuovo");
    expect(st.undo).toHaveLength(1);
  });
});

describe("expanding the selection", () => {
  beforeEach(() => {
    const s = songOf([[...[0, 1, 2, 3].map(() => [[bt(4), bt(4), bt(4), bt(4)]])]]);
    s.bars[0].section = "A"; s.bars[2].section = "B";
    reset(s);
  });
  it("selExpand goes caret, bar, section, track and never to the structural level", () => {
    st.cur.beat = 1;
    expandSelection();
    expect(st.anchor).toEqual({ bar: 0, beat: 0 });
    expect(typedSelection().level).toBe("range");
    expandSelection();
    expect([st.anchor?.bar, st.cur.bar].sort()).toEqual([0, 1]);
    expandSelection();
    expect([st.anchor?.bar, st.cur.bar].sort()).toEqual([0, 3]);
    expect(typedSelection().level).not.toBe("measure");
  });
  it("selectStructural gives level measure until the selection moves", () => {
    selectStructural(1, 2);
    expect(typedSelection()).toMatchObject({ level: "measure", from: { bar: 1 }, to: { bar: 2 } });
    st.cur.bar = 3;
    expect(typedSelection().level).toBe("range");
  });
});

describe("atomic groups in the selection", () => {
  beforeEach(() => reset(songOf([[[[bt(4), bt(8, "6/0", { tup: [3, 2] }), bt(8, "", { tup: [3, 2] }), bt(8, "", { tup: [3, 2] }), bt(2)]]]])));
  it("a selection inside a triplet is extended to the whole group and says so", () => {
    st.cur.beat = 2;
    expect(extendToGroups()).toBe(true);
    expect([st.anchor?.beat, st.cur.beat]).toEqual([1, 3]);
    expect(st.hint).toBe("Selezione estesa al gruppo");
  });
  it("a selection of plain quarters is left alone", () => {
    st.cur.beat = 0;
    expect(extendToGroups()).toBe(false);
    expect(st.anchor).toBeNull();
  });
});

describe("clear and delete", () => {
  beforeEach(() => reset(songOf([[[[bt(4, "6/0"), bt(4, "6/0 5/2"), bt(4, "6/0"), bt(4, "6/0")]]]])));
  it("clearSelection preserves time", () => {
    st.anchor = { bar: 0, beat: 1 }; st.cur.beat = 2;
    clearSelection();
    const v = st.song.tracks[0].bars[0][0];
    expect(v).toHaveLength(4);
    expect(ticks(v)).toBe(80640);
    expect(v.map(b => b.notes.length)).toEqual([1, 0, 0, 1]);
    expect(st.undo).toHaveLength(1);
  });
  it("Delete with a selection clears, it does not delete beats", () => {
    st.anchor = { bar: 0, beat: 0 }; st.cur.beat = 3;
    removeNote();
    expect(st.song.tracks[0].bars[0][0]).toHaveLength(4);
    expect(st.song.tracks[0].bars[0][0].every(b => b.notes.length === 0)).toBe(true);
  });
  it("Delete without a selection removes only the note on the cursor string", () => {
    st.cur.beat = 1; st.cur.s = 4;
    removeNote();
    expect(plain(st.song.tracks[0].bars[0][0][1].notes)).toEqual([{ s: 5, f: 0 }]);
    expect(st.song.tracks[0].bars[0][0]).toHaveLength(4);
  });
  it("Delete on a string without a note does nothing", () => {
    st.cur.beat = 0; st.cur.s = 2;
    removeNote();
    expect(st.song.tracks[0].bars[0][0][0].notes).toHaveLength(1);
    expect(st.undo).toHaveLength(0);
  });
  it("Delete on an empty beat does nothing, only delete beat shortens the voice", () => {
    st.cur.beat = 1; st.cur.s = 4;
    removeNote(); removeNote();
    expect(st.song.tracks[0].bars[0][0]).toHaveLength(4);
  });
  it("makeRest marks an authored rest, clearing does not", () => {
    st.cur.beat = 2;
    makeRest();
    expect(st.song.tracks[0].bars[0][0][2]).toMatchObject({ notes: [], rest: true });
    st.cur.beat = 0;
    clearSelection();
    expect(st.song.tracks[0].bars[0][0][0].rest).toBeUndefined();
  });
});

describe("paste without a selection inserts", () => {
  const two = () => songOf([[[[bt(4, "6/0"), bt(4, "5/0"), bt(4, "4/0"), bt(4, "3/0")]], [[bt(4, "1/1"), bt(4), bt(4), bt(4)]]]]);
  beforeEach(() => reset(two()));
  it("pushes later content forward in the same measure and never adds a measure", () => {
    copy();
    st.cur.bar = 1; st.cur.beat = 0;
    paste();
    expect(st.song.bars).toHaveLength(2);
    expect(ticks(st.song.tracks[0].bars[1][0])).toBe(5 * 20160);
    expect(st.song.tracks[0].bars[1][0][1].notes[0].s).toBe(5);
    expect(st.song.tracks[0].bars[1][0][2].notes).toEqual([]);
  });
  it("on the last measure it does not append bars", () => {
    st.cur.bar = 1; st.cur.beat = 3; copy();
    paste(); paste();
    expect(st.song.bars).toHaveLength(2);
    expect(st.song.tracks[0].bars[1][0]).toHaveLength(6);
  });
  it("one undo restores the measure", () => {
    copy(); st.cur.bar = 1; st.cur.beat = 0;
    paste(); undo();
    expect(st.song.tracks[0].bars[1][0]).toHaveLength(4);
  });
  it("the caret lands after the pasted content and the hint names the overflow", () => {
    st.cur.bar = 0; st.cur.beat = 0; copy();
    st.cur.bar = 1; st.cur.beat = 1;
    paste();
    expect([st.cur.bar, st.cur.beat]).toEqual([1, 3]);
    expect(st.hint).toMatch(/oltre/i);
  });
});

describe("paste over a selection replaces", () => {
  const two = () => songOf([[[[bt(4, "6/0"), bt(4, "5/0"), bt(4, "4/0"), bt(4, "3/0")]], [[bt(4, "1/1"), bt(4, "1/2"), bt(4, "1/3"), bt(4, "1/4")]]]]);
  beforeEach(() => reset(two()));
  it("clears the selected time, inserts at its start and leaves empty time", () => {
    copy();
    Object.assign(st.cur, { bar: 1, beat: 2 }); st.anchor = { bar: 1, beat: 1 };
    paste();
    const v = st.song.tracks[0].bars[1][0];
    expect(st.song.bars).toHaveLength(2);
    expect(v).toHaveLength(4);
    expect(v.map(b => b.notes[0]?.s)).toEqual([0, 5, undefined, 0]);
    expect(ticks(v)).toBe(80640);
    expect(st.anchor).toBeNull();
    expect([st.cur.bar, st.cur.beat]).toEqual([1, 2]);
  });
  it("is one undo record", () => {
    copy();
    Object.assign(st.cur, { bar: 1, beat: 2 }); st.anchor = { bar: 1, beat: 1 };
    const n = st.undo.length;
    paste();
    expect(st.undo.length).toBe(n + 1);
    undo();
    expect(st.song.tracks[0].bars[1][0].map(b => b.notes[0]?.f)).toEqual([1, 2, 3, 4]);
  });
  it("a structural block cannot be pasted into the selection and nothing changes", () => {
    selectStructural(); copyAll();
    Object.assign(st.cur, { bar: 1, beat: 2 }); st.anchor = { bar: 1, beat: 1 };
    const before = JSON.stringify(st.song);
    paste();
    expect(JSON.stringify(st.song)).toBe(before);
    expect(st.hint).toMatch(/strutturale/i);
  });
});

describe("deleting bars inside a repeat", () => {
  beforeEach(() => reset(demoSong()));
  it("deleteBar over half a repeat deletes the whole construct and says so", () => {
    Object.assign(st.cur, { bar: 6, beat: 0 });
    deleteBar();
    expect(st.song.bars).toHaveLength(12);
    expect(st.song.bars.some(b => b.repeatEnd)).toBe(false);
    expect(st.song.bars.some(b => b.repeatStart)).toBe(false);
    expect(st.song.tracks.every(t => t.bars.length === 12)).toBe(true);
    expect(st.hint).toMatch(/ripetizione/i);
  });
  it("a bar outside any repeat deletes alone", () => {
    Object.assign(st.cur, { bar: 2, beat: 0 });
    deleteBar();
    expect(st.song.bars).toHaveLength(15);
  });
  it("the whole construct comes back with one undo", () => {
    Object.assign(st.cur, { bar: 5, beat: 0 });
    deleteBar(); undo();
    expect(st.song.bars).toHaveLength(16);
    expect(st.song.bars[7].repeatEnd).toBe(2);
  });
});

describe("structural blocks in the editor", () => {
  const bars = (base: number) => [0, 1, 2, 3].map(i => [[bt(4, `6/${base + i}`), bt(4), bt(4), bt(4)]]);
  beforeEach(() => reset(songOf([bars(0), bars(10)])));
  it("copy of a structural measure then paste inserts a block after the caret measure in every track", () => {
    Object.assign(st.cur, { bar: 1, beat: 0 }); selectStructural(); copyAll();
    st.anchor = null; st.structural = null; Object.assign(st.cur, { bar: 2, beat: 0 });
    paste();
    expect(st.song.bars).toHaveLength(5);
    expect(st.song.tracks.map(t => t.bars.length)).toEqual([5, 5]);
    expect(st.song.tracks[1].bars[3][0][0].notes[0].f).toBe(11);
    expect(st.cur.bar).toBe(3);
  });
  it("pasteBlock is one undo record", () => {
    selectStructural(); copyAll(); st.anchor = null; st.structural = null;
    const n = st.undo.length;
    pasteBlock();
    expect(st.undo.length).toBe(n + 1);
    undo();
    expect(st.song.bars).toHaveLength(4);
  });
  it("duplicateMeasures copies the selected structural measures right after them", () => {
    Object.assign(st.cur, { bar: 1, beat: 0 }); selectStructural(1, 2);
    duplicateMeasures();
    expect(st.song.bars).toHaveLength(6);
    expect(st.song.tracks[0].bars[3][0][0].notes[0].f).toBe(1);
    expect(st.song.tracks[0].bars[4][0][0].notes[0].f).toBe(2);
    expect(st.song.tracks[0].bars[5][0][0].notes[0].f).toBe(3);
  });
  it("a block that would cross a section boundary is refused with a hint and nothing is copied", () => {
    st.song.bars[0].section = "Intro"; st.song.bars[2].section = "Strofa"; refresh(true);
    selectStructural(1, 3); copyAll();
    expect(st.clipboard).toBeNull();
    expect(st.hint).toMatch(/sezione/i);
    const before = st.song.bars.length;
    duplicateMeasures();
    expect(st.song.bars).toHaveLength(before);
  });
  it("copying inside a repeat expands to the whole repeat and says so", () => {
    reset(demoSong());
    selectStructural(5, 6); copyAll();
    expect(st.clipboard?.kind === "block" && st.clipboard.bars).toHaveLength(4);
    expect(st.hint).toMatch(/ripetizione/i);
  });
  it("pasting a block over a content selection is refused", () => {
    selectStructural(); copyAll();
    Object.assign(st.cur, { bar: 2, beat: 1 }); st.anchor = { bar: 2, beat: 0 }; st.structural = null;
    const before = JSON.stringify(st.song);
    paste();
    expect(JSON.stringify(st.song)).toBe(before);
  });
});

describe("swap sections", () => {
  beforeEach(() => reset(three()));
  const names = () => sections(snap).map(x => x.name);
  it("swapping sections 0 and 2 exchanges their bars in every track", () => {
    swapSections(0, 2);
    expect(names()).toEqual(["C", "B", "A"]);
    expect(st.song.tracks[0].bars[0][0][0].notes[0]).toMatchObject({ s: 4, f: 4 });
    expect(st.song.tracks[0].bars[4][0][0].notes[0]).toMatchObject({ s: 0, f: 0 });
  });
  it("every track follows, not only the current one", () => {
    reset((() => { const s = three(); s.tracks.push(structuredClone(s.tracks[0])); s.tracks[1].bars.forEach((c, i) => { c[0][0].notes[0].f = 20 + i; }); return s; })());
    swapSections(0, 2);
    expect(st.song.tracks[1].bars[0][0][0].notes[0].f).toBe(24);
    expect(st.song.tracks[1].bars[4][0][0].notes[0].f).toBe(20);
  });
  it("swapping two occurrences of one linked section is a no-op without an undo record", () => {
    addSection(0, 1);
    const before = JSON.stringify(st.song), n = st.undo.length;
    swapSections(0, 1);
    expect(JSON.stringify(st.song)).toBe(before);
    expect(st.undo.length).toBe(n);
  });
  it("each section keeps its own entry tempo", () => {
    st.song.bars[0].tempo = 100; st.song.bars[2].tempo = 140; refresh(true);
    swapSections(0, 1);
    expect(names()).toEqual(["B", "A", "C"]);
    expect(st.song.bars[0].tempo).toBe(140);
    expect(st.song.bars[2].tempo).toBe(100);
  });
  it("is one undo record and undo restores the order", () => {
    const n = st.undo.length;
    swapSections(0, 2);
    expect(st.undo.length).toBe(n + 1);
    undo();
    expect(names()).toEqual(["A", "B", "C"]);
  });
  it("a bad index changes nothing", () => {
    const n = st.undo.length;
    swapSections(0, 9); swapSections(1, 1);
    expect(st.undo.length).toBe(n);
    expect(names()).toEqual(["A", "B", "C"]);
  });
});

describe("frozen sections", () => {
  const rev = () => [JSON.stringify(st.song), st.undo.length, st.rev];
  beforeEach(() => { reset(three()); freezeSection(1); st.hint = ""; });
  const at = (bar: number) => Object.assign(st.cur, { bar, beat: 0, voice: 0 });
  it("direct entry in a frozen section is rejected and names the way out", () => {
    at(2);
    const before = rev();
    setFret(7, 5);
    expect(rev()).toEqual(before);
    expect(st.hint).toContain("B");
    expect(st.hint).toContain("Sblocca");
  });
  it("clear, delete beat, paste, marker edit and structural delete are rejected", () => {
    at(0); copy();
    at(2);
    const before = rev();
    const steps: [string, () => void][] = [["clearSelection", clearSelection], ["removeNote", removeNote], ["deleteBeats", deleteBeats], ["paste", paste], ["deleteBar", deleteBar]];
    for (const [name, run] of steps) { run(); expect([name, ...rev()]).toEqual([name, ...before]); }
    st.anchor = { bar: 2, beat: 0 }; st.cur.bar = 3; clearSelection(); st.anchor = null;
    st.anchor = { bar: 2, beat: 0 }; st.cur.bar = 3; repeatSelection(2); st.anchor = null;
    expect(rev()).toEqual(before);
  });
  it("an edit through a linked twin of a frozen section is rejected for every occurrence", () => {
    addSection(1, 2); addSection(1, 3);
    freezeSection(1);
    const list = sections(snap).filter(x => x.name === "B");
    expect(list).toHaveLength(3);
    at(list[1].from);
    const before = rev();
    setFret(9, 5);
    expect(rev()).toEqual(before);
    expect(st.hint).toContain("Sblocca");
  });
  it("move, swap, linked duplicate and delete occurrence still work", () => {
    moveSection(1, 0);
    expect(sections(snap).map(x => x.name)).toEqual(["B", "A", "C"]);
    swapSections(0, 2);
    expect(sections(snap).map(x => x.name)).toEqual(["C", "A", "B"]);
    addSection(2);
    expect(sections(snap).map(x => x.name)).toEqual(["C", "A", "B", "B"]);
    removeSection(3);
    expect(sections(snap).map(x => x.name)).toEqual(["C", "A", "B"]);
    expect(st.hint).not.toContain("Sblocca");
  });
  it("duplicate as variation gives an editable copy and the source stays frozen", () => {
    addSection(1, 2, true);
    const v = sections(snap)[2];
    expect(v.name).not.toBe("B");
    expect(st.song.bars[v.from].frozen).toBeUndefined();
    at(v.from); setFret(8, 5);
    expect(st.song.tracks[0].bars[v.from][0][0].notes.find(n => n.s === 5)?.f).toBe(8);
    at(2); const before = rev(); setFret(8, 5);
    expect(rev()).toEqual(before);
  });
  it("detach gives an editable definition, the source stays frozen", () => {
    addSection(1, 2);
    freezeSection(1);
    detachSection(2);
    const list = sections(snap), d = list[2];
    expect(st.song.bars[d.from].frozen).toBeUndefined();
    at(d.from); setFret(6, 5);
    expect(st.song.tracks[0].bars[d.from][0][0].notes.find(n => n.s === 5)?.f).toBe(6);
    expect(isFrozen(st.song, 2)).not.toBeNull();
  });
  it("freeze and unfreeze are one undo record each, and unfreeze works through another occurrence", () => {
    unfreezeSection(1);
    addSection(1, 2); addSection(1, 3);
    const n = st.undo.length;
    freezeSection(1);
    expect(st.undo.length).toBe(n + 1);
    expect(st.song.bars.filter(b => b.frozen)).toHaveLength(3);
    unfreezeSection(3);
    expect(st.undo.length).toBe(n + 2);
    expect(st.song.bars.some(b => b.frozen)).toBe(false);
    undo();
    expect(st.song.bars.filter(b => b.frozen)).toHaveLength(3);
  });
  it("editing only this occurrence is rejected before any question is asked", () => {
    addSection(1, 2); freezeSection(1);
    let asked = 0; onAsk(() => { asked++; });
    at(sections(snap)[2].from);
    setFret(9, 5);
    expect(asked).toBe(0);
    expect(st.hint).toContain("Sblocca");
  });
  it("unfreezing makes the section editable again", () => {
    unfreezeSection(1);
    at(2); setFret(4, 5);
    expect(st.song.tracks[0].bars[2][0][0].notes.find(n => n.s === 5)?.f).toBe(4);
  });
});

describe("editing through any linked occurrence", () => {
  const at = (bar: number) => Object.assign(st.cur, { bar, beat: 0, voice: 0 });
  const content = (bar: number) => JSON.stringify(plain([st.song.tracks[0].bars[bar], st.song.tracks[0].bars[bar + 1]]));
  beforeEach(() => { reset(three()); addSection(0, 1); addSection(0, 2); st.hint = ""; });
  it("an edit made in the 2nd occurrence updates the 1st and the 3rd", () => {
    expect(sections(snap).map(x => x.name)).toEqual(["A", "A", "A", "B", "C"]);
    at(2); setFret(9, 5);
    expect(st.song.tracks[0].bars[2][0][0].notes.some(n => n.f === 9)).toBe(true);
    expect(content(0)).toBe(content(2));
    expect(content(2)).toBe(content(4));
    expect(st.hint).toContain("altre 2 occorrenze");
  });
  it("an edit in the original updates the others", () => {
    at(0); setFret(7, 5);
    expect(content(0)).toBe(content(2));
    expect(content(2)).toBe(content(4));
    expect(st.song.tracks[0].bars[4][0][0].notes.some(n => n.f === 7)).toBe(true);
  });
  it("no question is asked for a non-original occurrence", () => {
    let asked = 0; onAsk(() => { asked++; });
    at(4); setFret(3, 5);
    expect(asked).toBe(0);
    expect(content(0)).toBe(content(4));
  });
  it("one undo record restores every occurrence", () => {
    const before = [content(0), content(2), content(4)], n = st.undo.length;
    at(2); setFret(9, 5);
    expect(st.undo.length).toBe(n + 1);
    undo();
    expect([content(0), content(2), content(4)]).toEqual(before);
  });
  it("the pre-edit indicator names the other occurrences", () => {
    at(2);
    expect(linkedImpact(snap, 2)).toMatchObject({ occurrences: 2, name: "A" });
  });
});

describe("edit only this occurrence", () => {
  const at = (bar: number, track = 0) => Object.assign(st.cur, { bar, beat: 0, voice: 0, track });
  const fret = (t: number, bar: number) => st.song.tracks[t].bars[bar][0][0].notes[0].f;
  const links = () => [0, 2, 4].map(i => st.song.bars[i].link);
  beforeEach(() => {
    const s = three();
    s.tracks.push(JSON.parse(JSON.stringify(s.tracks[0])));
    s.tracks[1].id = "t1"; s.tracks[0].id = "t0";
    reset(s);
    addSection(0, 1); addSection(0, 2);
    ensureIds(st.song); // come all'apertura di un file: l'identità esiste prima della prima modifica
    st.hint = "";
  });
  it("full mode detaches the occurrence and applies the edit in one undo record", () => {
    const n = st.undo.length, was = [fret(0, 0), fret(0, 4)];
    at(2);
    editOnlyHere("Prova", () => { st.song.tracks[0].bars[2][0][0].notes[0].f = 9; }, "full");
    expect(st.undo.length).toBe(n + 1);
    expect([fret(0, 0), fret(0, 4)]).toEqual(was);
    expect(fret(0, 2)).toBe(9);
    expect(st.song.bars[2].link).toBeUndefined();
    expect(st.song.bars[2].section).toBe("A 2");
    expect(st.song.bars[0].link).toBe(st.song.bars[4].link);
  });
  it("tracks mode keeps the structure linked and only the chosen track differs", () => {
    at(2, 1);
    editOnlyHere("Prova", () => { st.song.tracks[1].bars[2][0][0].notes[0].f = 8; }, "tracks");
    expect(links().every(l => l && l === st.song.bars[0].link)).toBe(true);
    expect(st.song.bars[2].apart).toEqual(["t1"]);
    expect([fret(1, 0), fret(1, 2), fret(1, 4)]).toEqual([0, 8, 0]);
    // l'altra traccia resta condivisa
    at(0, 0); edit("x", () => { st.song.tracks[0].bars[0][0][0].notes[0].f = 5; });
    expect(fret(0, 2)).toBe(5);
    expect(fret(0, 4)).toBe(5);
    // la traccia a parte non segue
    at(0, 1); edit("x", () => { st.song.tracks[1].bars[0][0][0].notes[0].f = 6; });
    expect([fret(1, 0), fret(1, 2), fret(1, 4)]).toEqual([6, 8, 6]);
  });
  it("detachTracks marks the occurrence and is one undo record", () => {
    const n = st.undo.length;
    detachTracks(2, [1]);
    expect(st.undo.length).toBe(n + 1);
    expect(st.song.bars[2].apart).toEqual(["t1"]);
    undo();
    expect(st.song.bars[2].apart).toBeUndefined();
  });
  it("a frozen definition rejects both modes with no mutation", () => {
    freezeSection(0); st.hint = "";
    const before = [JSON.stringify(st.song), st.undo.length, st.rev];
    at(2);
    editOnlyHere("Prova", () => { st.song.tracks[0].bars[2][0][0].notes[0].f = 9; }, "full");
    expect([JSON.stringify(st.song), st.undo.length, st.rev]).toEqual(before);
    expect(st.hint).toContain("Sblocca");
    st.hint = "";
    editOnlyHere("Prova", () => { st.song.tracks[1].bars[2][0][0].notes[0].f = 9; }, "tracks");
    expect([JSON.stringify(st.song), st.undo.length, st.rev]).toEqual(before);
    detachTracks(2, [1]);
    expect([JSON.stringify(st.song), st.undo.length, st.rev]).toEqual(before);
  });
  it("undo restores link and content in one step", () => {
    const before = JSON.stringify(st.song);
    at(2);
    editOnlyHere("Prova", () => { st.song.tracks[0].bars[2][0][0].notes[0].f = 9; }, "full");
    undo();
    expect(JSON.stringify(st.song)).toBe(before);
  });
  it("a failing compound leaves the song untouched", () => {
    const before = JSON.stringify(st.song), n = st.undo.length;
    at(2);
    expect(() => editOnlyHere("Prova", () => { st.song.tracks[0].bars[2][0][0].notes[0].f = 9; throw new Error("no"); }, "full")).not.toThrow();
    expect(JSON.stringify(st.song)).toBe(before);
    expect(st.undo.length).toBe(n);
  });
  it("on a section that is not linked it is an ordinary edit", () => {
    at(6);
    const n = st.undo.length;
    editOnlyHere("Prova", () => { st.song.tracks[0].bars[6][0][0].notes[0].f = 9; }, "full");
    expect(fret(0, 6)).toBe(9);
    expect(st.undo.length).toBe(n + 1);
    expect(st.song.bars[6].section).toBe("B");
  });
});

describe("undo restores selection and caret", () => {
  const four = () => [bt(4, "6/0"), bt(4, "5/1"), bt(4, "4/2"), bt(4, "3/3")];
  beforeEach(() => reset(songOf([[[four()], [four()], [four()]]])));
  it("undo restores the selection anchor and the caret", () => {
    st.anchor = { bar: 1, beat: 0 }; Object.assign(st.cur, { bar: 2, beat: 2 });
    const anchor = { ...st.anchor }, cur = { ...st.cur };
    clearSelection();
    expect(st.anchor).toBeNull();
    undo();
    expect(st.anchor).toEqual(anchor);
    expect(st.cur).toEqual(cur);
  });
  it("redo replays the stored result without reading the current selection", () => {
    st.anchor = { bar: 1, beat: 0 }; Object.assign(st.cur, { bar: 2, beat: 2 });
    clearSelection();
    const after = JSON.stringify(st.song), caret = { ...st.cur };
    undo();
    st.anchor = null; Object.assign(st.cur, { bar: 0, beat: 0 });
    redo();
    expect(JSON.stringify(st.song)).toBe(after);
    expect(st.cur).toEqual(caret);
    expect(st.anchor).toBeNull();
  });
  it("undo then redo then undo keeps the selection of the first undo", () => {
    st.anchor = { bar: 0, beat: 1 }; Object.assign(st.cur, { bar: 1, beat: 3 });
    const anchor = { ...st.anchor };
    clearSelection(); undo(); redo(); undo();
    expect(st.anchor).toEqual(anchor);
  });
  it("a rejected command leaves undo and redo untouched", () => {
    const s = three(); reset(s); freezeSection(1); st.hint = "";
    undo(); redo();
    const u = st.undo.length, r = st.redo.length, rv = st.rev;
    Object.assign(st.cur, { bar: 2, beat: 0 });
    setFret(7, 5);
    expect([st.undo.length, st.redo.length, st.rev]).toEqual([u, r, rv]);
  });
  const count = (run: () => void) => { const n = st.undo.length; run(); return st.undo.length - n; };
  it("clear, insert paste, block insert, swap and freeze are one undo record each", () => {
    st.anchor = { bar: 0, beat: 0 }; Object.assign(st.cur, { bar: 0, beat: 2 });
    expect(count(() => clearSelection())).toBe(1);
    st.anchor = null; Object.assign(st.cur, { bar: 1, beat: 0 }); copy();
    expect(count(() => paste())).toBe(1);
    Object.assign(st.cur, { bar: 1, beat: 0 }); selectStructural(1, 1); copyAll(); st.anchor = null; st.structural = null;
    expect(count(() => pasteBlock())).toBe(1);
    reset(three());
    expect(count(() => swapSections(0, 2))).toBe(1);
    expect(count(() => freezeSection(0))).toBe(1);
  });
});

describe("precountOf", () => {
  it("a song named like an object property has no precount", async () => {
    const { precountOf } = await import("./state");
    for (const name of ["__proto__", "constructor", "toString", "hasOwnProperty"]) expect(precountOf(name)).toBe(0);
  });
});
