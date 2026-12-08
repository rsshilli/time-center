import { execFile } from "node:child_process";
import { ipcMain } from "electron";
import { MICROPHONE_SETTING, readMicrophoneChoice, type AudioDevice, type AudioDevices, type MicrophoneChoice } from "../../shared/audio";
import { IPC } from "../../shared/ipc";

/** Where settings are kept. */
interface Settings {
  getSetting(key: string): string | null;
  setSetting(key: string, value: string | null): void;
}

/** What the Audio settings need from the rest of the app. */
export interface AudioDeps {
  settings: Settings;
  /** Runs the audio-devices helper (native/AudioDevices.swift) and answers with what it printed. */
  runHelper(args: string[]): Promise<string>;
}

/**
 * Answers the Audio section of Settings: lists microphones and speakers, keeps the picked microphone, and
 * switches the Mac's speaker.
 * @param deps The settings store and the helper.
 */
export function registerAudioIpc(deps: AudioDeps): void {
  ipcMain.handle(IPC.getAudioDevices, () => audioDevices(deps));
  ipcMain.handle(IPC.getMicrophone, () => readMicrophoneChoice(deps.settings.getSetting(MICROPHONE_SETTING)));
  ipcMain.handle(IPC.setMicrophone, async (_event, uid: unknown) => {
    await chooseMicrophone(deps, uid);
    return audioDevices(deps);
  });
  ipcMain.handle(IPC.setSpeaker, async (_event, uid: unknown) => {
    if (typeof uid !== "string" || uid === "") {
      throw new Error("Pick a speaker.");
    }
    parseHelperReply(await deps.runHelper(["set-output", uid]));
    return audioDevices(deps);
  });
}

/**
 * Lists the devices with the picked microphone.
 * @param deps The settings store and the helper.
 * @returns What Settings shows.
 */
export async function audioDevices(deps: AudioDeps): Promise<AudioDevices> {
  const listed = parseDeviceList(await deps.runHelper(["list"]));
  return { ...listed, microphone: readMicrophoneChoice(deps.settings.getSetting(MICROPHONE_SETTING)) };
}

/**
 * Keeps the microphone picked in Settings, or goes back to the Mac's default.
 * @param deps The settings store and the helper.
 * @param uid The microphone's uid, or "" / null for the Mac's default.
 */
export async function chooseMicrophone(deps: AudioDeps, uid: unknown): Promise<void> {
  if (uid === null || uid === "") {
    deps.settings.setSetting(MICROPHONE_SETTING, null);
    return;
  }
  if (typeof uid !== "string") {
    throw new Error("Pick a microphone.");
  }
  const device = parseDeviceList(await deps.runHelper(["list"])).inputs.find((input) => input.uid === uid);
  if (!device) {
    throw new Error("That microphone isn't connected any more.");
  }
  const choice: MicrophoneChoice = { uid: device.uid, name: device.name };
  deps.settings.setSetting(MICROPHONE_SETTING, JSON.stringify(choice));
}

/**
 * Reads one JSON reply from the helper, turning its {"error":…} into a thrown error.
 * @param output What it printed.
 * @returns The reply.
 */
function parseHelperReply(output: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(output.trim().split("\n").pop() ?? "");
  } catch {
    throw new Error("Couldn't read the list of sound devices.");
  }
  if (typeof value !== "object" || value === null) {
    throw new Error("Couldn't read the list of sound devices.");
  }
  const reply = value as Record<string, unknown>;
  if (typeof reply.error === "string") {
    throw new Error(reply.error);
  }
  return reply;
}

/**
 * Reads the helper's `list` reply.
 * @param output What it printed.
 * @returns The microphones and speakers.
 */
export function parseDeviceList(output: string): { inputs: AudioDevice[]; outputs: AudioDevice[] } {
  const value = parseHelperReply(output);
  return { inputs: readDevices(value.inputs), outputs: readDevices(value.outputs) };
}

/**
 * Keeps the well-formed devices from one side of the list, sorted by name.
 * @param value The helper's array.
 * @returns The devices.
 */
function readDevices(value: unknown): AudioDevice[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
    .filter((item) => typeof item.uid === "string" && typeof item.name === "string")
    .map((item) => ({ uid: item.uid as string, name: item.name as string, isDefault: item.isDefault === true }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Runs the compiled audio-devices helper.
 * @param binaryPath Where it is.
 * @param args What to ask it.
 * @returns What it printed; its error reply too, so the caller can show the reason.
 */
export function runAudioHelper(binaryPath: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(binaryPath, args, { timeout: 10_000 }, (error, stdout) => {
      if (error && !stdout.includes("\"error\"")) {
        reject(new Error(`Couldn't read the sound devices: ${error.message}`));
        return;
      }
      resolve(stdout);
    });
  });
}
