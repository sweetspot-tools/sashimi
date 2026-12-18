import { AlignJustify, Eye, FileText, Guitar, Headphones, ListMusic, MoveHorizontal, Music, PanelLeft, PanelTop, Pause, Repeat, Rows2, SkipBack, SkipForward, SlidersHorizontal, StepBack, StepForward, Volume2, VolumeX, ZoomIn, ZoomOut, createElement, type IconNode } from "lucide";

/** Un'icona Lucide come testo SVG, con la classe `shape` che usano già tutte le altre. */
export function lucide(icon: IconNode, extra = "") {
  const e = createElement(icon);
  e.setAttribute("class", `shape${extra ? ` ${extra}` : ""}`);
  e.setAttribute("aria-hidden", "true");
  return e.outerHTML;
}

/** Comandi che hanno un'icona Lucide al posto del tracciato disegnato a mano. */
export const LUCIDE: Record<string, IconNode> = { toStart: SkipBack, pause: Pause, toEnd: SkipForward, prevBar: StepBack, nextBar: StepForward, loop: Repeat, zoomIn: ZoomIn, zoomOut: ZoomOut,
  viewTrack: Guitar, viewScore: ListMusic, showStaff: Music, showBoth: Rows2, showTab: AlignJustify, layWide: MoveHorizontal, layPage: FileText, profSide: PanelLeft, profTop: PanelTop };
export const TRACK = { settings: SlidersHorizontal, visible: Eye, mute: Volume2, muted: VolumeX, solo: Headphones };
