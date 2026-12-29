// Le note creative: quella del progetto e quella del brano sono blocchi separati, ciascuno escludibile prima dell'invio.
import { Song } from "../model";

export interface ProjectRef { id: string; name: string; note?: string }
export interface NoteBlock { source: "project" | "song"; label: string; text: string; included: boolean }

/** Chi vince quando le indicazioni si contraddicono: la richiesta di adesso, poi la nota del brano, poi quella del progetto. */
export const PRIORITY: ["request", "song", "project"] = ["request", "song", "project"];

/**
 * I blocchi di nota per una richiesta. La nota del progetto è quella del progetto che ha aperto il brano; se il brano è stato aperto da solo
 * conta quella scelta a mano, e senza una scelta c'è solo la nota del brano. Una nota vuota non fa blocco. Un blocco escluso resta in elenco, segnato.
 */
export function noteBlocks(song: Pick<Song, "note" | "title">, opener: ProjectRef | null, chosen: ProjectRef | null, excluded: ReadonlySet<"project" | "song">): NoteBlock[] {
  const out: NoteBlock[] = [];
  const own = song.note?.trim();
  if (own) out.push({ source: "song", label: `Nota del brano «${song.title}»`, text: song.note!, included: !excluded.has("song") });
  const project = chosen ?? opener, text = project?.note?.trim();
  if (project && text) out.push({ source: "project", label: `Nota del progetto «${project.name}»`, text: project.note!, included: !excluded.has("project") });
  return out;
}
