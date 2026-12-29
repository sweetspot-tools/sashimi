// La revisione dell'intero brano: le sole modifiche che può proporre sono spostamenti di sezioni, e ogni occorrenza toccata si mostra prima.
// Qui si trova ciò che uno spostamento tocca, lo si applica a un brano come fa l'editor (`assemble`) e si separa ciò che Sashimi non sa fare.
import { Song } from "../model";
import { Piece, assemble, sections } from "../sections";
import { OPERATIONS } from "./contract";
import { BarRange, Target } from "./scope";
import { Diagnostic, Op } from "./proposal";

type Move = Extract<Op, { op: "moveSection" }>;
export interface Occurrence { link?: string; name?: string; from: number; to: number }

/** Le occorrenze che uno spostamento riguarda: la sezione spostata e, se è collegata, ogni altra occorrenza della stessa definizione. */
export function affectedOccurrences(song: Song, op: Move): Occurrence[] {
  const list = sections(song), s = list[op.from];
  if (!s) return [];
  const same = s.link ? list.filter(x => x.link === s.link) : [s];
  return same.map(x => ({ ...(x.link ? { link: x.link } : {}), ...(x.name ? { name: x.name } : {}), from: x.from, to: x.to }));
}

/** Le sezioni come si confrontano fra due stati del brano: nome, collegamento e lunghezza, nell'ordine. */
export const structureShape = (song: Song): string => sections(song).map(s => `${s.name ?? ""}|${s.link ?? ""}|${s.to - s.from + 1}`).join(";");

/** Sposta le sezioni in `song`, una mossa dopo l'altra, come `moveSection` dell'editor: ogni mossa vede la disposizione lasciata dalla precedente. */
export function moveSections(song: Song, ops: Op[]): void {
  for (const op of ops) {
    if (op.op !== "moveSection") continue;
    const list: Piece[] = [...sections(song)];
    if (!list[op.from] || op.to < 0 || op.to > list.length) continue;
    const [x] = list.splice(op.from, 1), at = op.to > op.from ? op.to - 1 : op.to;
    if (at === op.from) continue;
    list.splice(at, 0, x);
    assemble(song, list);
  }
}

/** Il brano che le mosse producono. Il brano dato non cambia. */
export function applyStructure(base: Song, ops: Op[]): Song {
  const out = structuredClone(base);
  moveSections(out, ops);
  return out;
}

const MAX_NAME = 60;
/** Nella revisione dell'intero brano un'operazione che Sashimi non sa applicare non scarta la proposta: diventa una nota da discutere, e la spiegazione resta. */
export function splitUnsupported(raw: unknown): { raw: unknown; discussion: Diagnostic[] } {
  const r = raw as { candidates?: unknown } | null;
  if (!r || typeof r !== "object" || !Array.isArray(r.candidates)) return { raw, discussion: [] };
  const discussion: Diagnostic[] = [];
  const candidates = r.candidates.map((c, ci) => {
    const o = c as { ops?: unknown } | null;
    if (!o || typeof o !== "object" || !Array.isArray(o.ops)) return c;
    const keep: unknown[] = [];
    o.ops.forEach((op, i) => {
      const name = (op as { op?: unknown } | null)?.op;
      if (op && typeof op === "object" && typeof name === "string" && !(OPERATIONS as readonly string[]).includes(name)) {
        discussion.push({ op: i, code: "dependency", message: `«${name.slice(0, MAX_NAME)}» non è un'operazione che Sashimi sa applicare: resta una nota da discutere`, candidate: ci });
      } else keep.push(op);
    });
    return keep.length === o.ops.length ? c : { ...o, ops: keep };
  });
  return discussion.length ? { raw: { ...r, candidates }, discussion } : { raw, discussion };
}

/** Cosa si può modificare nella revisione dell'intero brano: nessuna battuta e nessuna traccia, solo l'ordine delle sezioni. */
export const NO_BARS: BarRange = { from: 0, to: -1 };
export const structureTarget = (): Target => ({ range: { ...NO_BARS }, tracks: [] });
