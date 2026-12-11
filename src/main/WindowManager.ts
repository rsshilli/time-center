import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { BrowserWindow, screen, shell } from "electron";
import { COWORK_URL } from "../shared/ipc";
import { addContextMenu } from "./contextMenu";
import { DEFAULT_SIZE, isOnScreen, readLayout, writeLayout, type WindowLayout } from "./windowLayout";

/** The screens the single app window can show. */
export type Screen = "ryanbot" | "dashboard" | "recordings" | "todos" | "permissions" | "settings";

/**
 * Owns the one app window. It is created when needed and destroyed (not hidden) when closed, so the
 * tray app holds no renderer in memory while you're not looking at it.
 */
export class WindowManager {
  private window: BrowserWindow | null = null;

  /**
   * @param log Where a page that dies or hangs is written down.
   * @param layoutFile Where the window's size, place and maximized/full-screen state are kept between opens; null
   *   keeps nothing.
   */
  constructor(
    private readonly log: (source: string, message: string) => void = () => {},
    private readonly layoutFile: string | null = null,
  ) {}

  /**
   * Shows a screen, creating the window if it isn't open and focusing it either way.
   * @param screen Which screen to show.
   * @param detail What on it, e.g. a RyanBot conversation's id; added to the hash as `#/ryanbot/12`.
   */
  show(screen: Screen, detail: string | null = null): void {
    const path = detail === null ? screen : `${screen}/${encodeURIComponent(detail)}`;
    if (!this.window || this.window.isDestroyed()) {
      this.window = this.createWindow();
      this.load(this.window, path).catch((error: unknown) => {
        console.error("Time Center: the window failed to load", error);
      });
    } else {
      // Switching screens in an open window changes only the hash: no reload, so nothing typed is lost
      // and two quick clicks can't abort each other's page load.
      void this.window.webContents.executeJavaScript(`location.hash = ${JSON.stringify(`#/${path}`)}`);
    }
    this.window.show();
    this.window.focus();
  }

  /**
   * Brings the window forward as it was, for a click on the Dock icon: the screen you left it on, or RyanBot when
   * it isn't open.
   */
  bringForward(): void {
    if (!this.window || this.window.isDestroyed()) {
      this.show("ryanbot");
      return;
    }
    this.window.show();
    this.window.focus();
  }

  /**
   * Builds the window with a sandboxed renderer that can reach the main process only via the preload bridge.
   * @returns The window.
   */
  private createWindow(): BrowserWindow {
    const layout = this.layoutFile === null ? null : readLayout(this.layoutFile);
    const placed = layout !== null && isOnScreen(layout.bounds, screen.getAllDisplays().map((display) => display.workArea));
    const window = new BrowserWindow({
      ...(placed ? layout.bounds : DEFAULT_SIZE),
      fullscreen: layout?.fullScreen === true,
      title: "Time Center",
      show: false,
      webPreferences: {
        preload: join(__dirname, "../preload/index.js"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    // A link clicked in a TODO opens in your browser; the window itself never leaves the app or opens another.
    window.webContents.setWindowOpenHandler(({ url }) => {
      openIfExternal(url);
      return { action: "deny" };
    });
    window.webContents.on("will-navigate", (event, url) => {
      if (!isAppPage(url)) {
        event.preventDefault();
        openIfExternal(url);
      }
    });
    addContextMenu(window);
    window.webContents.on("render-process-gone", (_event, details) => {
      this.log("window", `The page stopped (${details.reason}, exit code ${details.exitCode}); reloading it.`);
      // Reloading keeps the address, so the same screen comes back with its data read afresh.
      if (!window.isDestroyed()) {
        window.webContents.reload();
      }
    });
    window.on("unresponsive", () => this.log("window", "The page stopped responding."));
    window.on("responsive", () => this.log("window", "The page is responding again."));
    window.on("close", () => this.rememberLayout());
    window.on("closed", () => {
      this.window = null;
    });
    if (layout?.maximized === true && !layout.fullScreen) {
      window.maximize();
    }
    return window;
  }

  /**
   * Keeps how the open window looks, so the next open matches it. Runs as the window closes and as the app quits
   * (a quit that waits for a backup ends with app.exit, which skips the window's close event).
   */
  rememberLayout(): void {
    const window = this.window;
    if (this.layoutFile === null || !window || window.isDestroyed()) {
      return;
    }
    const layout: WindowLayout = {
      // The size it returns to when un-maximized, whatever it is now.
      bounds: window.getNormalBounds(),
      maximized: window.isMaximized(),
      fullScreen: window.isFullScreen(),
    };
    try {
      writeLayout(this.layoutFile, layout);
    } catch (error) {
      this.log("window", `Couldn't save the window's layout: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Loads the renderer at a screen: the Vite dev server during `npm run dev`, the built file otherwise.
   * @param window The window.
   * @param screen The screen and what on it ("ryanbot/12"), passed as the URL hash.
   */
  private async load(window: BrowserWindow, screen: string): Promise<void> {
    const devServerUrl = process.env.ELECTRON_RENDERER_URL;
    if (devServerUrl) {
      await window.loadURL(`${devServerUrl}#/${screen}`);
      return;
    }
    await window.loadFile(join(__dirname, "../renderer/index.html"), { hash: `/${screen}` });
  }
}

/**
 * Opens a web or email link in the default app; anything else (file:, javascript:, custom schemes) is ignored.
 * @param url The link.
 */
function openIfExternal(url: string): void {
  if (isExternalLink(url)) {
    void shell.openExternal(url);
  }
}

/**
 * Whether a link is one to hand to the browser or mail app.
 * @param url The link.
 * @returns True for http, https and mailto.
 */
export function isExternalLink(url: string): boolean {
  try {
    // Of the custom schemes, only the one Cowork link a TODO shows; any other claude:// link could start something.
    return url === COWORK_URL || (["http:", "https:", "mailto:"].includes(new URL(url).protocol) && !isAppPage(url));
  } catch {
    return false;
  }
}

/**
 * Whether a link is the app's own window page: the Vite dev server's origin during `npm run dev`, or the
 * built renderer's index.html. The window may only ever load these.
 * @param url The link.
 * @returns True for the app's own page.
 */
export function isAppPage(url: string): boolean {
  try {
    const target = new URL(url);
    const devServerUrl = process.env.ELECTRON_RENDERER_URL;
    if (devServerUrl) {
      return target.origin === new URL(devServerUrl).origin;
    }
    return target.protocol === "file:" && target.pathname === pathToFileURL(join(__dirname, "../renderer/index.html")).pathname;
  } catch {
    return false;
  }
}
