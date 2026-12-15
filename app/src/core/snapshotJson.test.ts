import { describe, expect, it } from "vitest";
import { compile } from "./compile";
import { score1, beats } from "./fixtures";
import type { Id } from "./ids";
import { rat } from "./rational";
import { fromJson, toJson } from "./snapshotJson";
import type { Score } from "./types";

/** Materiale provvisorio non valido: misura sovrariempita, tempo irraggiungibile, sezione bloccata, anacrusi sola, nota incoerente. */
function messy(): Score {
  const s = score1(), def = s.sections[0], g = s.groups[0].id, t = s.tracks[0].id, ms = def.segments[g].measures;
  def.content[t][ms[0].id][0].beats.push(...beats({ d: 4 }));
  def.state = "frozen";
  ms[1].kind = "pickup"; ms[1].declared = rat(1, 4);
  s.tempo.push({ id: "e:lost" as Id, segment: 9, offset: rat(1, 3), bpm: 90, transition: { kind: "ramp", toBpm: 100 } });
  def.content[t][ms[1].id][0].beats[0].notes[0] = { id: "n:odd" as Id, written: 64, concert: 99, string: 0, fret: 3 };
  def.markers.push({ id: "k:1" as Id, offset: rat(1, 2), name: "M" });
  return s;
}

describe("interim snapshot", () => {
  it("an overfilled measure, an unreachable tempo event, a frozen section and a lone pickup round trip deep-equal", () => {
    const s = messy();
    expect(fromJson(toJson(s))).toEqual({ ok: true, value: s });
  });

  it("compile diagnostics are identical before and after the round trip", () => {
    const s = messy(), r = fromJson(toJson(s));
    if (!r.ok) throw new Error("unreadable");
    expect(compile(r.value).diagnostics).toEqual(compile(s).diagnostics);
    expect(compile(s).diagnostics.map(d => d.code)).toEqual(expect.arrayContaining(["MEASURE_OVERFILLED", "PICKUP_UNPAIRED"]));
  });

  it("a note with string/fret and concert pitch that disagree survives", () => {
    const r = fromJson(toJson(messy()));
    if (!r.ok) throw new Error("unreadable");
    const note = Object.values(r.value.sections[0].content)[0];
    expect(JSON.stringify(note)).toContain('"concert":99');
    expect(JSON.stringify(note)).toContain('"fret":3');
  });

  it("the text is stable: same score, same text, keys in order", () => {
    const s = messy();
    expect(toJson(s)).toBe(toJson(structuredClone(s)));
    expect(toJson(s).startsWith('{"arrangement"')).toBe(true);
  });

  it("unknown future fields are kept under extra and written back where they were", () => {
    const raw = JSON.parse(toJson(messy()));
    raw.future = { a: 1 };
    raw.sections[0].colour = "red";
    raw.sections[0].segments[Object.keys(raw.sections[0].segments)[0]].measures[0].swing = [3, 2];
    const text = JSON.stringify(raw), r = fromJson(text);
    if (!r.ok) throw new Error("unreadable");
    const v = r.value as unknown as { extra: unknown; sections: { extra: unknown }[] };
    expect(v.extra).toEqual({ future: { a: 1 } });
    expect(v.sections[0].extra).toEqual({ colour: "red" });
    expect(JSON.parse(toJson(r.value))).toEqual(raw);
  });

  it("truncated JSON returns an error and never a partial score", () => {
    expect(fromJson(toJson(messy()).slice(0, 40))).toMatchObject({ ok: false });
  });

  it("a wrong shape is an error, not a repair", () => {
    const raw = JSON.parse(toJson(messy()));
    raw.sections = "none";
    expect(fromJson(JSON.stringify(raw))).toMatchObject({ ok: false, error: { code: "SNAPSHOT_INVALID" } });
    expect(fromJson('{"$r":[1,0]}')).toMatchObject({ ok: false });
    expect(fromJson("[]")).toMatchObject({ ok: false });
  });

  it("rationals are written as pairs", () => {
    expect(toJson(messy())).toContain('"offset":{"$r":[1,3]}');
  });
  it("infinite and not-a-number values round trip", () => {
    const s = messy(), ms = s.sections[0].segments[s.groups[0].id].measures;
    ms[0].repeatEnd = Infinity; ms[1].repeatEnd = -Infinity;
    s.tempo.push({ id: "e:nan" as Id, segment: 0, offset: rat(0), bpm: NaN, transition: { kind: "step" } });
    const r = fromJson(toJson(s));
    expect(r).toEqual({ ok: true, value: s });
  });
});
