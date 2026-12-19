import { describe, expect, it } from "vitest";
import { cmd, enabled } from "./commands";
import { st } from "./state";

describe("the print commands", () => {
  it("are available in the written view", () => {
    st.mode = "written";
    expect(enabled(cmd("printPreview"))).toBe(true);
    expect(enabled(cmd("pdf"))).toBe(true);
  });
  it("are off in the performance view, where the print settings cannot be edited", () => {
    st.mode = "performance";
    expect(enabled(cmd("printPreview"))).toBe(false);
    expect(enabled(cmd("pdf"))).toBe(false);
    st.mode = "written";
  });
});
