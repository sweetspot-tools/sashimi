// Il catalogo delle scale dell'assistente. È versionato: un'analisi o un file che cita una versione diversa non si rimappa in silenzio.
export const CATALOG_VERSION = 1;

export interface ScaleDef { id: string; names: { it: string; en: string }; intervals: number[]; family: "major" | "minor" | "mode" | "pentatonic" | "blues" }

export const SCALES: readonly ScaleDef[] = [
  { id: "major", names: { it: "maggiore", en: "major" }, intervals: [0, 2, 4, 5, 7, 9, 11], family: "major" },
  { id: "minor-natural", names: { it: "minore naturale", en: "natural minor" }, intervals: [0, 2, 3, 5, 7, 8, 10], family: "minor" },
  { id: "minor-harmonic", names: { it: "minore armonica", en: "harmonic minor" }, intervals: [0, 2, 3, 5, 7, 8, 11], family: "minor" },
  { id: "minor-melodic", names: { it: "minore melodica", en: "melodic minor" }, intervals: [0, 2, 3, 5, 7, 9, 11], family: "minor" },
  { id: "dorian", names: { it: "dorica", en: "dorian" }, intervals: [0, 2, 3, 5, 7, 9, 10], family: "mode" },
  { id: "phrygian", names: { it: "frigia", en: "phrygian" }, intervals: [0, 1, 3, 5, 7, 8, 10], family: "mode" },
  { id: "lydian", names: { it: "lidia", en: "lydian" }, intervals: [0, 2, 4, 6, 7, 9, 11], family: "mode" },
  { id: "mixolydian", names: { it: "misolidia", en: "mixolydian" }, intervals: [0, 2, 4, 5, 7, 9, 10], family: "mode" },
  { id: "locrian", names: { it: "locria", en: "locrian" }, intervals: [0, 1, 3, 5, 6, 8, 10], family: "mode" },
  { id: "pentatonic-major", names: { it: "pentatonica maggiore", en: "major pentatonic" }, intervals: [0, 2, 4, 7, 9], family: "pentatonic" },
  { id: "pentatonic-minor", names: { it: "pentatonica minore", en: "minor pentatonic" }, intervals: [0, 3, 5, 7, 10], family: "pentatonic" },
  { id: "blues-minor", names: { it: "blues minore", en: "minor blues" }, intervals: [0, 3, 5, 6, 7, 10], family: "blues" },
  { id: "blues-major", names: { it: "blues maggiore", en: "major blues" }, intervals: [0, 2, 3, 4, 7, 9], family: "blues" },
];

export const scaleById = (id: string): ScaleDef | undefined => SCALES.find(s => s.id === id);

const pc = (n: number) => ((n % 12) + 12) % 12;

/** Le classi di altezza della scala, ordinate 0..11. Un id sconosciuto non dà nulla: non si indovina. */
export function scalePitchClasses(tonic: number, id: string): number[] {
  const s = scaleById(id);
  return s ? s.intervals.map(i => pc(tonic + i)).sort((a, b) => a - b) : [];
}

/* Quanti semitoni sotto la tonica sta la maggiore da cui la scala prende l'armatura: i modi la loro maggiore genitrice, le scale minori
   (e pentatonica e blues minori) la relativa maggiore, le maggiori se stesse. */
const PARENT_OFFSET: Record<string, number> = {
  major: 0, "pentatonic-major": 0, "blues-major": 0,
  "minor-natural": 3, "minor-harmonic": 3, "minor-melodic": 3, "pentatonic-minor": 3, "blues-minor": 3,
  dorian: -2, phrygian: -4, lydian: -5, mixolydian: -7, locrian: -11,
};

/** L'armatura (quinte, -7..7) compatibile con la scala. A parità di alterazioni vince il diesis: Fa♯ e non Sol♭. Un id sconosciuto lancia: chi chiama lo controlla con `scaleById`. */
export function compatibleKey(tonic: number, id: string): number {
  const off = PARENT_OFFSET[id];
  if (off === undefined) throw new RangeError(`scala sconosciuta: ${id}`);
  const fifths = (pc(tonic + off) * 7) % 12;
  return fifths > 6 ? fifths - 12 : fifths;
}
