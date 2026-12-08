import { Store } from "../../src/main/store/Store";
import { MICROPHONE_SETTING } from "../../src/shared/audio";
import { IPC } from "../../src/shared/ipc";

/** The handlers registered with the fake ipcMain, by channel. */
const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();

vi.mock("electron", () => ({
  ipcMain: { handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => handlers.set(channel, handler) },
}));

const { audioDevices, chooseMicrophone, parseDeviceList, registerAudioIpc } = await import("../../src/main/audio/audioDevices");

/** What `audio-devices list` really printed on Ryan's Mac (2026-12-08), trimmed to four devices. */
const REAL_LIST =
  '{"outputs":[{"name":"Jabra Link 380","uid":"AppleUSBAudioEngine:Unknown Manufacturer:Jabra Link 380:08C8C2F22536:1","isDefault":false},' +
  '{"isDefault":true,"name":"MacBook Pro Speakers","uid":"BuiltInSpeakerDevice"}],' +
  '"inputs":[{"isDefault":false,"uid":"AppleUSBAudioEngine:Unknown Manufacturer:Jabra Link 380:08C8C2F22536:2","name":"Jabra Link 380"},' +
  '{"name":"MacBook Pro Microphone","isDefault":true,"uid":"BuiltInMicrophoneDevice"}]}\n';

const JABRA_MIC = "AppleUSBAudioEngine:Unknown Manufacturer:Jabra Link 380:08C8C2F22536:2";

describe("parseDeviceList", () => {
  it("should read the microphones and speakers the helper really prints, sorted by name", () => {
    const list = parseDeviceList(REAL_LIST);
    expect(list.inputs).toEqual([
      { uid: JABRA_MIC, name: "Jabra Link 380", isDefault: false },
      { uid: "BuiltInMicrophoneDevice", name: "MacBook Pro Microphone", isDefault: true },
    ]);
    expect(list.outputs.map((output) => [output.name, output.isDefault])).toEqual([
      ["Jabra Link 380", false],
      ["MacBook Pro Speakers", true],
    ]);
  });

  it("should throw the helper's own error, and a plain one for output that isn't JSON", () => {
    expect(() => parseDeviceList('{"error":"That speaker isn\'t connected any more."}')).toThrow("isn't connected");
    expect(() => parseDeviceList("Segmentation fault")).toThrow("Couldn't read the list of sound devices.");
  });

  it("should drop entries without a uid or name", () => {
    expect(parseDeviceList('{"inputs":[{"name":"x"},{"uid":"u","name":"Mic"}],"outputs":"nope"}')).toEqual({
      inputs: [{ uid: "u", name: "Mic", isDefault: false }],
      outputs: [],
    });
  });
});

describe("chooseMicrophone", () => {
  let store: Store;
  const deps = () => ({ settings: store, runHelper: async () => REAL_LIST });

  beforeEach(() => {
    store = new Store(":memory:");
  });

  afterEach(() => {
    store.close();
  });

  it("should keep a connected microphone's uid and name, and clear it for the Mac's default", async () => {
    await chooseMicrophone(deps(), JABRA_MIC);
    expect(JSON.parse(store.getSetting(MICROPHONE_SETTING) ?? "")).toEqual({ uid: JABRA_MIC, name: "Jabra Link 380" });
    expect((await audioDevices(deps())).microphone).toEqual({ uid: JABRA_MIC, name: "Jabra Link 380" });
    await chooseMicrophone(deps(), "");
    expect(store.getSetting(MICROPHONE_SETTING)).toBeNull();
    expect((await audioDevices(deps())).microphone).toBeNull();
  });

  it("should refuse a microphone that isn't connected, or something that isn't a uid", async () => {
    await expect(chooseMicrophone(deps(), "gone")).rejects.toThrow("isn't connected");
    await expect(chooseMicrophone(deps(), 42)).rejects.toThrow("Pick a microphone.");
    expect(store.getSetting(MICROPHONE_SETTING)).toBeNull();
  });
});

describe("registerAudioIpc", () => {
  let store: Store;
  let calls: string[][];

  beforeEach(() => {
    handlers.clear();
    store = new Store(":memory:");
    calls = [];
    registerAudioIpc({
      settings: store,
      runHelper: async (args) => {
        calls.push(args);
        return args[0] === "set-output" ? '{"ok":true}' : REAL_LIST;
      },
    });
  });

  afterEach(() => {
    store.close();
  });

  it("should switch the speaker through the helper and answer with the new list", async () => {
    const answer = (await handlers.get(IPC.setSpeaker)?.({}, "BuiltInSpeakerDevice")) as { outputs: unknown[] };
    expect(calls).toEqual([["set-output", "BuiltInSpeakerDevice"], ["list"]]);
    expect(answer.outputs).toHaveLength(2);
  });

  it("should refuse an empty speaker without running the helper", async () => {
    await expect(Promise.resolve(handlers.get(IPC.setSpeaker)?.({}, ""))).rejects.toThrow("Pick a speaker.");
    expect(calls).toEqual([]);
  });

  it("should save the microphone and hand it to dictation", async () => {
    await handlers.get(IPC.setMicrophone)?.({}, JABRA_MIC);
    expect(await handlers.get(IPC.getMicrophone)?.({})).toEqual({ uid: JABRA_MIC, name: "Jabra Link 380" });
  });
});
