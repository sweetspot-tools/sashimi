// Formato interinale per salvare e ripristinare una partitura anche con materiale provvisorio non valido.
// Non è il formato di file definitivo. Non ripara e non scarta nulla: un campo sconosciuto va sotto `extra`
// e torna al suo posto alla scrittura. Un numero non finito è scritto come {"$n":"Infinity"}, e così per -Infinity e NaN. Un razionale è scritto come {"$r":[n,d]}, i tipi non lo confondono con altri array.
import type { Result, Score } from "./types";

type Spec = { keys: string[]; array?: Record<string, string>; record?: Record<string, string>; recordOfRecordOfArray?: Record<string, string> };
const KINDS: Record<string, Spec> = {
  score: { keys: ["id", "tracks", "groups", "sections", "arrangement", "tempo", "markers", "profile", "revision"], array: { tracks: "track", groups: "group", sections: "section", arrangement: "instance", tempo: "tempo", markers: "gmarker" } },
  track: { keys: ["id", "name"] },
  group: { keys: ["id", "trackIds"] },
  tempo: { keys: ["id", "segment", "offset", "bpm", "transition"] },
  gmarker: { keys: ["id", "name", "position"] },
  section: { keys: ["id", "name", "state", "revision", "provenance", "segments", "content", "markers"], array: { markers: "smarker" }, record: { segments: "segment" }, recordOfRecordOfArray: { content: "voice" } },
  instance: { keys: ["id", "defId", "trackOverrides"], recordOfRecordOfArray: { trackOverrides: "voice" } },
  segment: { keys: ["measures", "anchors"], array: { measures: "measure", anchors: "anchor" } },
  measure: { keys: ["id", "ts", "kind", "declared", "repeatStart", "repeatEnd", "ending", "terminal"] },
  anchor: { keys: ["id", "syncId", "measureId", "offset"] },
  smarker: { keys: ["id", "offset", "name"] },
  voice: { keys: ["id", "beats"], array: { beats: "beat" } },
  beat: { keys: ["id", "len", "notes", "grace"], array: { notes: "note" } },
  note: { keys: ["id", "written", "concert", "string", "fret", "tie"] },
};
const isRat = (v: unknown): v is { n: number; d: number } => !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 2 && typeof (v as { n?: unknown }).n === "number" && typeof (v as { d?: unknown }).d === "number";
const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
class Bad extends Error {}

/** Valori generici: razionali etichettati e chiavi in ordine stabile. */
function encode(v: unknown): unknown {
  if (typeof v === "number" && !Number.isFinite(v)) return { $n: String(v) };
  if (isRat(v)) return { $r: [v.n, v.d] };
  if (Array.isArray(v)) return v.map(encode);
  if (plain(v)) return Object.fromEntries(Object.keys(v).sort().map(k => [k, encode(v[k])]));
  return v;
}
function decode(v: unknown): unknown {
  if (plain(v) && Object.keys(v).length === 1 && "$n" in v) {
    if (v.$n === "Infinity") return Infinity;
    if (v.$n === "-Infinity") return -Infinity;
    if (v.$n === "NaN") return NaN;
    throw new Bad("bad number");
  }
  if (plain(v) && Object.keys(v).length === 1 && "$r" in v) {
    const r = v.$r;
    if (!Array.isArray(r) || r.length !== 2 || typeof r[0] !== "number" || typeof r[1] !== "number" || !r[1]) throw new Bad("bad rational");
    return { n: r[0], d: r[1] };
  }
  if (Array.isArray(v)) return v.map(decode);
  if (plain(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decode(x)]));
  return v;
}

/** Scrittura: i campi di `extra` tornano al livello dell'oggetto. */
function out(v: unknown, kind: string): unknown {
  const spec = KINDS[kind];
  if (!plain(v)) return encode(v);
  const { extra, ...own } = v, flat: Record<string, unknown> = { ...(plain(extra) ? extra : {}), ...own };
  for (const [k, x] of Object.entries(own)) {
    if (spec.array?.[k] && Array.isArray(x)) flat[k] = x.map(e => out(e, spec.array![k]));
    else if (spec.record?.[k] && plain(x)) flat[k] = Object.fromEntries(Object.entries(x).map(([id, e]) => [id, out(e, spec.record![k])]));
    else if (spec.recordOfRecordOfArray?.[k] && plain(x)) flat[k] = Object.fromEntries(Object.entries(x).map(([a, row]) => [a, plain(row) ? Object.fromEntries(Object.entries(row).map(([b, list]) => [b, Array.isArray(list) ? list.map(e => out(e, spec.recordOfRecordOfArray![k])) : list])) : row]));
  }
  return encode(flat);
}

/** Lettura: i campi sconosciuti vanno in `extra`. Una forma sbagliata è un errore, mai una correzione. */
function into(v: unknown, kind: string, at: string): unknown {
  const spec = KINDS[kind];
  if (!plain(v)) throw new Bad(`${at} is not an object`);
  const known: Record<string, unknown> = {}, extra: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) (spec.keys.includes(k) ? known : extra)[k] = x;
  for (const [k, sub] of Object.entries(spec.array ?? {})) {
    if (known[k] === undefined && kind === "section") continue;
    if (!Array.isArray(known[k])) throw new Bad(`${at}.${k} is not a list`);
    known[k] = (known[k] as unknown[]).map((e, i) => into(e, sub, `${at}.${k}[${i}]`));
  }
  for (const [k, sub] of Object.entries(spec.record ?? {})) {
    if (!plain(known[k])) throw new Bad(`${at}.${k} is not a record`);
    known[k] = Object.fromEntries(Object.entries(known[k]).map(([id, e]) => [id, into(e, sub, `${at}.${k}.${id}`)]));
  }
  for (const [k, sub] of Object.entries(spec.recordOfRecordOfArray ?? {})) {
    if (known[k] === undefined && kind === "instance") continue;
    if (!plain(known[k])) throw new Bad(`${at}.${k} is not a record`);
    known[k] = Object.fromEntries(Object.entries(known[k] as Record<string, unknown>).map(([a, row]) => {
      if (!plain(row)) throw new Bad(`${at}.${k}.${a} is not a record`);
      return [a, Object.fromEntries(Object.entries(row).map(([b, list]) => {
        if (!Array.isArray(list)) throw new Bad(`${at}.${k}.${a}.${b} is not a list`);
        return [b, list.map((e, i) => into(e, sub, `${at}.${k}.${a}.${b}[${i}]`))];
      }))];
    }));
  }
  return Object.keys(extra).length ? { ...known, extra } : known;
}

export function toJson(s: Score): string { return JSON.stringify(out(s, "score")); }

export function fromJson(text: string): Result<Score> {
  try {
    const raw = decode(JSON.parse(text)), score = into(raw, "score", "score") as Score;
    if (typeof score.revision !== "number") throw new Bad("score.revision is not a number");
    return { ok: true, value: score };
  } catch (e) {
    return { ok: false, error: { code: e instanceof Bad ? "SNAPSHOT_INVALID" : "SNAPSHOT_UNREADABLE", message: (e as Error).message } };
  }
}
