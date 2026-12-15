import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat } from "../model";
import { SaveIo, resetSession, runSave } from "../savefile";
import { markSaved, refresh, resetExperiments, st } from "../state";
import { exportSource } from "./exportSource";
import commandsText from "../commands.ts?raw";
import { ensureIds } from "./ids";
import { createAlternative, createGroup } from "./lifecycle";
import { ex, runExperiment, workingSong } from "./store";

const cell = (f: number): Beat[][] => [[bt(4, `1/${f}`), bt(4), bt(4), bt(4)]];
const fret = (s: { tracks: { bars: Beat[][][] }[] }, bar: number) => s.tracks[0].bars[bar][0][0].notes[0].f;

beforeEach(() => {
  const s = songOf([Array.from({ length: 8 }, () => cell(0))]); ensureIds(s); s.title = "Prova";
  st.song = s; st.undo = []; st.redo = []; st.anchor = null; st.structural = null; st.hint = ""; st.file = null;
  resetExperiments(); resetSession(); refresh(true); markSaved();
  runExperiment("Crea", (o, e) => {
    const g = createGroup(e, o, { kind: "measures", fromBar: o.bars[2].id!, toBar: o.bars[4].id!, tracks: "all" });
    const r = createAlternative(g, o, g.groups[0].id);
    r.exp.groups[0].alternatives[0].changes = [{ op: "cell", bar: o.bars[3].id!, track: o.tracks[0].id, cell: cell(9) }];
    return { original: o, exp: r.exp }; // l'alternativa nuova è quella attiva
  });
});

describe("exportSource", () => {
  it("returns the Original while an alternative is active", () => {
    expect(ex.exp.groups[0].active).not.toBe("original");
    expect(exportSource()).toBe(ex.original);
  });
  it("has no alternative content although the working view differs", () => {
    expect(fret(workingSong(), 3)).toBe(9);
    expect(exportSource()).not.toEqual(workingSong());
    expect(fret(exportSource(), 3)).toBe(0);
  });
  it("is the working song itself when nothing is active", () => {
    runExperiment("Originale", (o, e) => ({ original: o, exp: { groups: e.groups.map(g => ({ ...g, active: "original" })) } }));
    expect(exportSource()).toBe(workingSong());
  });
});

describe("exports and save never read the working view", () => {
  const text = commandsText.split("\n");
  const forbidden = /workingSong|st\.song|S\.snap/;
  it("commands 'pdf', 'midi' and any later command with an id starting 'export' do not reference the working song", () => {
    const rows = text.filter(l => /id: "(pdf|midi|export\w*)"/.test(l));
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (const l of rows) expect(l).not.toMatch(forbidden);
  });
  it("saving with an alternative active writes the Original, not the working view", async () => {
    const written: string[] = [];
    const io: SaveIo = {
      choosePath: async () => "/m/new.score",
      save: async a => { written.push(a.current); return { path: a.path, fingerprint: "33".repeat(32), identity: "id" }; },
      report: () => {},
    };
    await runSave("saveAs", io);
    expect(written).toHaveLength(1);
    expect(JSON.parse(written[0]).tracks[0].bars[3][0][0].notes[0].f).toBe(0); // nella vista di lavoro sarebbe 9
  });
  it("after saving, experiments that the file cannot hold yet stay unsaved", async () => {
    const io: SaveIo = { choosePath: async () => "/m/new.score", save: async a => ({ path: a.path, fingerprint: "33".repeat(32), identity: "id" }), report: () => {} };
    expect(st.dirty).toBe(true);
    await runSave("saveAs", io);
    expect(st.dirty).toBe(true);
    expect(st.hint).toMatch(/esperiment/i);
  });
});
