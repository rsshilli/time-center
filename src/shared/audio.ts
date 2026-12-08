/** A microphone the Mac knows. */
export interface AudioDevice {
  /** CoreAudio's unique id. */
  uid: string;
  name: string;
  /** Whether it is the Mac's current default (System Settings → Sound → Input). */
  isDefault: boolean;
}

/** What the Audio section of Settings shows. */
export interface AudioDevices {
  inputs: AudioDevice[];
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
