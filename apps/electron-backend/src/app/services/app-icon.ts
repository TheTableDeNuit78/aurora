import { app } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'path';

/**
 * Where the running app finds Aurora's icon files. They live with the web
 * app's assets (`apps/web/src/assets/icons`), which ship as `web/**` inside
 * the package (electron-builder.json `files`) — the same root the
 * application menu reads its translations from.
 */
export interface AppIconContext {
    packaged: boolean;
    appPath: string;
    cwd: string;
    /** Injectable for tests; the real file system otherwise. */
    exists?: (path: string) => boolean;
}

export function currentAppIconContext(): AppIconContext {
    return {
        packaged: app.isPackaged,
        appPath: app.getAppPath(),
        cwd: process.cwd(),
    };
}

/** Windows' multi-size icon (16 to 256 px). */
const WINDOW_ICON_FILE = 'favicon.ico';

/**
 * Unpackaged, the working directory is not the workspace root everywhere:
 * the Electron E2E runner starts in `apps/electron-backend-e2e`, where
 * `apps/web/src/assets` does not exist (and the notification-area icon cannot
 * load: seen by window 5, 17 Nov 2026). The web build next to the Electron
 * build (`dist/apps/web/assets`) is found from the app path whatever the
 * working directory; the sources under it cover `nx serve` from the root.
 * The first candidate that holds the icon wins; with none, the sources, as
 * before.
 */
export function appIconDirectory(context: AppIconContext): string {
    if (context.packaged) {
        return join(context.appPath, 'web/assets/icons');
    }
    const exists = context.exists ?? existsSync;
    const candidates = [
        join(context.appPath, '..', 'web', 'assets', 'icons'),
        join(context.cwd, 'apps/web/src/assets/icons'),
    ];
    return (
        candidates.find((directory) =>
            exists(join(directory, WINDOW_ICON_FILE))
        ) ?? candidates[candidates.length - 1]
    );
}

/**
 * The translation files, next to the icons the app already found (packaged,
 * web build or sources): the application menu and the notification area read
 * them by the same path, whatever the working directory.
 */
export function appTranslationDirectory(
    context: AppIconContext = currentAppIconContext()
): string {
    return join(appIconDirectory(context), '..', 'i18n');
}

/**
 * The main window's icon: the multi-size .ico, so the taskbar, Alt+Tab and
 * the title bar each pick a sharp size instead of the Electron binary's icon
 * in development.
 */
export function windowIconPath(
    context: AppIconContext = currentAppIconContext()
): string {
    return join(appIconDirectory(context), WINDOW_ICON_FILE);
}
