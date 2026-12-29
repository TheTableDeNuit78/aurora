/**
 * Windows' notification of the titles he was waiting for (idea 15, 4-15-B;
 * Hugo, 17 Nov 2026 at 12:27: « me prévenir quand il arrive à un titre
 * attendu »). The renderer says the arrivals in a toast that stays
 * (`xtream-waited-arrivals.ts`); when Aurora is not in front of him —
 * hidden in the notification area, minimised, or another app focused —
 * Windows says it too. In front, the toast says it alone: his answer to the
 * old Aurora's D574, « pas windows qui le dit mais l'app si on est déjà dans
 * l'app » (D1141). The old app sent one notification per title; here one
 * says them all, like the toast, and a newer one replaces it.
 *
 * Its click brings the window back in front and tells the renderer, which
 * answers the toast as « Voir » would (seen, then the search). The toast
 * answered in the app takes the notification away (`close`), so none is
 * left in the notification centre leading nowhere.
 *
 * Windows drops a notification whose app id it does not know: the process
 * has Aurora's id from the start (`app-user-model-id.ts`), and before the
 * first notification the id is declared under
 * HKCU\Software\Classes\AppUserModelId — its name and icon, nothing visible,
 * no administrator rights (as Microsoft's toolkit does for apps without an
 * installer's shortcut). A click while Aurora runs comes back through the
 * notification's own `click` (Electron, windows_toast_notification.cc); no
 * COM activator is needed, as none is shown once Aurora has quit.
 *
 * The end of the downloads (idea 150) is a second one, with buttons, on a
 * channel of its own (`download-notices.ts`): neither replaces the other,
 * nor answers its click.
 *
 * Nothing is shown under the Electron E2E (the old Aurora's D1349: tests
 * running on the hidden desktop put notifications on Hugo's screen), nor
 * without a window, nor outside Windows, where Aurora's notification area
 * is not tried.
 */

import { app, ipcMain, Notification } from 'electron';
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { IPTVNATOR_E2E_DATA_DIR_ENV } from '@iptvnator/shared/database/path-utils';
import {
    DOWNLOAD_NOTICE_CLICKED,
    DOWNLOAD_NOTICE_SHOW,
    WAITED_ARRIVAL_NOTICE_CLICKED,
    WAITED_ARRIVAL_NOTICE_CLOSE,
    WAITED_ARRIVAL_NOTICE_SHOW,
    type WaitedArrivalNotice,
} from '@iptvnator/shared/interfaces';
import { appIconDirectory, currentAppIconContext } from './app-icon';
import { AURORA_APP_USER_MODEL_ID } from './app-user-model-id';
import { focusExistingWindow } from './single-instance';

/** Windows cuts a toast's lines long before this; past it, a bad call. */
const NOTICE_TEXT_MAX = 300;
/** More would not fit on one line of the toast. */
const ACTIONS_MAX = 2;

interface NoticeAction {
    readonly label: string;
    readonly front: boolean;
}

/** The slice of `Electron.BrowserWindow` this needs. */
export interface NoticeWindow {
    isDestroyed(): boolean;
    isVisible(): boolean;
    isMinimized(): boolean;
    isFocused(): boolean;
    restore(): void;
    show(): void;
    focus(): void;
    webContents: {
        isDestroyed(): boolean;
        send(channel: string, ...args: unknown[]): void;
    };
}

/** The slice of `Electron.Notification` this needs. */
export interface ShownNotice {
    on(
        event: 'action' | 'click' | 'failed',
        listener: (...args: unknown[]) => void
    ): unknown;
    show(): void;
    close(): void;
}

export interface WaitedArrivalNoticesDeps {
    window(): NoticeWindow | null | undefined;
    supported(): boolean;
    create(options: {
        title: string;
        body: string;
        icon?: string;
        actions?: { type: 'button'; text: string }[];
    }): ShownNotice;
    /** Makes Aurora's id known to Windows; never rejects. */
    declareApp(): Promise<void>;
    /** Aurora's icon as a file Windows can read, or none. */
    icon(): string | undefined;
}

/** In the app: its window shown, not minimised, and focused (D1141). */
export function inFrontOfHim(win: NoticeWindow): boolean {
    return win.isVisible() && !win.isMinimized() && win.isFocused();
}

/** Windows only, never under the Electron E2E. */
export function showsWaitedArrivalNotices(
    platform: NodeJS.Platform = process.platform,
    env: NodeJS.ProcessEnv = process.env
): boolean {
    return platform === 'win32' && !env[IPTVNATOR_E2E_DATA_DIR_ENV]?.trim();
}

/** The notice the renderer sent, trimmed, or null when it is not one. */
export function noticeText(notice: unknown): WaitedArrivalNotice | null {
    if (!notice || typeof notice !== 'object') return null;
    const { title, body } = notice as Record<string, unknown>;
    if (typeof title !== 'string' || typeof body !== 'string') return null;
    const shown = { title: title.trim(), body: body.trim() };
    if (!shown.title || shown.title.length > NOTICE_TEXT_MAX) return null;
    if (shown.body.length > NOTICE_TEXT_MAX) return null;
    return shown;
}

/** The buttons the renderer sent with it; none when they are not some. */
export function noticeActions(notice: unknown): NoticeAction[] {
    const sent = (notice as { actions?: unknown } | null)?.actions;
    if (!Array.isArray(sent)) return [];
    return sent
        .filter(
            (action) =>
                typeof action?.label === 'string' &&
                action.label.trim() !== '' &&
                action.label.length <= NOTICE_TEXT_MAX
        )
        .slice(0, ACTIONS_MAX)
        .map(({ label, front }) => ({ label, front: front === true }));
}

export class WaitedArrivalNotices {
    /** Kept while it lives: its `click` must outlive this call. */
    private current: ShownNotice | null = null;
    private declared: Promise<void> | null = null;

    constructor(
        private readonly deps: WaitedArrivalNoticesDeps,
        /** Where the page hears of its clicks. */
        private readonly clickedChannel = WAITED_ARRIVAL_NOTICE_CLICKED
    ) {}

    /** Shows the notice when he is not in the app; says whether it did. */
    async show(notice: unknown): Promise<boolean> {
        const text = noticeText(notice);
        if (!text || !this.awayFromTheApp() || !this.deps.supported()) {
            return false;
        }
        this.declared ??= this.deps.declareApp();
        await this.declared;
        // He may have come back while Windows was being told.
        if (!this.awayFromTheApp()) {
            return false;
        }
        this.close();
        const actions = noticeActions(notice);
        const shown = this.deps.create({
            ...text,
            icon: this.deps.icon(),
            ...(actions.length && {
                actions: actions.map(({ label }) => ({
                    type: 'button' as const,
                    text: label,
                })),
            }),
        });
        shown.on('click', () => this.clicked(shown));
        if (actions.length) {
            shown.on('action', (event) => {
                const { actionIndex } = event as { actionIndex: number };
                this.clicked(
                    shown,
                    actionIndex,
                    actions[actionIndex]?.front ?? true
                );
            });
        }
        shown.on('failed', (_event, error) => {
            this.forget(shown);
            console.error(
                '[WaitedArrivalNotices] Windows did not show the notification:',
                error
            );
        });
        this.current = shown;
        shown.show();
        return true;
    }

    /** Takes the notification away (its toast was answered in the app). */
    close(): void {
        const shown = this.current;
        this.current = null;
        shown?.close();
    }

    private awayFromTheApp(): boolean {
        const win = this.deps.window();
        return !!win && !win.isDestroyed() && !inFrontOfHim(win);
    }

    private clicked(
        shown: ShownNotice,
        action: number | null = null,
        front = true
    ): void {
        this.forget(shown);
        const win = this.deps.window();
        if (!win || win.isDestroyed()) {
            return;
        }
        if (front) focusExistingWindow(win);
        if (!win.webContents.isDestroyed()) {
            win.webContents.send(this.clickedChannel, action);
        }
    }

    private forget(shown: ShownNotice): void {
        if (this.current === shown) {
            this.current = null;
        }
    }
}

/** The `reg add` lines that declare Aurora's id (HKCU, no rights asked). */
export function declareAppArguments(iconPath: string | undefined): string[][] {
    const key = `HKCU\\Software\\Classes\\AppUserModelId\\${AURORA_APP_USER_MODEL_ID}`;
    const value = (name: string, data: string) => [
        'add',
        key,
        '/v',
        name,
        '/t',
        'REG_EXPAND_SZ',
        '/d',
        data,
        '/f',
    ];
    return [
        value('DisplayName', 'Aurora'),
        ...(iconPath ? [value('IconUri', iconPath)] : []),
    ];
}

/**
 * Aurora's icon copied out of the package (Windows cannot read inside
 * app.asar) next to its data, once per launch; undefined when it cannot.
 */
export function noticeIconFile(
    source: string,
    target: string,
    files: {
        read(path: string): Buffer;
        write(path: string, data: Buffer): void;
    } = {
        read: (path) => readFileSync(path),
        write: (path, data) => {
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, data);
        },
    }
): string | undefined {
    try {
        files.write(target, files.read(source));
        return target;
    } catch {
        return undefined;
    }
}

function runRegistry(args: string[]): Promise<void> {
    const reg = join(
        process.env['SystemRoot'] ?? 'C:\\Windows',
        'System32',
        'reg.exe'
    );
    return new Promise((resolve) => {
        execFile(reg, args, { windowsHide: true, timeout: 10_000 }, (error) => {
            if (error) {
                console.error(
                    '[WaitedArrivalNotices] Could not declare Aurora to Windows:',
                    error.message
                );
            }
            resolve();
        });
    });
}

/**
 * The commands of the renderer (`window.electron.showWaitedArrivalNotice`,
 * `closeWaitedArrivalNotice`); where nothing is shown they answer false and
 * do nothing.
 */
export function registerWaitedArrivalNotices(
    getWindow: () => Electron.BrowserWindow | null | undefined,
    platform: NodeJS.Platform = process.platform,
    env: NodeJS.ProcessEnv = process.env
): WaitedArrivalNotices | null {
    let icon: string | undefined;
    let iconRead = false;
    const readIcon = () => {
        if (!iconRead) {
            iconRead = true;
            icon = noticeIconFile(
                join(appIconDirectory(currentAppIconContext()), 'icon.png'),
                join(app.getPath('userData'), 'notifications', 'aurora.png')
            );
        }
        return icon;
    };
    const deps: WaitedArrivalNoticesDeps | null = showsWaitedArrivalNotices(
        platform,
        env
    )
        ? {
              // BrowserWindow satisfies NoticeWindow at runtime; the cast
              // only bridges its overloads to the structural type.
              window: () => getWindow() as unknown as NoticeWindow | null,
              supported: () => Notification.isSupported(),
              create: (options) => new Notification(options),
              declareApp: async () => {
                  for (const args of declareAppArguments(readIcon())) {
                      await runRegistry(args);
                  }
              },
              icon: readIcon,
          }
        : null;
    const notices = deps && new WaitedArrivalNotices(deps);
    const downloads =
        deps && new WaitedArrivalNotices(deps, DOWNLOAD_NOTICE_CLICKED);
    ipcMain.handle(WAITED_ARRIVAL_NOTICE_SHOW, (_event, notice: unknown) =>
        notices ? notices.show(notice) : false
    );
    ipcMain.handle(WAITED_ARRIVAL_NOTICE_CLOSE, () => notices?.close());
    ipcMain.handle(DOWNLOAD_NOTICE_SHOW, (_event, notice: unknown) =>
        downloads ? downloads.show(notice) : false
    );
    return notices;
}
