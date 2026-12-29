// Accordi come oggetti con significato, non come testo: sigla letta e scritta, e candidati dedotti dalle note.
// Una sigla scritta dall'autore resta autorevole; un nome dedotto non si stampa né si esporta mai (Spec 010).

export interface Reason { code: string; detail?: Record<string, number | string | number[]> }
export interface Chord {
  root: number;
  quality: string;
  /** Gradi oltre la settima che l'accordo include: [9], [9, 11], [9, 13]. Valgono solo con una qualità di settima. */
  ext: number[];
  /** Note aggiunte e alterazioni: "add9", "b5", "#5", "b9", "#9", "#11", "b13". */
  alt: string[];
  bass?: number;
}
export interface ChordCandidate { chord: Chord; symbol: string; score: number; probable: boolean; rootless: boolean; reasons: Reason[] }

interface Quality { iv: number[]; sfx: string; core: number[] }
const QUALITIES: Record<string, Quality> = {
  maj: { iv: [0, 4, 7], sfx: "", core: [0, 4, 7] },
  min: { iv: [0, 3, 7], sfx: "m", core: [0, 3, 7] },
  dim: { iv: [0, 3, 6], sfx: "dim", core: [0, 3, 6] },
  aug: { iv: [0, 4, 8], sfx: "aug", core: [0, 4, 8] },
  sus2: { iv: [0, 2, 7], sfx: "sus2", core: [0, 2, 7] },
  sus4: { iv: [0, 5, 7], sfx: "sus4", core: [0, 5, 7] },
  "5": { iv: [0, 7], sfx: "5", core: [0, 7] },
  "6": { iv: [0, 4, 7, 9], sfx: "6", core: [0, 4, 7] },
  m6: { iv: [0, 3, 7, 9], sfx: "m6", core: [0, 3, 7] },
  "7": { iv: [0, 4, 7, 10], sfx: "7", core: [0, 4, 7] },
  maj7: { iv: [0, 4, 7, 11], sfx: "maj7", core: [0, 4, 7] },
  m7: { iv: [0, 3, 7, 10], sfx: "m7", core: [0, 3, 7] },
  dim7: { iv: [0, 3, 6, 9], sfx: "dim7", core: [0, 3, 6] },
  m7b5: { iv: [0, 3, 6, 10], sfx: "m7b5", core: [0, 3, 6] },
  mmaj7: { iv: [0, 3, 7, 11], sfx: "mMaj7", core: [0, 3, 7] },
};
/** Le qualità che con un'estensione diventano nona, undicesima o tredicesima. */
const WITH_EXT: Record<string, string> = { "7": "", maj7: "maj", m7: "m" };
const DEGREE_PC: Record<number, number> = { 9: 2, 11: 5, 13: 9 };
const ALT_ORDER = ["add9", "add11", "add13", "b5", "#5", "b9", "#9", "#11", "b13"];

const LETTERS = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const mod = (n: number) => ((n % 12) + 12) % 12;

function readRoot(s: string): { pc: number; rest: string } | null {
  const m = /^([A-G])([#♯b♭]?)/.exec(s);
  if (!m) return null;
  return { pc: mod(LETTER_PC[m[1]] + (m[2] === "#" || m[2] === "♯" ? 1 : m[2] === "b" || m[2] === "♭" ? -1 : 0)), rest: s.slice(m[0].length) };
}

const MINOR = "(?:m|min|-)", MAJOR = "(?:maj|Maj|M|Δ)";
const extOf = (n: string): number[] => (n === "7" ? [] : n === "9" ? [9] : n === "11" ? [9, 11] : [9, 13]);
const QUALITY_RULES: [RegExp, (m: RegExpExecArray) => { quality: string; ext: number[] }][] = [
  [new RegExp(`^${MAJOR}(7|9|11|13)`), m => ({ quality: "maj7", ext: extOf(m[1]) })],
  [new RegExp(`^${MINOR}${MAJOR}7`), () => ({ quality: "mmaj7", ext: [] })],
  [new RegExp(`^(?:${MINOR}7(?:b|♭)5|ø)`), () => ({ quality: "m7b5", ext: [] })],
  [new RegExp(`^${MINOR}(7|9|11|13)`), m => ({ quality: "m7", ext: extOf(m[1]) })],
  [new RegExp(`^${MINOR}6`), () => ({ quality: "m6", ext: [] })],
  [/^(?:dim|°)7/, () => ({ quality: "dim7", ext: [] })],
  [/^(?:dim|°)/, () => ({ quality: "dim", ext: [] })],
  [/^(?:aug|\+)(?!5)/, () => ({ quality: "aug", ext: [] })],
  [/^sus(2|4)/, m => ({ quality: `sus${m[1]}`, ext: [] })],
  [/^(7|9|11|13)/, m => ({ quality: "7", ext: extOf(m[1]) })],
  [/^6/, () => ({ quality: "6", ext: [] })],
  [/^5/, () => ({ quality: "5", ext: [] })],
  [new RegExp(`^${MINOR}`), () => ({ quality: "min", ext: [] })],
];
const MODIFIER_RULES: [RegExp, string][] = [
  [/^add9/, "add9"], [/^add11/, "add11"], [/^add13/, "add13"],
  [/^(?:b|♭)5/, "b5"], [/^(?:#|♯|\+)5/, "#5"], [/^(?:b|♭)9/, "b9"], [/^(?:#|♯)9/, "#9"], [/^(?:#|♯)11/, "#11"], [/^(?:b|♭)13/, "b13"],
];

/** Legge una sigla ("Em9", "Cmaj7", "D/F♯", "E5", "Bm7b5", "G7#9"). Ciò che non è una sigla dà `null`: non si indovina. */
export function parseChordSymbol(s: string): Chord | null {
  if (/\s/.test(s)) return null;
  const root = readRoot(s);
  if (!root) return null;
  let rest = root.rest, bass: number | undefined;
  const slash = rest.indexOf("/");
  if (slash >= 0) {
    const b = readRoot(rest.slice(slash + 1));
    if (!b || b.rest !== "") return null;
    bass = b.pc;
    rest = rest.slice(0, slash);
  }
  let found: { quality: string; ext: number[] } = { quality: "maj", ext: [] };
  for (const [re, make] of QUALITY_RULES) {
    const m = re.exec(rest);
    if (m) { found = make(m); rest = rest.slice(m[0].length); break; }
  }
  const alt: string[] = [];
  for (let progressed = rest.length > 0; progressed;) {
    progressed = false;
    for (const [re, token] of MODIFIER_RULES) {
      const m = re.exec(rest);
      if (m) { if (!alt.includes(token)) alt.push(token); rest = rest.slice(m[0].length); progressed = rest.length > 0; break; }
    }
  }
  if (rest !== "") return null;
  alt.sort((a, b) => ALT_ORDER.indexOf(a) - ALT_ORDER.indexOf(b));
  return { root: root.pc, quality: found.quality, ext: found.ext, alt, ...(bass !== undefined ? { bass } : {}) };
}

/** La sigla di un accordo. È quella che `parseChordSymbol` rilegge allo stesso accordo. */
export function chordSymbol(c: Chord): string {
  const q = QUALITIES[c.quality];
  let body = q.sfx;
  if (c.ext.length && c.quality in WITH_EXT) body = `${WITH_EXT[c.quality]}${Math.max(...c.ext)}`;
  const adds = c.alt.filter(a => a.startsWith("add")), alterations = c.alt.filter(a => !a.startsWith("add"));
  return `${LETTERS[mod(c.root)]}${body}${adds.join("")}${alterations.join("")}${c.bass !== undefined ? `/${LETTERS[mod(c.bass)]}` : ""}`;
}

/** Le classi di altezza dell'accordo, ordinate, con il basso scritto anche quando sta fuori dall'accordo. */
export function chordPitchClasses(c: Chord): number[] {
  const iv = new Set(QUALITIES[c.quality].iv);
  if (c.alt.includes("b5")) { iv.delete(7); iv.add(6); }
  if (c.alt.includes("#5")) { iv.delete(7); iv.add(8); }
  for (const d of c.ext) iv.add(d === 9 ? (c.alt.includes("b9") ? 1 : c.alt.includes("#9") ? 3 : 2) : d === 11 ? (c.alt.includes("#11") ? 6 : 5) : c.alt.includes("b13") ? 8 : 9);
  for (const a of c.alt) {
    if (a === "b9" && !c.ext.includes(9)) iv.add(1);
    if (a === "#9" && !c.ext.includes(9)) iv.add(3);
    if (a === "#11" && !c.ext.includes(11)) iv.add(6);
    if (a === "b13" && !c.ext.includes(13)) iv.add(8);
    if (a.startsWith("add")) iv.add(DEGREE_PC[Number(a.slice(3))]);
  }
  const out = new Set([...iv].map(i => mod(c.root + i)));
  if (c.bass !== undefined) out.add(mod(c.bass));
  return [...out].sort((a, b) => a - b);
}

// ---- candidati dedotti dalle note ----------------------------------------------------------------------------------------------

interface Template { quality: string; ext: number[]; alt: string[] }
const TEMPLATES: Template[] = [
  ...["maj", "min", "dim", "aug", "sus2", "sus4", "5", "6", "m6", "7", "maj7", "m7", "dim7", "m7b5", "mmaj7"].map(quality => ({ quality, ext: [], alt: [] })),
  { quality: "7", ext: [9], alt: [] }, { quality: "maj7", ext: [9], alt: [] }, { quality: "m7", ext: [9], alt: [] },
  { quality: "maj", ext: [], alt: ["add9"] }, { quality: "min", ext: [], alt: ["add9"] },
];
const LIGHT = 0.25; // sotto questo peso una nota di passaggio o di volta non fa cambiare nome all'accordo
const MARGIN = 0.12; // se il secondo nome è così vicino, il primo non è l'unico possibile

/** Dai pesi delle altezze al nome: i candidati sono ordinati, il migliore per primo. Meno di due altezze diverse non danno un accordo. */
export function chordCandidates(pcs: { pc: number; weight: number; bass: boolean }[]): ChordCandidate[] {
  const w = new Map<number, number>();
  let bassPc: number | undefined, bassW = -1;
  for (const p of pcs) {
    const k = mod(p.pc);
    w.set(k, (w.get(k) ?? 0) + p.weight);
  }
  for (const p of pcs) if (p.bass && (w.get(mod(p.pc)) ?? 0) > bassW) { bassPc = mod(p.pc); bassW = w.get(mod(p.pc))!; }
  if (w.size < 2) return [];
  const total = [...w.values()].reduce((a, b) => a + b, 0);
  const out: (ChordCandidate & { order: number })[] = [];
  for (let root = 0; root < 12; root++) {
    TEMPLATES.forEach((t, order) => {
      const base: Chord = { root, quality: t.quality, ext: t.ext, alt: t.alt };
      const members = new Set(chordPitchClasses(base));
      const q = QUALITIES[t.quality], hasPerfectFifth = members.has(mod(root + 7)) && t.quality !== "5";
      const missing = [...members].filter(m => !w.has(m));
      const rootless = !w.has(root);
      const fifth = mod(root + 7);
      const allowed = (m: number) => (m === fifth && hasPerfectFifth && members.size >= 3) || (rootless && m === root);
      if (missing.some(m => !allowed(m))) return;
      if (rootless && (members.size < 4 || members.size - missing.length < 3)) return;
      const present = [...members].filter(m => w.has(m));
      const core = new Set(q.core.map(i => mod(root + i)));
      let explained = 0, light = 0;
      for (const m of present) {
        const mw = w.get(m)!;
        if (!core.has(m) && mw <= LIGHT) light++; // un tono di colore con poco peso è un passaggio: non lo si fa pesare
        else explained += mw;
      }
      const extras = [...w.keys()].filter(k => !members.has(k));
      if (explained / total < 0.5) return;
      let score = explained / total - 0.12 * missing.filter(m => m === fifth).length - (rootless ? 0.35 : 0) - 0.15 * light;
      if (bassPc !== undefined) score += bassPc === root ? 0.15 : members.has(bassPc) ? 0.05 : -0.1;
      const chord: Chord = bassPc !== undefined && bassPc !== root && members.has(bassPc) ? { ...base, bass: bassPc } : base;
      const reasons: Reason[] = [];
      if (rootless) reasons.push({ code: "rootless", detail: { root } });
      if (chord.bass !== undefined) reasons.push({ code: "inversion", detail: { bass: chord.bass } });
      for (const m of missing) if (m !== root || !rootless) reasons.push({ code: "missing-member", detail: { pc: m } });
      for (const k of [...extras].sort((a, b) => a - b)) if (w.get(k)! <= LIGHT) reasons.push({ code: "non-chord-tone", detail: { pc: k } });
      out.push({ chord, symbol: chordSymbol(chord), score, probable: false, rootless, reasons, order });
    });
  }
  out.sort((a, b) => (Math.abs(b.score - a.score) > 1e-9 ? b.score - a.score : Number(a.rootless) - Number(b.rootless) || a.chord.root - b.chord.root || a.order - b.order));
  return out.map(({ order: _o, ...c }, i, all) => ({
    ...c,
    probable: c.rootless || c.reasons.some(r => r.code === "missing-member") || (i === 0 && all[1] !== undefined && c.score - all[1].score < MARGIN),
  }));
}
