import { browserMicrophoneId, displayLabel, readMicrophoneChoice } from "../../src/shared/audio";
import { meterLevel } from "../../src/renderer/microphone";

/** How Chromium on macOS labels the same devices (with its "Default - " entry and USB ids). */
const CHROMIUM_INPUTS = [
  { deviceId: "default", label: "Default - MacBook Pro Microphone (Built-in)", kind: "audioinput" },
  { deviceId: "a1", label: "MacBook Pro Microphone (Built-in)", kind: "audioinput" },
  { deviceId: "b2", label: "Jabra Link 380 (0b0e:2481)", kind: "audioinput" },
  { deviceId: "c3", label: "Jabra Link 380 (0b0e:2481)", kind: "audiooutput" },
  { deviceId: "d4", label: "krisp microphone (Virtual)", kind: "audioinput" },
];

describe("browserMicrophoneId", () => {
  it("should find the browser's id for the picked microphone's name, skipping the Default entry and speakers", () => {
    expect(browserMicrophoneId(CHROMIUM_INPUTS, "Jabra Link 380")).toBe("b2");
    expect(browserMicrophoneId(CHROMIUM_INPUTS, "MacBook Pro Microphone")).toBe("a1");
    expect(browserMicrophoneId(CHROMIUM_INPUTS, "krisp microphone")).toBe("d4");
  });

  it("should give null when nothing was picked or the microphone isn't connected", () => {
    expect(browserMicrophoneId(CHROMIUM_INPUTS, null)).toBeNull();
    expect(browserMicrophoneId(CHROMIUM_INPUTS, "Brio 101")).toBeNull();
  });
});

describe("displayLabel", () => {
  it("should show the browser's microphone name the way the Mac shows it", () => {
    expect(displayLabel("Default - MacBook Pro Microphone (Built-in)")).toBe("MacBook Pro Microphone");
    expect(displayLabel("Jabra Link 380 (0b0e:2481)")).toBe("Jabra Link 380");
    expect(displayLabel("Brio 101")).toBe("Brio 101");
  });
});

describe("readMicrophoneChoice", () => {
  it("should read a saved choice, and treat missing or damaged values as the Mac's default", () => {
    expect(readMicrophoneChoice('{"uid":"u","name":"Jabra"}')).toEqual({ uid: "u", name: "Jabra" });
    expect(readMicrophoneChoice(null)).toBeNull();
    expect(readMicrophoneChoice("{not json")).toBeNull();
    expect(readMicrophoneChoice('{"uid":"","name":"x"}')).toBeNull();
  });
});

describe("meterLevel", () => {
  it("should be empty for silence, partly full for soft speech and full for loud sound", () => {
    expect(meterLevel(new Float32Array(512))).toBe(0);
    expect(meterLevel(new Float32Array(0))).toBe(0);
    expect(meterLevel(new Float32Array(512).fill(0.05))).toBeCloseTo(0.2);
    expect(meterLevel(new Float32Array(512).fill(0.9))).toBe(1);
  });
});
