/** A microphone or speaker the Mac knows. */
export interface AudioDevice {
  /** CoreAudio's unique id; for a microphone, also what the call recorder is told to use. */
  uid: string;
  name: string;
  /** Whether it is the Mac's current default (System Settings → Sound). */
  isDefault: boolean;
}

/** The microphone picked in Settings; null means "whatever the Mac's default is". */
export interface MicrophoneChoice {
  uid: string;
  name: string;
}

/** What the Audio section of Settings shows. */
export interface AudioDevices {
  inputs: AudioDevice[];
  outputs: AudioDevice[];
  microphone: MicrophoneChoice | null;
}

/** The setting holding the picked microphone as JSON. */
export const MICROPHONE_SETTING = "audio.microphone";

/** One of the browser's audio inputs, as `navigator.mediaDevices.enumerateDevices()` lists it. */
export interface BrowserAudioInput {
  deviceId: string;
  label: string;
  kind: string;
}

/**
 * Finds the browser's id for the microphone picked in Settings. Chromium names devices like CoreAudio does, with
 * extras: "Default - MacBook Pro Microphone (Built-in)" or "Jabra Link 380 (0b0e:2481)".
 * @param inputs The browser's devices.
 * @param name The picked microphone's CoreAudio name.
 * @returns Its browser id, or null when it isn't connected (or nothing was picked).
 */
export function browserMicrophoneId(inputs: BrowserAudioInput[], name: string | null): string | null {
  if (!name) {
    return null;
  }
  const wanted = name.trim().toLowerCase();
  const match = inputs.find(
    (input) =>
      input.kind === "audioinput" &&
      input.deviceId !== "default" &&
      input.deviceId !== "communications" &&
      plainLabel(input.label) === wanted,
  );
  return match?.deviceId ?? null;
}

/**
 * Strips Chromium's "Default - " prefix and the trailing "(…)" it adds to a device name, for comparing.
 * @param label The browser's label.
 * @returns The bare name, lower-cased.
 */
function plainLabel(label: string): string {
  return displayLabel(label).toLowerCase();
}

/**
 * Strips Chromium's "Default - " prefix and the trailing "(…)" it adds to a device name, for showing.
 * @param label The browser's label, e.g. "Default - MacBook Pro Microphone (Built-in)".
 * @returns The name as the Mac shows it, e.g. "MacBook Pro Microphone".
 */
export function displayLabel(label: string): string {
  return label
    .replace(/^(Default|Communications) - /, "")
    .replace(/\s*\([^()]*\)\s*$/, "")
    .trim();
}

/**
 * Reads the stored microphone choice.
 * @param stored The setting's value.
 * @returns The choice, or null for the Mac's default (also when the value is damaged).
 */
export function readMicrophoneChoice(stored: string | null): MicrophoneChoice | null {
  if (!stored) {
    return null;
  }
  try {
    const value = JSON.parse(stored) as Partial<MicrophoneChoice>;
    if (typeof value.uid === "string" && value.uid !== "" && typeof value.name === "string") {
      return { uid: value.uid, name: value.name };
    }
  } catch {
    // A damaged value falls back to the Mac's default.
  }
  return null;
}
