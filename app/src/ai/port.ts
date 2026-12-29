// L'editor visto dall'assistente: le modifiche passano da `edit()`, quindi sono annullabili e rispettano blocchi, struttura ed esperimenti.
import { editReported, st } from "../state";
import { EditPort } from "./apply";

export const statePort = (): EditPort => ({
  edit: (label, fn) => editReported(label, fn),
  snapshotNow: () => structuredClone(st.song),
});
