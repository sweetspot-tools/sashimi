import { describe, expect, it } from "vitest";
import { mascotPose, mascotSet } from "./mascot";

describe("mascotPose", () => {
  const thursday = new Date(2026, 5, 11);
  it("sceglie una delle quattro posa ordinarie", () => {
    expect([0, 0.25, 0.5, 0.75].map(r => mascotPose(thursday, r))).toEqual(["posa-1", "posa-2", "posa-3", "posa-4"]);
  });
  it("il venerdì è stanco, dal 22 al 28 dicembre è Natale", () => {
    expect(mascotPose(new Date(2026, 5, 12), 0.3)).toBe("venerdi");
    expect(mascotPose(new Date(2026, 11, 24), 0.3)).toBe("natale");
    expect(mascotPose(new Date(2026, 11, 21), 0.3)).not.toBe("natale");
  });
});

describe("mascotSet", () => {
  it("bianco sullo scuro, nero sul chiaro, il sistema decide con auto", () => {
    expect(mascotSet("dark", false)).toBe("bianco");
    expect(mascotSet("light", true)).toBe("nero");
    expect(mascotSet("auto", true)).toBe("bianco");
    expect(mascotSet("auto", false)).toBe("nero");
  });
});
