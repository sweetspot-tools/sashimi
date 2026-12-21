// Il controllo di chiusura sa quale scheda ha una sessione su un formato esterno e come salvarla in formato nativo. Qui sta il collegamento
// con le schede e con il salvataggio; le decisioni sono in `closecheck.ts`.
import { setConsolidationHost } from "./closecheck";
import { directOf, switchTo } from "./docs";
import { exportSource } from "./experiments/exportSource";
import { runSave } from "./savefile";
import { st } from "./state";
import { afterSwap } from "./tabactions";
import { tabs } from "./docs";

export function installConsolidationHost(): void {
  setConsolidationHost({
    find: id => directOf(id, exportSource),
    saveAsScore: async id => {
      if (id !== tabs().active) { if (!switchTo(id)) return false; afterSwap(); }
      await runSave("saveAs");
      // è andata a buon fine se il documento ora sta in un file nativo; gli esperimenti non stanno nel file e restano da parte, come dice il salvataggio
      return st.file?.source?.format === "score";
    },
  });
}
