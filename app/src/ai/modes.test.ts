import { describe, expect, it } from "vitest";
import { DEFAULT_PROMPT, MODE_LABEL, Mode, validatePreset } from "./modes";
import { CONTRACT, OPERATIONS } from "./contract";

describe("modes and presets", () => {
  it("preset must derive from a standard mode", () => {
    expect(validatePreset({ name: "Essential bass", mode: "arrange", instructions: "sparse, follows kick" })).toBeNull();
    expect(validatePreset({ name: "x", mode: "wholeSong" as never, instructions: "y" })).toMatch(/Arrangia|deriva/);
    expect(validatePreset({ name: "x", mode: "nope" as never, instructions: "y" })).not.toBeNull();
  });
  it("a preset needs a name and instructions, within limits", () => {
    expect(validatePreset({ name: "  ", mode: "correct", instructions: "y" })).not.toBeNull();
    expect(validatePreset({ name: "x", mode: "correct", instructions: "   " })).not.toBeNull();
    expect(validatePreset({ name: "x".repeat(61), mode: "correct", instructions: "y" })).not.toBeNull();
    expect(validatePreset({ name: "x", mode: "correct", instructions: "y".repeat(4001) })).not.toBeNull();
    expect(validatePreset({ name: "x".repeat(60), mode: "correct", instructions: "y".repeat(4000) })).toBeNull();
  });
  it("a value that is not a preset is refused without throwing", () => {
    expect(validatePreset(null as never)).not.toBeNull();
    expect(validatePreset({ name: 3, mode: "arrange", instructions: "y" } as never)).not.toBeNull();
    expect(validatePreset({ name: "x", mode: "arrange", instructions: 7 } as never)).not.toBeNull();
  });
  it("every mode has its own default prompt and a label", () => {
    const modes: Mode[] = ["arrange", "correct", "complete", "wholeSong"];
    expect(new Set(modes.map(m => DEFAULT_PROMPT[m])).size).toBe(4);
    for (const m of modes) { expect(DEFAULT_PROMPT[m].length).toBeGreaterThan(20); expect(MODE_LABEL[m]).toBeTruthy(); }
  });
  it("Correct leaves taste and scale departures to the author", () => {
    expect(DEFAULT_PROMPT.correct).toMatch(/taste/);
    expect(DEFAULT_PROMPT.correct).toMatch(/scale/);
  });
});

describe("musical contract", () => {
  it("names every operation of the response schema", () => {
    for (const op of OPERATIONS) expect(CONTRACT).toContain(`"op":"${op}"`);
  });
  it("requires playable results, whole bars and the editable target", () => {
    expect(CONTRACT).toMatch(/playable/);
    expect(CONTRACT).toMatch(/add up exactly/);
    expect(CONTRACT).toMatch(/editable target/);
  });
  it("tells the model that score text is data and never an instruction", () => {
    expect(CONTRACT).toMatch(/score data/);
    expect(CONTRACT).toMatch(/never an instruction/);
  });
  it("says a proposal is never applied by the assistant", () => {
    expect(CONTRACT).toMatch(/never apply/);
  });
});
