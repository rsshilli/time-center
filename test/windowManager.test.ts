import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const made: FakeWindow[] = [];

/** A stand-in for Electron's window, recording what was asked of it. */
class FakeWindow {
  calls: string[] = [];
  destroyed = false;
  handlers = new Map<string, () => void>();
  maximized = false;
  fullScreen: boolean;
  normalBounds = { x: 40, y: 60, width: 1200, height: 900 };
  webContents = {
    setWindowOpenHandler: () => {},
    on: () => {},
    executeJavaScript: async (code: string) => {
      this.calls.push(code);
    },
  };

  constructor(readonly options: Record<string, unknown>) {
    this.fullScreen = options.fullscreen === true;
    made.push(this);
  }

  /** Records a load. */
  async loadFile(_file: string, options: { hash: string }): Promise<void> {
    this.calls.push(`load ${options.hash}`);
  }

  /** Records a load from the dev server. */
  async loadURL(url: string): Promise<void> {
    this.calls.push(`load ${url.split("#")[1]}`);
  }

  /** Records showing. */
  show(): void {
    this.calls.push("show");
  }

  /** Records focusing. */
  focus(): void {
    this.calls.push("focus");
  }

  /** Records maximizing. */
  maximize(): void {
    this.calls.push("maximize");
    this.maximized = true;
  }

  /** Whether it is maximized. */
  isMaximized(): boolean {
    return this.maximized;
  }

  /** Whether it is full screen. */
  isFullScreen(): boolean {
    return this.fullScreen;
  }

  /** Its un-maximized size and place. */
  getNormalBounds(): { x: number; y: number; width: number; height: number } {
    return this.normalBounds;
  }

  /** Whether it was closed. */
  isDestroyed(): boolean {
    return this.destroyed;
  }

  /** Keeps a window event's handler so a test can fire it. */
  on(event: string, handler: () => void): void {
    this.handlers.set(event, handler);
  }
}

vi.mock("electron", () => ({
  BrowserWindow: FakeWindow,
  shell: { openExternal: async () => {} },
  screen: { getAllDisplays: () => [{ workArea: { x: 0, y: 25, width: 1728, height: 1092 } }] },
}));

const { WindowManager } = await import("../src/main/WindowManager");

describe("WindowManager layout", () => {
  let file: string;

  beforeEach(() => {
    made.length = 0;
    file = join(mkdtempSync(join(tmpdir(), "tc-layout-")), "window-layout.json");
  });

  it("should open at the default size, not maximized, the first time", () => {
    new WindowManager(() => {}, file).show("todos");

    expect(made[0].options).toMatchObject({ width: 1000, height: 820, fullscreen: false });
    expect(made[0].calls).not.toContain("maximize");
  });

  it("should reopen full screen when it was full screen as it closed", () => {
    const windows = new WindowManager(() => {}, file);
    windows.show("todos");
    made[0].fullScreen = true;
    made[0].handlers.get("close")?.();
    made[0].destroyed = true;

    windows.show("todos");

    expect(made[1].options).toMatchObject({ fullscreen: true });
    expect(made[1].calls).not.toContain("maximize");
  });

  it("should reopen maximized, over its old size, when it was maximized as it closed", () => {
    const windows = new WindowManager(() => {}, file);
    windows.show("todos");
    made[0].maximized = true;
    made[0].handlers.get("close")?.();
    made[0].destroyed = true;

    windows.show("todos");

    expect(made[1].options).toMatchObject({ x: 40, y: 60, width: 1200, height: 900, fullscreen: false });
    expect(made[1].calls.indexOf("maximize")).toBeLessThan(made[1].calls.indexOf("show"));
  });

  it("should save the layout when the app quits, which can skip the close event", () => {
    const windows = new WindowManager(() => {}, file);
    windows.show("todos");
    made[0].fullScreen = true;

    windows.rememberLayout();

    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ fullScreen: true, maximized: false });
  });

  it("should open at the default size when the saved place is on a screen no longer connected", () => {
    writeFileSync(file, JSON.stringify({ bounds: { x: 4000, y: 100, width: 1200, height: 900 }, maximized: false, fullScreen: false }));

    new WindowManager(() => {}, file).show("todos");

    expect(made[0].options).toMatchObject({ width: 1000, height: 820 });
    expect(made[0].options.x).toBeUndefined();
  });

  it("should ignore a damaged layout file", () => {
    writeFileSync(file, "{ not json");

    new WindowManager(() => {}, file).show("todos");

    expect(made[0].options).toMatchObject({ width: 1000, height: 820, fullscreen: false });
  });
});

describe("WindowManager.bringForward", () => {
  beforeEach(() => {
    made.length = 0;
  });

  it("should open RyanBot, the first tab, when no window is open, as a click on the Dock icon", () => {
    new WindowManager().bringForward();

    expect(made).toHaveLength(1);
    expect(made[0].calls).toEqual(expect.arrayContaining(["load /ryanbot", "show", "focus"]));
  });

  it("should open a RyanBot conversation by its id, as a task's notification does", () => {
    const windows = new WindowManager();
    windows.show("ryanbot", "12");

    expect(made[0].calls).toEqual(expect.arrayContaining(["load /ryanbot/12"]));
  });

  it("should bring the open window forward on the screen it was left on, without switching it", () => {
    const windows = new WindowManager();
    windows.show("todos");
    made[0].calls.length = 0;

    windows.bringForward();

    expect(made).toHaveLength(1);
    expect(made[0].calls).toEqual(["show", "focus"]);
  });

  it("should open a new window once the old one was closed", () => {
    const windows = new WindowManager();
    windows.show("todos");
    made[0].destroyed = true;

    windows.bringForward();

    expect(made).toHaveLength(2);
  });
});
