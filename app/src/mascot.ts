const ordinaryPoses = ["posa-1", "posa-2", "posa-3", "posa-4"];

/** La posa del giorno: Natale dal 22 al 28 dicembre, il venerdì quella stanca, altrimenti una a caso. */
export function mascotPose(date = new Date(), random = Math.random()): string {
  const day = date.getDate();
  if (date.getMonth() === 11 && day >= 22 && day <= 28) return "natale";
  if (date.getDay() === 5) return "venerdi";
  return ordinaryPoses[Math.floor(random * ordinaryPoses.length)];
}

/** Gatto bianco sul tema scuro, gatto nero sul chiaro: fanno contrasto con lo sfondo. */
export function mascotSet(theme: "auto" | "light" | "dark", systemDark: boolean): "bianco" | "nero" {
  return theme === "dark" || (theme === "auto" && systemDark) ? "bianco" : "nero";
}

const pose = mascotPose();
export const mascotSrc = (theme: "auto" | "light" | "dark") => `/mascot/${mascotSet(theme, matchMedia("(prefers-color-scheme: dark)").matches)}/${pose}.png`;
