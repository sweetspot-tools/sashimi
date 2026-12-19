// Canali e porte MIDI 1.0: ogni traccia ha il suo canale principale; un canale in prestito serve solo a una nota con
// un'espressione propria (curvatura, vibrato) mentre altre suonano insieme. Se i canali finiscono si dichiara la perdita:
// non si piega mai un canale intero che altre note condividono.
import type { PlanDiagnostic } from "./perfplan";
import type { Track } from "./model";

export type Diagnostic = PlanDiagnostic;
/** `ch` da 0 a 15; la batteria sta sul canale 9 di ogni porta. */
export interface ChannelSlot { port: number; ch: number }
export interface Allocation {
  /** Un canale per traccia, nello stesso ordine delle tracce. */
  primary: ChannelSlot[];
  /** Quante porte servono davvero. */
  ports: number;
  /** Un canale libero della porta della traccia per `[at, until)`, o nulla se non ce n'è (e la perdita è dichiarata). */
  borrow(track: number, at: number, until: number): ChannelSlot | null;
  /** Libera il canale da `at`, se era prenotato più a lungo. */
  release(slot: ChannelSlot, at: number): void;
  /** Le perdite note finora: crescono man mano che `borrow` fallisce. */
  losses: Diagnostic[];
}

const DRUM = 9;
const PITCHED = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];
const key = (s: ChannelSlot) => `${s.port}.${s.ch}`;

/**
 * La distribuzione è voluta: i canali accordati si dividono in parti uguali sulle porte che servono (al minimo), così
 * ogni porta conserva canali liberi per i prestiti. Le tracce in più, se le porte permesse non bastano, ne condividono uno.
 */
export function allocate(tracks: Track[], opts: { maxPorts: number }): Allocation {
  const maxPorts = Number.isFinite(opts.maxPorts) ? Math.max(1, Math.floor(opts.maxPorts)) : 1, losses: Diagnostic[] = [], primary: ChannelSlot[] = new Array(tracks.length);
  const pitched = tracks.map((t, i) => ({ t, i })).filter(x => x.t.kind !== "drums"), drums = tracks.map((t, i) => ({ t, i })).filter(x => x.t.kind === "drums");
  const cap = PITCHED.length * maxPorts, placed = Math.min(pitched.length, cap), pitchedPorts = Math.max(1, Math.min(maxPorts, Math.ceil(placed / PITCHED.length)));
  const slots: ChannelSlot[] = [];
  for (let port = 0, left = placed; port < pitchedPorts; port++) {
    const share = Math.ceil(left / (pitchedPorts - port));
    for (let c = 0; c < share; c++) slots.push({ port, ch: PITCHED[c] });
    left -= share;
  }
  pitched.forEach(({ i }, k) => {
    primary[i] = { ...slots[k % Math.max(1, slots.length)] };
    if (k >= placed) losses.push({ code: "midi.tracks.shared", scope: `track ${i + 1}`, material: true, text: `Track ${i + 1} shares a MIDI channel with another track: there are no free channels left.` });
  });
  drums.forEach(({ i }, k) => {
    primary[i] = { port: k % maxPorts, ch: DRUM };
    if (k >= maxPorts) losses.push({ code: "midi.drums.shared", scope: `track ${i + 1}`, material: true, text: `Percussion track ${i + 1} shares the percussion channel of another track: volume and pan are common.` });
  });
  const ports = Math.max(pitchedPorts, Math.min(maxPorts, drums.length), 1);
  const taken = new Set(primary.map(key)), booked = new Map<string, { from: number; until: number }[]>(), reported = new Set<number>();
  return {
    primary, ports, losses,
    borrow(track, at, until) {
      const home = primary[track];
      if (!home || tracks[track].kind === "drums") return null;
      const end = Math.max(until, at + 1);
      for (const ch of PITCHED) {
        const slot = { port: home.port, ch };
        if (taken.has(key(slot))) continue;
        const list = booked.get(key(slot)) ?? [];
        if (list.some(b => b.from < end && at < b.until)) continue;
        list.push({ from: at, until: end });
        booked.set(key(slot), list);
        return slot;
      }
      if (!reported.has(track)) {
        reported.add(track);
        losses.push({ code: "midi.channels.exhausted", scope: `track ${track + 1}`, material: true, text: `No free MIDI channel for the expression of track ${track + 1}: the note is played without it.` });
      }
      return null;
    },
    release(slot, at) {
      for (const b of booked.get(key(slot)) ?? []) if (b.from < at && at < b.until) b.until = at;
    },
  };
}
