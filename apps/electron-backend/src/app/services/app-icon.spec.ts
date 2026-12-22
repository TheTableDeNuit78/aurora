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
    const packaged = (): AppIconContext => ({
        packaged: true,
        appPath: '/opt/aurora/resources/app.asar',
        cwd: '/somewhere/else',
    });
    // Jest runs from the Nx workspace root, like `nx serve` does.
    const development = (): AppIconContext => ({
        packaged: false,
        appPath: '/unused',
        cwd: process.cwd(),
    });

    it('reads the packaged icons where electron-builder ships web/**', () => {
        expect(appIconDirectory(packaged())).toBe(
            join('/opt/aurora/resources/app.asar', 'web/assets/icons')
        );
        expect(windowIconPath(packaged())).toBe(
            join(
                '/opt/aurora/resources/app.asar',
                'web/assets/icons',
                'favicon.ico'
            )
        );
    });

    it('points at an icon that exists in development', () => {
        const path = windowIconPath(development());
        expect(
            path.startsWith(resolve(process.cwd(), 'apps/web/src/assets/icons'))
        ).toBe(true);
        expect(existsSync(path)).toBe(true);
    });

    // The Electron E2E runner starts in apps/electron-backend-e2e: no
    // sources there, but the web build sits next to the Electron build.
    const workspace = resolve('/workspace');
    const e2eRun = (present: string[]): AppIconContext => ({
        packaged: false,
        appPath: join(workspace, 'dist/apps/electron-backend'),
        cwd: join(workspace, 'apps/electron-backend-e2e'),
        exists: (path) => present.includes(path),
    });
    const builtIcons = join(workspace, 'dist/apps/web/assets/icons');
    const sourceIcons = join(workspace, 'apps/web/src/assets/icons');

    it('finds the built icon when the working directory has no sources', () => {
        const context = e2eRun([join(builtIcons, 'favicon.ico')]);
        expect(appIconDirectory(context)).toBe(builtIcons);
        expect(windowIconPath(context)).toBe(join(builtIcons, 'favicon.ico'));
    });

    it('prefers the build that is running over the sources of the working directory', () => {
        const context: AppIconContext = {
            ...e2eRun([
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
            ...e2eRun([join(sourceIcons, 'favicon.ico')]),
            cwd: workspace,
        };
        expect(appIconDirectory(context)).toBe(sourceIcons);
        expect(appIconDirectory({ ...context, exists: () => false })).toBe(
            sourceIcons
        );
    });

    it('finds the translations beside the icons, packaged, built or in the sources', () => {
        expect(appTranslationDirectory(packaged())).toBe(
            join('/opt/aurora/resources/app.asar', 'web/assets/i18n')
        );
        expect(
            appTranslationDirectory(e2eRun([join(builtIcons, 'favicon.ico')]))
        ).toBe(join(workspace, 'dist/apps/web/assets/i18n'));
        const sources = appTranslationDirectory(development());
        expect(sources).toBe(
            resolve(process.cwd(), 'apps/web/src/assets/i18n')
        );
        expect(existsSync(join(sources, 'fr.json'))).toBe(true);
    });
});
