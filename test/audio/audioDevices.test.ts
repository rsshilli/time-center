import { IPC } from "../../src/shared/ipc";

/** The handlers registered with the fake ipcMain, by channel. */
const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
/** What the fake Electron was asked to do, in order. */
const electronCalls: string[] = [];

vi.mock("electron", () => ({
  ipcMain: { handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => handlers.set(channel, handler) },
  BrowserWindow: { fromWebContents: () => ({ focus: () => electronCalls.push("window.focus") }) },
  Menu: { sendActionToFirstResponder: (action: string) => electronCalls.push(`action:${action}`) },
  shell: { openExternal: async (url: string) => electronCalls.push(`open:${url}`) },
}));

const { SYSTEM_SETTINGS_URLS, audioDevices, parseDeviceList, registerAudioIpc } = await import("../../src/main/audio/audioDevices");

/** What `audio-devices list` really printed on Ryan's Mac (2026-12-08), trimmed to two microphones. */
const REAL_LIST =
  '{"inputs":[{"isDefault":false,"uid":"AppleUSBAudioEngine:Unknown Manufacturer:Jabra Link 380:08C8C2F22536:2","name":"Jabra Link 380"},' +
  '{"name":"MacBook Pro Microphone","uid":"BuiltInMicrophoneDevice","isDefault":true}]}\n';

const JABRA_MIC = "AppleUSBAudioEngine:Unknown Manufacturer:Jabra Link 380:08C8C2F22536:2";

describe("parseDeviceList", () => {
  it("should read the microphones the helper really prints, sorted by name, with the Mac's default marked", () => {
    expect(parseDeviceList(REAL_LIST).inputs).toEqual([
      { uid: JABRA_MIC, name: "Jabra Link 380", isDefault: false },
      { uid: "BuiltInMicrophoneDevice", name: "MacBook Pro Microphone", isDefault: true },
    ]);
  });

  it("should throw the helper's own error, and a plain one for output that isn't JSON", () => {
    expect(() => parseDeviceList('{"error":"usage: audio-devices list"}')).toThrow("usage");
    expect(() => parseDeviceList("Segmentation fault")).toThrow("Couldn't read the list of microphones.");
  });

  it("should drop entries without a uid or name", () => {
    expect(parseDeviceList('{"inputs":[{"name":"x"},{"uid":"u","name":"Mic"}]}')).toEqual({
      inputs: [{ uid: "u", name: "Mic", isDefault: false }],
    });
  });
});

describe("registerAudioIpc", () => {
  let helperCalls: string[][];

  beforeEach(() => {
    handlers.clear();
    electronCalls.length = 0;
    helperCalls = [];
    registerAudioIpc({
      runHelper: async (args) => {
        helperCalls.push(args);
        return REAL_LIST;
      },
    });
  });

  it("should list the microphones through the helper", async () => {
    const answer = (await handlers.get(IPC.getAudioDevices)?.({})) as Awaited<ReturnType<typeof audioDevices>>;
    expect(helperCalls).toEqual([["list"]]);
    expect(answer.inputs.find((input) => input.isDefault)?.name).toBe("MacBook Pro Microphone");
  });

  it("should focus the asking window, then send AppKit's startDictation: action", async () => {
    const sender = { focus: () => electronCalls.push("page.focus") };
    await handlers.get(IPC.startDictation)?.({ sender });
    expect(electronCalls).toEqual(["window.focus", "page.focus", "action:startDictation:"]);
  });

  it("should open only the Sound and Keyboard settings panes", async () => {
    await handlers.get(IPC.openSystemSettings)?.({}, "sound");
    await handlers.get(IPC.openSystemSettings)?.({}, "keyboard");
    expect(electronCalls).toEqual([`open:${SYSTEM_SETTINGS_URLS.sound}`, `open:${SYSTEM_SETTINGS_URLS.keyboard}`]);
    await expect(Promise.resolve(handlers.get(IPC.openSystemSettings)?.({}, "file:///etc/passwd"))).rejects.toThrow("Not a settings page");
    await expect(Promise.resolve(handlers.get(IPC.openSystemSettings)?.({}, "toString"))).rejects.toThrow("Not a settings page");
    expect(electronCalls).toHaveLength(2);
  });
});
