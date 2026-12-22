import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OnTouchPipe } from './on-touch.pipe';

type Texts = { [key: string]: string | Texts };

/** The keys of the texts that name a key of the keyboard (« … Ctrl+B »). */
function keysNamingAKey(texts: Texts, path = ''): string[] {
    return Object.entries(texts).flatMap(([name, text]) => {
        const key = path ? `${path}.${name}` : name;
        if (typeof text !== 'string') {
            return keysNamingAKey(text, key);
        }
        return text.includes('Ctrl+') || path.endsWith('.KEY_NAMES')
            ? [key]
            : [];
    });
}

/**
 * The hints that name a key — a tooltip, or an empty screen's line — and
 * whether a phone has its own.
 */
function hintsNamingAKey(source: string, keys: readonly string[]) {
    return [...source.matchAll(/\[(?:matTooltip|hint)\]="([^"]*)"/g)]
        .filter(([, hint]) => keys.some((key) => hint.includes(`'${key}'`)))
        .map(([, hint]) => /\|\s*onTouch\s*:/.test(hint));
}

function templates(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) {
            return [];
        }
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
            return templates(path);
        }
        return /\.(html|component\.ts)$/.test(entry.name) ? [path] : [];
    });
}

describe('OnTouchPipe', () => {
    const kept = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
    const device = (media: string | null) =>
        Object.defineProperty(globalThis, 'matchMedia', {
            configurable: true,
            value: media && ((query: string) => ({ matches: query === media })),
        });

    afterEach(() => {
        if (kept) {
            Object.defineProperty(globalThis, 'matchMedia', kept);
        } else {
            Reflect.deleteProperty(globalThis, 'matchMedia');
        }
    });

    it('names the button alone on a touch screen, with its key elsewhere', () => {
        const shown = () =>
            new OnTouchPipe().transform('Rechercher (Ctrl+F)', 'Rechercher');

        device('(hover: none) and (pointer: coarse)');
        expect(shown()).toBe('Rechercher');

        device('(hover: hover) and (pointer: fine)');
        expect(shown()).toBe('Rechercher (Ctrl+F)');

        // Without `matchMedia`, as the PC.
        device(null);
        expect(shown()).toBe('Rechercher (Ctrl+F)');
    });

    // 3R-TEL-BULLES-CTRL-F8: a finger kept on a button shows its hint too.
    it('stands in every hint of the app that names a key', () => {
        const keys = keysNamingAKey(
            JSON.parse(
                readFileSync(
                    join(process.cwd(), 'apps/web/src/assets/i18n/fr.json'),
                    'utf8'
                )
            )
        );
        const hint = `[matTooltip]="'LAYOUT.HIDE_PANELS_TOOLTIP' | translate`;
        expect(
            hintsNamingAKey(`${hint}" ${hint} | onTouch: name"`, keys)
        ).toEqual([false, true]);

        const found = ['apps/web/src', 'libs']
            .flatMap((root) => templates(join(process.cwd(), root)))
            .flatMap((file) =>
                hintsNamingAKey(readFileSync(file, 'utf8'), keys).map(
                    (onTouch) => ({ file, onTouch })
                )
            );

        expect(found).not.toEqual([]);
        expect(
            found.filter(({ onTouch }) => !onTouch).map(({ file }) => file)
        ).toEqual([]);
    });
});
