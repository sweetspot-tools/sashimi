import { Player } from "./audio";
import { st } from "./state";
export const player = new Player(() => st.song);
