import { describe, expect, it } from "vitest";
import { Track, newTrack } from "./model";
import { trackPaneHtml } from "./trackpane";

const labels = { both: "Both", staff: "Notation", tab: "Tablature" };
const guitar = (): Track => ({ ...newTrack("electric", "Lead", 2, "#fff"), capo: 3 });

describe("trackPaneHtml", () => {
  it("shows the instrument, strings, tuning, capo and sound of a fretted track", () => {
    const html = trackPaneHtml(guitar(), "both", ["both", "staff", "tab"], labels);
    expect(html).toContain("Lead");
    expect(html).toContain("<b>6</b>");
    expect(html).toContain("Mi4 Si3 Sol3 Re3 La2 Mi2");
    expect(html).toContain("<b>3</b>");
    expect(html).toContain("Chitarra elettrica");
    expect(html).toContain('data-cmd="trackSettings"');
  });
  it("a track without strings shows no tuning and no capo", () => {
    const html = trackPaneHtml(newTrack("keys", "Piano", 2, "#fff"), "staff", ["staff"], labels);
    expect(html).not.toContain("Tuning");
    expect(html).not.toContain("Capo");
    expect(html).toContain("piano");
  });
  it("no capo says none", () => {
    expect(trackPaneHtml(newTrack("electric", "G", 1, "#fff"), "both", ["both", "staff", "tab"], labels)).toContain("<b>none</b>");
  });
  it("marks the display that is on and disables the ones the track does not support", () => {
    const html = trackPaneHtml(newTrack("keys", "Piano", 2, "#fff"), "staff", ["staff"], labels);
    expect(html).toMatch(/data-cmd="showStaff" aria-pressed="true">/);
    expect(html).toMatch(/data-cmd="showTab" aria-pressed="false" disabled>/);
    expect(html).toMatch(/data-cmd="showBoth" aria-pressed="false" disabled>/);
  });
  it("says the display choice is personal", () => {
    expect(trackPaneHtml(guitar(), "both", ["both", "staff", "tab"], labels)).toContain("not saved in the composition");
  });
  it("escapes the name", () => {
    expect(trackPaneHtml({ ...guitar(), name: "<b>x</b>" }, "both", ["both"], labels)).not.toContain("<b>x</b>");
  });
  it("no track at all", () => {
    expect(trackPaneHtml(undefined, "both", [], labels)).toContain("No track");
  });
});
