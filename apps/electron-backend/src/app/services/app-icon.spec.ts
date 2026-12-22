import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
    appIconDirectory,
    AppIconContext,
    appTranslationDirectory,
    windowIconPath,
} from './app-icon';

jest.mock('electron', () => ({
    app: { isPackaged: false, getAppPath: jest.fn(() => '/app.asar') },
}));

describe('app icon', () => {
    const packaged = (platform: NodeJS.Platform): AppIconContext => ({
        platform,
        packaged: true,
        appPath: '/opt/aurora/resources/app.asar',
        cwd: '/somewhere/else',
    });
    // Jest runs from the Nx workspace root, like `nx serve` does.
    const development = (platform: NodeJS.Platform): AppIconContext => ({
        platform,
        packaged: false,
        appPath: '/unused',
        cwd: process.cwd(),
    });

    it('reads the packaged icons where electron-builder ships web/**', () => {
        expect(appIconDirectory(packaged('win32'))).toBe(
            join('/opt/aurora/resources/app.asar', 'web/assets/icons')
        );
        expect(windowIconPath(packaged('win32'))).toBe(
            join(
                '/opt/aurora/resources/app.asar',
                'web/assets/icons',
                'favicon.ico'
            )
        );
        expect(windowIconPath(packaged('linux'))).toBe(
            join(
                '/opt/aurora/resources/app.asar',
                'web/assets/icons',
                'icon.png'
            )
        );
    });

    it('leaves the window icon to the bundle on macOS', () => {
        expect(windowIconPath(packaged('darwin'))).toBeUndefined();
    });

    it.each(['win32', 'linux'] as const)(
        'points at an icon that exists in development on %s',
        (platform) => {
            const path = windowIconPath(development(platform))!;
            expect(
                path.startsWith(
                    resolve(process.cwd(), 'apps/web/src/assets/icons')
                )
            ).toBe(true);
            expect(existsSync(path)).toBe(true);
        }
    );

    // The Electron E2E runner starts in apps/electron-backend-e2e: no
    // sources there, but the web build sits next to the Electron build.
    const workspace = resolve('/workspace');
    const e2eRun = (
        platform: NodeJS.Platform,
        present: string[]
    ): AppIconContext => ({
        platform,
        packaged: false,
        appPath: join(workspace, 'dist/apps/electron-backend'),
        cwd: join(workspace, 'apps/electron-backend-e2e'),
        exists: (path) => present.includes(path),
    });
    const builtIcons = join(workspace, 'dist/apps/web/assets/icons');
    const sourceIcons = join(workspace, 'apps/web/src/assets/icons');

    it.each([
        ['win32', 'favicon.ico'],
        ['linux', 'icon.png'],
    ] as const)(
        'finds the built icon on %s when the working directory has no sources',
        (platform, file) => {
            const context = e2eRun(platform, [join(builtIcons, file)]);
            expect(appIconDirectory(context)).toBe(builtIcons);
            expect(windowIconPath(context)).toBe(join(builtIcons, file));
        }
    );

    it('prefers the build that is running over the sources of the working directory', () => {
        const context: AppIconContext = {
            ...e2eRun('win32', [
                join(builtIcons, 'favicon.ico'),
                join(
                    workspace,
                    'apps/electron-backend-e2e/apps/web/src/assets/icons/favicon.ico'
                ),
            ]),
        };
        expect(appIconDirectory(context)).toBe(builtIcons);
    });

    it('falls back to the sources under the working directory, as before', () => {
        const context: AppIconContext = {
            ...e2eRun('win32', [join(sourceIcons, 'favicon.ico')]),
            cwd: workspace,
        };
        expect(appIconDirectory(context)).toBe(sourceIcons);
        expect(appIconDirectory({ ...context, exists: () => false })).toBe(
            sourceIcons
        );
    });

    it('finds the translations beside the icons, packaged, built or in the sources', () => {
        expect(appTranslationDirectory(packaged('win32'))).toBe(
            join('/opt/aurora/resources/app.asar', 'web/assets/i18n')
        );
        expect(
            appTranslationDirectory(
                e2eRun('win32', [join(builtIcons, 'favicon.ico')])
            )
        ).toBe(join(workspace, 'dist/apps/web/assets/i18n'));
        const sources = appTranslationDirectory(development('win32'));
        expect(sources).toBe(
            resolve(process.cwd(), 'apps/web/src/assets/i18n')
        );
        expect(existsSync(join(sources, 'fr.json'))).toBe(true);
    });
});
