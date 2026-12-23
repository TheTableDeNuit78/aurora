import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { applyEarlyTheme, AURORA_FONT_REQUEST } from './early-theme';

/** A window whose storage, body and font set the test controls. */
function fakeWindow(options: {
    saved?: string | null;
    storageThrows?: boolean;
    presetAlready?: string;
    fonts?: boolean;
}) {
    const body = document.createElement('body');
    if (options.presetAlready !== undefined) {
        body.dataset['appTheme'] = options.presetAlready;
    }
    const load = jest.fn(() => Promise.resolve([]));
    const win = {
        localStorage: {
            getItem: (key: string) => {
                if (options.storageThrows) throw new Error('SecurityError');
                return key === 'aurora:theme-preset'
                    ? (options.saved ?? null)
                    : null;
            },
        },
        document: {
            body,
            fonts: options.fonts === false ? undefined : { load },
        },
    } as unknown as Window;
    return { win, body, load };
}

describe('applyEarlyTheme', () => {
    it('opens a first start on Aurora, its typeface asked for at once', () => {
        const { win, body, load } = fakeWindow({});
        applyEarlyTheme(win);
        expect(body.dataset['appTheme']).toBe('aurora');
        expect(body.classList.contains('dark-theme')).toBe(true);
        expect(load).toHaveBeenCalledWith(AURORA_FONT_REQUEST);
    });

    // C99 A (Hugo, 20 Nov 2026 at 20:49): Aurora alone. A preset another
    // theme left behind no longer draws the first frame.
    it.each(['light', 'cream', 'dark', 'mocha', 'night-owl', 'black-oled'])(
        'opens on Aurora even when %s was the preset last applied',
        (id) => {
            const { win, body, load } = fakeWindow({ saved: id });
            applyEarlyTheme(win);
            expect(body.dataset['appTheme']).toBe('aurora');
            expect(body.classList.contains('dark-theme')).toBe(true);
            expect(load).toHaveBeenCalledWith(AURORA_FONT_REQUEST);
        }
    );

    it.each(['', 'AURORA_THEME', 'unknown', 'system'])(
        'gives the default for a saved value that is no preset (%p)',
        (saved) => {
            const { win, body } = fakeWindow({ saved });
            applyEarlyTheme(win);
            expect(body.dataset['appTheme']).toBe('aurora');
        }
    );

    it('gives the default when the storage is blocked', () => {
        const { win, body } = fakeWindow({ storageThrows: true });
        applyEarlyTheme(win);
        expect(body.dataset['appTheme']).toBe('aurora');
    });

    it('never replaces a preset already on the body', () => {
        const { win, body } = fakeWindow({
            saved: 'light',
            presetAlready: 'mocha',
        });
        applyEarlyTheme(win);
        expect(body.dataset['appTheme']).toBe('mocha');
        expect(body.classList.contains('dark-theme')).toBe(false);
    });

    it('works without a font set', () => {
        const { win, body } = fakeWindow({ fonts: false });
        expect(() => applyEarlyTheme(win)).not.toThrow();
        expect(body.dataset['appTheme']).toBe('aurora');
    });

    it('swallows a font that fails to load', async () => {
        const { win, load } = fakeWindow({});
        load.mockImplementationOnce(() => Promise.reject(new Error('404')));
        applyEarlyTheme(win);
        // No unhandled rejection: the catch is attached.
        await Promise.resolve();
        expect(load).toHaveBeenCalledTimes(1);
    });
});

// The cause of 6b3c336c4's first frame (the theme read before Angular, no
// shift at launch) and its lock (Hugo, 27 Nov 2026 at 00:32 and 00:36, C148
// a): main.ts applies the early theme at its top level, before it asks for
// anything Angular waits on. The web tests run as ES modules (no __dirname):
// from the workspace root, as Nx runs them, or from apps/web.
describe('main.ts', () => {
    const mainPath = [
        resolve(process.cwd(), 'apps/web/src/main.ts'),
        resolve(process.cwd(), 'src/main.ts'),
    ].find((candidate) => existsSync(candidate));

    it('applies the early theme before it asks Angular to boot', () => {
        const main = readFileSync(
            mainPath ?? 'apps/web/src/main.ts',
            'utf8'
        ).replace(/\r\n/g, '\n');
        const applied = main.search(/^applyEarlyTheme\(window\);$/m);
        expect(applied).toBeGreaterThan(-1);
        expect(applied).toBeLessThan(main.indexOf('Promise.all('));
        expect(applied).toBeLessThan(
            main.indexOf('bootstrapApplication(AppComponent')
        );
    });

    // 5-LANCEMENT-CODE-ACCUEIL-DES-LE-DEPART-F4, its lock: asked for later, the
    // home page waits for its own code again.
    it('asks for the home page’s code before it asks Angular to boot', () => {
        const main = readFileSync(
            mainPath ?? 'apps/web/src/main.ts',
            'utf8'
        ).replace(/\r\n/g, '\n');
        const asked = main.search(
            /^requestHomeCode\(restoredHref \?\? window\.location\.href, document\.baseURI\);$/m
        );
        expect(asked).toBeGreaterThan(-1);
        expect(asked).toBeLessThan(main.indexOf('Promise.all('));
    });
});
