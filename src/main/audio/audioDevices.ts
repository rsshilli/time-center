import { execFile } from "node:child_process";
import { BrowserWindow, Menu, ipcMain, shell, type WebContents } from "electron";
import type { AudioDevice, AudioDevices } from "../../shared/audio";
import { IPC, type SystemSettingsPane } from "../../shared/ipc";

/** What the Audio settings need from the rest of the app. */
export interface AudioDeps {
  /** Runs the audio-devices helper (native/AudioDevices.swift) and answers with what it printed. */
  runHelper(args: string[]): Promise<string>;
}

/** The System Settings panes Time Center opens, by name; nothing else can be asked for. */
export const SYSTEM_SETTINGS_URLS: Record<SystemSettingsPane, string> = {
  sound: "x-apple.systempreferences:com.apple.Sound-Settings.extension",
  keyboard: "x-apple.systempreferences:com.apple.Keyboard-Settings.extension",
};

/**
 * Answers the Audio section of Settings and the mic buttons: lists the Mac's microphones (the default one is what
 * Mac Dictation and the call recorder hear), starts Mac Dictation, and opens the Mac's Sound or Keyboard settings.
 * @param deps The helper.
 */
export function registerAudioIpc(deps: AudioDeps): void {
  ipcMain.handle(IPC.getAudioDevices, () => audioDevices(deps));
  ipcMain.handle(IPC.startDictation, (event) => startMacDictation(event.sender));
  ipcMain.handle(IPC.openSystemSettings, (_event, pane: unknown) => openSystemSettings(pane));
}

/**
 * Lists the Mac's microphones.
 * @param deps The helper.
 * @returns What Settings shows.
 */
export async function audioDevices(deps: AudioDeps): Promise<AudioDevices> {
  return parseDeviceList(await deps.runHelper(["list"]));
}

/**
 * Starts Mac Dictation in the window that asked, the same as Edit → Start Dictation…: macOS listens on the Mac's
 * default microphone and types the words into the focused text box as they are spoken, until Esc or a click
 * elsewhere. The renderer focuses its text box first. AppKit's startDictation: is sent up the responder chain, so it
 * needs the window to be the key window.
 * @param sender The page that asked.
 */
export function startMacDictation(sender: WebContents): void {
  BrowserWindow.fromWebContents(sender)?.focus();
  sender.focus();
  Menu.sendActionToFirstResponder("startDictation:");
}

/**
 * Opens one of the Mac's System Settings panes.
 * @param pane "sound" (pick the microphone) or "keyboard" (turn on Dictation).
 */
export async function openSystemSettings(pane: unknown): Promise<void> {
  if (typeof pane !== "string" || !Object.hasOwn(SYSTEM_SETTINGS_URLS, pane)) {
    throw new Error("Not a settings page Time Center opens.");
  }
  await shell.openExternal(SYSTEM_SETTINGS_URLS[pane as SystemSettingsPane]);
}

/**
 * Reads the helper's `list` reply.
 * @param output What it printed.
 * @returns The microphones.
 */
export function parseDeviceList(output: string): AudioDevices {
  const value = parseHelperReply(output);
  return { inputs: readDevices(value.inputs) };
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
    throw new Error("Couldn't read the list of microphones.");
  }
  if (typeof value !== "object" || value === null) {
    throw new Error("Couldn't read the list of microphones.");
  }
  const reply = value as Record<string, unknown>;
  if (typeof reply.error === "string") {
    throw new Error(reply.error);
  }
  return reply;
}

/**
 * Keeps the well-formed devices from the list, sorted by name.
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
        reject(new Error(`Couldn't read the microphones: ${error.message}`));
        return;
      }
      resolve(stdout);
    });
  });
}
