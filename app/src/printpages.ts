// Le pagine di stampa: i sistemi della partitura disegnati fuori schermo alla scala di stampa e impaginati.
// Ogni pagina esce come SVG in punti (un'unità è un punto), che il programma nativo scrive in un PDF. Nessun DOM qui.
import type { Song } from "./model";
import { Ink } from "./ink";
import { type PrintSettings, pageBox, pageSize, paginate, printTracks } from "./printing";
import { breakSystems, display, drawMarks, drawStrip, voiceFocus } from "./render";
import { supportsOf } from "./workspace";

export interface PrintPage {
  svg: string; /** Larghezza e altezza in punti. */ w: number; h: number;
  /** Indici dei sistemi su questa pagina e dove cominciano, in unità di disegno dall'angolo del contenuto. */
  systems: number[]; tops: number[];
}
export interface PrintPlan {
  pages: PrintPage[]; tracks: { track: number; show: "both" | "staff" | "tab" }[]; systems: number;
  /** Larghezza della riga in unità di disegno e altezza di ogni sistema, senza lo spazio fra l'uno e l'altro. */
  width: number; heights: number[];
}

const MM = 72 / 25.4;
/** Punti per unità di disegno: la partitura a video è a 96 punti per pollice, la scala di stampa è tutta sua. */
const POINT = 0.75;
/** Spazio fra un sistema e il successivo, in unità di disegno. */
const GAP = 22;
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Ciò che serve a chi scrive e non va sulla carta: l'avviso di battuta sbagliata, il silenzio di riempimento e il lucchetto delle sezioni collegate. */
const WRITER_ONLY = ["over", "under", "gap", "chain"] as const;

/** Il blocco in testa: titolo e autore secondo le scelte, in unità di disegno. */
function head(song: Song, s: PrintSettings, width: number): { ink: Ink; height: number } {
  const ink = new Ink();
  if (s.header.title) ink.text("title", width / 2, 42, song.title, "middle");
  if (s.header.artist) ink.text("artist", width / 2, 64, song.artist, "middle");
  return { ink, height: s.header.artist ? 84 : s.header.title ? 58 : 0 };
}

/** Impagina la partitura per la stampa. Non guarda ciò che si vede a schermo: le tracce e come si mostrano le dicono le impostazioni. */
export function buildPrint(song: Song, settings: PrintSettings, active: number): PrintPlan {
  const tracks = printTracks(settings, active, song.tracks.length, i => supportsOf(song.tracks[i])), size = pageSize(settings), box = pageBox(settings);
  const W = r2(size.w * MM), H = r2(size.h * MM);
  if (!tracks.length || song.bars.length === 0) return { pages: [], tracks, systems: 0, width: 0, heights: [] };
  const k = POINT * settings.scale, width = Math.max(120, Math.floor(box.w * MM / k / 8) * 8);
  const shows = new Map(tracks.map(t => [song.tracks[t.track], t.show] as const));
  const keepOf = display.of, keepFocus = voiceFocus.v;
  display.of = tr => shows.get(tr) ?? tr.show;
  voiceFocus.v = null;
  try {
    const ids = tracks.map(t => t.track), systems = breakSystems(song, ids, width).map(({ from, cols }) => {
      const strips = ids.map((id, n) => drawStrip(song.tracks[id], cols, from, n === 0)), tops: number[] = [];
      let y = cols.marks + cols.endings;
      for (const p of strips) { tops.push(y); y += p.advance; }
      return { strips, tops, height: y, marks: drawMarks(cols, from, strips, tops).ink };
    });
    const top = head(song, settings, width), heights = systems.map(s => (s.height + GAP) * k);
    const groups = paginate(heights, box.h * MM, top.height * k);
    const pages = groups.map((list, n): PrintPage => {
      let y = n === 0 ? top.height : 0, body = n === 0 ? top.ink.toSvg(WRITER_ONLY) : "";
      const at: number[] = [];
      for (const i of list) {
        const s = systems[i];
        at.push(y);
        body += `<g transform="translate(0 ${r2(y)})">${s.marks.toSvg(WRITER_ONLY)}${s.strips.map((p, j) => `<g transform="translate(0 ${r2(s.tops[j])})">${p.ink.toSvg(WRITER_ONLY)}</g>`).join("")}</g>`;
        y += s.height + GAP;
      }
      const num = settings.header.pageNumbers ? `<text x="${r2(W / 2)}" y="${r2(H - Math.min(settings.margins.bottom, 20) * MM / 2)}" text-anchor="middle" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="9" fill="#241d2c">${n + 1} / ${groups.length}</text>` : "";
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#ffffff"/><g transform="translate(${r2(settings.margins.left * MM)} ${r2(settings.margins.top * MM)}) scale(${+k.toFixed(4)})">${body}</g>${num}</svg>`;
      return { svg, w: W, h: H, systems: list, tops: at };
    });
    return { pages, tracks, systems: systems.length, width, heights: systems.map(s => s.height) };
  } finally {
    display.of = keepOf;
    voiceFocus.v = keepFocus;
  }
}
