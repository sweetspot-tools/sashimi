// Ciò che esce dal brano (file, esportazioni) è sempre l'Originale: un'alternativa attiva è una vista di lavoro, non il documento.
// Gli identificatori delle battute si tolgono negli adattatori di formato, non qui.
import type { Song } from "../model";
import { originalNow } from "./store";

export const exportSource = (): Song => originalNow();
