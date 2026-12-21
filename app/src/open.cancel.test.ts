import { describe, expect, it } from "vitest";
import { wasCancelled } from "./open";

describe("an open that was cancelled", () => {
  it("is recognised by the core's own word, and nothing else", () => {
    expect(wasCancelled("Annullato.")).toBe(true);
    expect(wasCancelled(" Annullato.\n")).toBe(true);
    expect(wasCancelled(new Error("Annullato."))).toBe(false);
    expect(wasCancelled("Il file è troppo grande per essere una tablatura.")).toBe(false);
    expect(wasCancelled("Annullato. Il file precedente non è stato toccato.")).toBe(false);
    expect(wasCancelled(undefined)).toBe(false);
  });
});
