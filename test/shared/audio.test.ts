import { displayLabel } from "../../src/shared/audio";
import { meterLevel } from "../../src/renderer/microphone";

describe("displayLabel", () => {
  it("should show the browser's microphone name the way the Mac shows it", () => {
    expect(displayLabel("Default - MacBook Pro Microphone (Built-in)")).toBe("MacBook Pro Microphone");
    expect(displayLabel("Jabra Link 380 (0b0e:2481)")).toBe("Jabra Link 380");
    expect(displayLabel("Brio 101")).toBe("Brio 101");
  });
});

describe("meterLevel", () => {
  it("should give 0 for silence or no samples, and fill up to 1 for loud speech", () => {
    expect(meterLevel(new Float32Array(0))).toBe(0);
    expect(meterLevel(new Float32Array(100))).toBe(0);
    expect(meterLevel(new Float32Array(100).fill(0.125))).toBeCloseTo(0.5);
    expect(meterLevel(new Float32Array(100).fill(0.9))).toBe(1);
  });
});
