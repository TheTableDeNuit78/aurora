import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/*
 * 3O-FAUX-TRANSLATE-OF-NULL-16-SPECS-F5 (the 5th window, 16 Dec 2026): a
 * fake TranslateService whose onLangChange, onTranslationChange or
 * onDefaultLangChange is `of(null)` or `new BehaviorSubject(null)` fires the
 * moment it is subscribed to, which the real one never does. The
 * TranslatePipe then reads `null.lang` inside its subscription; RxJS catches
 * it and throws it again from a timer, into whichever case runs next — or
 * nowhere when the case is its file's last
 * (workspace-shell-import-overlay.component.spec.ts, red only once jest
 * shuffled its cases). A fake's events stay silent until a change: `NEVER`,
 * `EMPTY`, `of()` or a `Subject`.
 */
// The web tests run as ES modules (no __dirname): from the workspace root, as
// Nx runs them, or from apps/web — as template-translation-keys.spec.ts finds
// them.
const roots = [process.cwd(), resolve(process.cwd(), '../..')];
const root =
    roots.find((candidate) =>
        existsSync(join(candidate, 'apps/web/src/assets/i18n/fr.json'))
    ) ?? roots[0];

/** One of the three events, given a stream that fires at subscription. */
const FIRES_AT_ONCE =
    /\b(?:onLangChange|onTranslationChange|onDefaultLangChange)\s*:\s*(?:of\(\s*[^)\s]|new BehaviorSubject\b)/;

const SELF = 'translate-fakes-stay-silent.spec.ts';

/** Each line that gives an event such a stream, as `file:line`. */
function firedAtOnce(
    dir: string,
    found: string[],
    read: { files: number }
): void {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (
            entry.name === 'node_modules' ||
            entry.name === 'dist' ||
            entry.name.startsWith('.')
        ) {
            continue;
        }
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
            firedAtOnce(path, found, read);
        } else if (entry.name === SELF) {
            // Its own examples above are such lines, on purpose.
            continue;
        } else if (entry.name.endsWith('.ts')) {
            read.files++;
            readFileSync(path, 'utf8')
                .split('\n')
                .forEach((line, index) => {
                    if (FIRES_AT_ONCE.test(line)) {
                        found.push(
                            `${relative(root, path).split('\\').join('/')}:${index + 1}`
                        );
                    }
                });
        }
    }
}

describe("a fake TranslateService's language events stay silent until a change", () => {
    it('tells a stream that fires at subscription from a silent one', () => {
        for (const line of [
            '    onLangChange: of(null),',
            'onTranslationChange: of({ lang: "en" }),',
            '    onDefaultLangChange: new BehaviorSubject(null),',
            '    onLangChange: new BehaviorSubject<LangChangeEvent | null>(null),',
        ]) {
            expect({ line, fires: FIRES_AT_ONCE.test(line) }).toEqual({
                line,
                fires: true,
            });
        }
        for (const line of [
            '    onLangChange: NEVER,',
            '    onTranslationChange: EMPTY,',
            '    onLangChange: of(),',
            '    onLangChange: new Subject(),',
            '    onDefaultLangChange: new EventEmitter(),',
            '    get: (key: string) => of(key),',
        ]) {
            expect({ line, fires: FIRES_AT_ONCE.test(line) }).toEqual({
                line,
                fires: false,
            });
        }
    });

    it('finds none in the apps and the libs', () => {
        const found: string[] = [];
        const read = { files: 0 };
        firedAtOnce(join(root, 'apps'), found, read);
        firedAtOnce(join(root, 'libs'), found, read);

        expect(read.files).toBeGreaterThan(3000);
        expect(found).toEqual([]);
    });
});
