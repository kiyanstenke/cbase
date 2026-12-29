// The bridge from the Electron shell to the web UI: `window.cbaseShell`, exposed by `preload.cjs` of the
// app(s) (server/backend/electron, client). A leaf module without imports — theme.ts and TopNav.tsx read it,
// web/test/window-buttons-theme.test.mjs compiles it with tsc and runs it.
//
// Every function may be missing, and its ABSENCE is the message: presence is the version switch
// (as with the native browser, lib/browser-native.ts). The web client in a browser has no bridge at all;
// a shell older than Electron 44 has the three window actions but no `setTheme`.

export type ShellThemeMode = "light" | "dark" | "system";

export type CbaseShell = {
  windowClose?: () => void;
  windowMinimize?: () => void;
  windowZoom?: () => void;
  // Since Electron 44: channel `cbase:theme`. The main process sets `nativeTheme.themeSource`,
  // remembers the mode for the next start and stops hiding THIS window's native window buttons on
  // focus loss. Anything but the three modes is discarded.
  setTheme?: (mode: ShellThemeMode) => void;
  // App-wide text size, client only (client/preload.cjs): channel `cbase:textSize` reports the chosen
  // step — the main process sets the check mark under "View → Text size", and only from this report on
  // are ⌘+ / ⌘− / ⌘0 the text size instead of the zoom. `onTextSize` receives "+1", "-1", "0" from the
  // menu or a step (radio item); it returns the unsubscribe function.
  setTextSize?: (stage: string) => void;
  onTextSize?: (cb: (command: unknown) => void) => () => void;
  // Since the client of 0.23.1: whether the WINDOW of the app has the focus, at once and at every change; returns the unsubscribe function. The page cannot tell itself: the app's
  // own browser is a view beside it that takes the focus (lib/at-rest.ts).
  onWindowFocus?: (cb: (focused: unknown) => void) => () => void;
  // The desktop app's own version (`app.getVersion()`, channel `cbase:app-version`), client only. Missing in an older
  // client — then the settings say "unknown" for the desktop app, never a guessed number.
  appVersion?: () => Promise<unknown>;
  // Since the client of 0.16: the app's own window for everything that needs a password or opens the vault. That page comes from the
  // app and not from the server, so where it is present no page of the web asks for the password of the account: not to sign in, not to
  // change it, not to delete the account. Resolves without a value once the window is
  // closed: what became of it, the web asks the server.
  // `pages`: the pages that window has. Where it is missing, `entryId` and `place` are dropped on the way, and
  // "logins" opens at the whole list.
  // `importsChanged`: an imported website was taken out, and the app compares its own browser with the list of the server.
  vault?: { open: (what: { page: ShellVaultPage } & ShellVaultAt) => Promise<unknown>; pages?: readonly string[]; importsChanged?: () => unknown };
  // Since the client of 0.19: the service of the connected machines on THIS machine. `connect` and `allow` open a window of the app and take no
  // argument: a page can neither name a pairing nor a permission. What became of them, the web asks the server.
  machine?: {
    status?: () => Promise<unknown>; connect?: () => Promise<unknown>; allow?: () => Promise<unknown>; phone?: () => Promise<unknown>;
    stop?: () => Promise<unknown>; start?: () => Promise<unknown>; pickFolder?: () => Promise<unknown>;
  };
};
/** What a page of that window is about. "confirm": the sign-in an agent waits for, or one begun at a field of the streamed browser. "logins": at most one of a login and a place.
 *  "import": a place, and with it one website this app may have taken over there before. "keep": an offer to save of a streamed browser, by both its ids and nothing else; what it
 *  is about the app asks the server itself. */
export type ShellVaultAt = { requestId?: string; entryId?: string; place?: { kind: "workspace" | "project"; id: string }; site?: string; browserId?: string; offerId?: string };
export type ShellVaultPage = "sign-in" | "setup" | "logins" | "import" | "confirm" | "password" | "delete-account" | "keep";

// The bridge of window `w`, else null (browser, foreign page in the client). Takes `unknown` because
// the caller passes `window` and this leaf module knows no DOM types.
export function shellBridge(w: unknown): CbaseShell | null {
  if (!w || typeof w !== "object") return null;
  const s = (w as { cbaseShell?: unknown }).cbaseShell;
  return s && typeof s === "object" ? (s as CbaseShell) : null;
}

// Report the CHOSEN mode to the shell — "system" stays "system", never the resolved theme.
// `themeSource` shifts `prefers-color-scheme` in the renderer; reporting "dark" because the system is
// dark right now would pin `matchMedia` to dark forever, and the "System" mode would never follow the
// OS again.
// A throw from the bridge (foreign code, other shell version) must not abort the switch:
// setThemeMode notifies its listeners AFTER applyMode, and a throw here would leave the check mark in
// the switcher on the old mode. true means: reported.
export function reportThemeMode(w: unknown, mode: ShellThemeMode): boolean {
  const s = shellBridge(w);
  if (!s || typeof s.setTheme !== "function") return false;
  try {
    s.setTheme(mode);
    return true;
  } catch {
    return false;
  }
}

// Does the header draw the window buttons itself? Exactly when a shell is present that does NOT know the
// mode: only it hides the native buttons on focus loss (they looked invisible there). A shell with
// `setTheme` keeps them — drawn ones would sit ON TOP of the native ones.
// Without a bridge (browser) there are no window buttons.
export function drawsWindowButtons(w: unknown): boolean {
  const s = shellBridge(w);
  return !!s && typeof s.setTheme !== "function";
}

// Report the chosen text size to the shell (step name, e.g. "gross"). Same build as reportThemeMode:
// a missing function is the message (browser, older client), a throw from the bridge does not abort
// the switch. true means: reported.
export function reportTextSize(w: unknown, stage: string): boolean {
  const s = shellBridge(w);
  if (!s || typeof s.setTextSize !== "function") return false;
  try {
    s.setTextSize(stage);
    return true;
  } catch {
    return false;
  }
}

// Listen to the shell's commands (⌘+ / ⌘− / ⌘0, "View" menu). Without a bridge: an unsubscribe that
// does nothing — and then there are no shortcuts the UI may name (see `hasTextShortcut`).
export function listenShellTextSize(w: unknown, cb: (command: unknown) => void): () => void {
  const s = shellBridge(w);
  if (!s || typeof s.onTextSize !== "function") return () => {};
  try {
    const off = s.onTextSize(cb);
    return typeof off === "function" ? off : () => {};
  } catch {
    return () => {};
  }
}

// Are ⌘+ / ⌘− the text size here? Exactly when the shell can listen. In a browser the same keys are the
// zoom — the UI must not promise them there.
export function hasTextShortcut(w: unknown): boolean {
  const s = shellBridge(w);
  return !!s && typeof s.onTextSize === "function";
}

// Does the page run in a shell (the client)? For the sentence on how to enlarge "everything together":
// in a shell a shortcut, in a browser its own zoom.
export function inShell(w: unknown): boolean {
  return shellBridge(w) !== null;
}

// The desktop app's version for the "About" rows (lib/about.ts): `undefined` = no shell (browser, no row), `null` = a shell
// that does not report it (older client) or a throw/odd answer from the bridge, else the version string.
export async function shellAppVersion(w: unknown): Promise<string | null | undefined> {
  const s = shellBridge(w);
  if (!s) return undefined;
  if (typeof s.appVersion !== "function") return null;
  try {
    const v = await s.appVersion();
    return typeof v === "string" && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
}

/** Does the shell have a window of its own for the vault? */
export function hasShellVault(w: unknown): boolean {
  return typeof shellBridge(w)?.vault?.open === "function";
}
/** Whether that window has this page. An older app names none. */
export function shellVaultHas(w: unknown, page: ShellVaultPage): boolean {
  const pages = shellBridge(w)?.vault?.pages;
  return hasShellVault(w) && Array.isArray(pages) && pages.includes(page);
}
export function importsChanged(w: unknown): void {
  try { shellBridge(w)?.vault?.importsChanged?.(); } catch { /* the app looks again when the browser of the place opens */ }
}
/** Opens it and waits until it is closed. A throw of the bridge counts as closed: the caller asks the server in any case. */
export async function openShellVault(w: unknown, page: ShellVaultPage, at: ShellVaultAt = {}): Promise<void> {
  try { await shellBridge(w)?.vault?.open({ page, ...at }); } catch { /* closed */ }
}

export type ShellMachineAction = "connect" | "allow" | "phone" | "stop" | "start";
/** Can the shell do this on the machine it runs on? */
export const shellMachineCan = (w: unknown, action: ShellMachineAction | "pickFolder"): boolean => typeof shellBridge(w)?.machine?.[action] === "function";
/** The machine this page runs on, by its id at the gateway; null: not connected to `origin`; `undefined`: no shell that could say it. */
export async function shellMachineId(w: unknown, origin: string): Promise<string | null | undefined> {
  const m = shellBridge(w)?.machine;
  if (typeof m?.status !== "function") return undefined;
  try {
    const s = (await m.status()) as { id?: unknown; server?: unknown } | null;
    return typeof s?.id === "string" && s.id && (typeof s.server !== "string" || s.server.replace(/\/+$/, "") === origin) ? s.id : null;
  } catch { return undefined; }
}
/** Runs it and waits until its window is closed. A throw is the reason why it did not go. */
export async function shellMachine(w: unknown, action: ShellMachineAction): Promise<void> { await shellBridge(w)?.machine?.[action]?.(); }
/** The dialog of the system for a folder; null: none chosen. */
export async function shellPickFolder(w: unknown): Promise<string | null> {
  const r = await shellBridge(w)?.machine?.pickFolder?.();
  const path = typeof r === "string" ? r : (r as { path?: unknown } | null | undefined)?.path;
  return typeof path === "string" && path ? path : null;
}
