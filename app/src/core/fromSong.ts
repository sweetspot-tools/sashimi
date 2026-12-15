// Adattatore: porta il brano del prototipo, una griglia di battute unica, nel modello della specifica 001.
import { Beat as SongBeat, Q, Song, barTicks, midiOf } from "../model";
import { blocks } from "../sections";
import { expandFlow } from "./flow";
import { makeIdGen, type Id } from "./ids";
import { ZERO, add, rat, type Length, type Rat } from "./rational";
import type { Beat, Measure, Score, SectionDef, SectionInstance, TempoEvent, Voice } from "./types";

const lengthOfBeat = (b: SongBeat): Length => ({ d: b.d, ...(b.dots ? { dots: b.dots } : {}), ...(b.tup ? { tup: b.tup } : {}) });

export function fromSong(song: Song, ids = makeIdGen("c")): Score {
  const tracks = song.tracks.map(t => ({ id: ids("t"), name: t.name }));
  const group = { id: ids("g"), trackIds: tracks.map(t => t.id) };
  const sections: SectionDef[] = [], arrangement: SectionInstance[] = [], tempo: TempoEvent[] = [], defs = new Map<string, SectionDef>();

  for (const block of blocks(song)) {
    // la prima occorrenza di un collegamento è la definizione, le altre aggiungono solo un'istanza
    const key = block.link ?? `@${block.from}`, known = defs.get(key);
    const inst: SectionInstance = { id: ids("i"), defId: known?.id ?? ids("s") };
    arrangement.push(inst);
    let at: Rat = ZERO;
    // posizione eseguita della prima passata di ogni battuta: un evento di tempo sta sull'asse eseguito, non su quello scritto
    const flow = expandFlow(song.bars.slice(block.from, block.to + 1).map((b, k): Measure => ({
      id: `b${k}` as Id, ts: [...b.ts], kind: "ordinary",
      ...(b.repeatStart ? { repeatStart: true } : {}), ...(b.repeatEnd ? { repeatEnd: b.repeatEnd } : {}), ...(b.ending ? { ending: [...b.ending] } : {}),
    }))), firstAt = new Map<number, Rat>();
    let run: Rat = ZERO;
    for (const o of flow.order) {
      if (!firstAt.has(o.index)) firstAt.set(o.index, run);
      const b = song.bars[block.from + o.index];
      run = add(run, rat(barTicks(b), 4 * Q));
    }
    const measures: Measure[] = [], content: SectionDef["content"] = Object.fromEntries(tracks.map(t => [t.id, {}]));
    for (let i = block.from; i <= block.to; i++) {
      const bar = song.bars[i];
      if (bar.tempo) tempo.push({ id: ids("e"), segment: arrangement.length - 1, offset: firstAt.get(i - block.from) ?? at, bpm: bar.tempo, transition: { kind: "step" } });
      at = add(at, rat(barTicks(bar), 4 * Q));
      if (known) continue;
      const m: Measure = { id: ids("m"), ts: [...bar.ts], kind: "ordinary" };
      if (bar.repeatStart) m.repeatStart = true;
      if (bar.repeatEnd) m.repeatEnd = bar.repeatEnd;
      if (bar.ending) m.ending = [...bar.ending];
      measures.push(m);
      song.tracks.forEach((t, k) => {
        content[tracks[k].id][m.id] = (t.bars[i] ?? []).map((v): Voice => ({
          id: ids("v"),
          beats: v.map((b): Beat => ({
            id: ids("b"), len: lengthOfBeat(b),
            notes: b.notes.map(n => { const p = midiOf(t, n); return { id: ids("n"), written: p, concert: p, string: n.s, fret: n.f, ...(n.tie ? { tie: true } : {}) }; }),
            ...(b.grace !== undefined ? { grace: { notated: "before" as const, performed: ZERO, fret: b.grace } } : {}),
          })),
        }));
      });
    }
    if (!known) {
      const def: SectionDef = { id: inst.defId, name: block.name ?? "", state: "editable", revision: 1, markers: [], segments: { [group.id]: { measures, anchors: [] } }, content };
      sections.push(def); defs.set(key, def);
    }
  }
  return { id: ids("sc"), tracks, groups: [group], sections, arrangement, tempo, markers: [], profile: { strict: false }, revision: 1 };
}
