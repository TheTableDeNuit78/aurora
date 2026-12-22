import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

// 3R-AURORA-VIOLET-SEUL-CONTRASTE-F4 (Hugo, 18 Dec 2026: « Question 2 sur les
// pastilles. Oui. »): the white words on what is chosen in violet, on the
// Guide's « 21:12 » and on the « 4K » tag read at 4.5:1 all along their
// gradient. White fell to 3.88:1 at the end of the violet, 2.63:1 on the pink.
// Compiled from the real sheets, as `styles.dialog-shell.spec.ts`.
const ROOT = process.cwd();
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

type Rgb = [number, number, number];
type Rule = { selectors: string[]; body: string };

function rules(path: string): Rule[] {
    const css = compile(resolve(ROOT, path), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    })
        .css.replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s+/g, ' ');
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
        ([, selectors, body]) => ({
            selectors: selectors.split(',').map((value) => value.trim()),
            body: ` ${body.trim()};`,
        })
    );
}

/** Every token the rules written for Aurora declare. */
function auroraTokens(sheet: Rule[]): Map<string, string> {
    return new Map(
        sheet
            .filter(({ selectors }) =>
                selectors.some((value) =>
                    value.includes('[data-app-theme=aurora]')
                )
            )
            .flatMap(({ body }) =>
                [...body.matchAll(/\s(--[\w-]+): ([^;]*);/g)].map(
                    ([, name, value]): [string, string] => [name, value]
                )
            )
    );
}

const THEME = auroraTokens(rules('apps/web/src/m3-theme.scss'));

/** A value with each `var()` replaced by what Aurora gives it. */
function resolved(value: string, tokens: Map<string, string>): string {
    const inner = /var\((--[\w-]+)(?:, ?((?:[^()]|\([^()]*\))*))?\)/;
    let text = value;
    for (let turn = 0; turn < 10 && inner.test(text); turn++) {
        text = text.replace(
            inner,
            (_, name: string, fallback?: string) =>
                tokens.get(name) ?? fallback ?? ''
        );
    }
    return text;
}

function colours(value: string): Rgb[] {
    return (value.match(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b|\bwhite\b/gi) ?? [])
        .map((hex) => (hex === 'white' ? '#ffffff' : hex))
        .map((hex) =>
            hex.length === 4 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex
        )
        .map(
            (hex) =>
                [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb
        );
}

function luminance(colour: Rgb): number {
    const [r, g, b] = colour.map((value) => {
        const s = value / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (light + 0.05) / (dark + 0.05);
}

/** The worst contrast of the ink, every eighth of the way between two stops. */
function worst(ink: Rgb, stops: Rgb[]): number {
    return Math.min(
        ...stops
            .slice(1)
            .flatMap((to, i) =>
                Array.from({ length: 9 }, (_, step) =>
                    contrast(
                        ink,
                        stops[i].map(
                            (from, k) => from + ((to[k] - from) * step) / 8
                        ) as Rgb
                    )
                )
            )
    );
}

/** The last value of `property` among the rules ending with `selector`. */
function declared(sheet: Rule[], selector: string, property: string): string {
    return (
        sheet
            .filter(({ selectors }) =>
                selectors.some((value) => value.endsWith(selector))
            )
            .flatMap(({ body }) => [
                ...body.matchAll(new RegExp(`\\s${property}: ([^;]*);`, 'g')),
            ])
            .at(-1)?.[1] ?? ''
    );
}

const EPG = 'libs/ui/epg/src/lib/epg-guide';
const DOWNLOADS = 'libs/portal/downloads/feature/src/lib';
const GRID = 'libs/portal/shared/ui/src/lib/components/grid-list';
const ACTOR = 'libs/ui/shared-portals/src/lib/actor-view';
const XTREAM = 'libs/portal/xtream/feature/src/lib';
const WELCOME =
    'libs/playlist/shared/ui/src/lib/recent-playlists/welcome-account';

describe('the white words on the violet of Aurora', () => {
    // [what, its sheet, the rule of the background, the rule of the words when
    // it is another one, the property of the background when it is another one]
    it.each([
        [
            'the chosen day of the Guide',
            `${EPG}/epg-guide-toolbar.component.scss`,
            '.is-chosen',
        ],
        [
            'the chosen programme of the Guide',
            `${EPG}/epg-guide-row.component.scss`,
            '.epg-guide-row__block.is-focused',
        ],
        [
            'the hours of the chosen programme',
            `${EPG}/epg-guide-row.component.scss`,
            '.epg-guide-row__block.is-focused',
            '.epg-guide-row__block.is-focused .epg-guide-row__time',
        ],
        [
            'the time of now, above the Guide',
            `${EPG}/epg-guide.component.scss`,
            '.epg-guide__now-badge',
        ],
        [
            'the chosen filter of Téléchargements',
            `${DOWNLOADS}/downloads.component.scss`,
            '.downloads__filter.is-selected',
        ],
        [
            'the count of the chosen filter',
            `${DOWNLOADS}/downloads.component.scss`,
            '.downloads__filter.is-selected',
            '.is-selected .downloads__filter-count',
        ],
        [
            'the chosen pill of « Sur le disque »',
            `${DOWNLOADS}/library/download-disk-tab.component.scss`,
            '.is-on',
        ],
        [
            'the count of that pill',
            `${DOWNLOADS}/library/download-disk-tab.component.scss`,
            '.is-on',
            '.is-on .downloads-disk__count',
        ],
        [
            'the open page of the Réglages',
            'apps/web/src/app/settings/settings-page-head.component.scss',
            '.active',
            '.active',
            'background-image',
        ],
        [
            'the chosen pill of an actor',
            `${ACTOR}/actor-view.component.scss`,
            '--chosen',
        ],
        [
            'the badge of the title one came from',
            `${ACTOR}/actor-view.component.scss`,
            '--origin',
        ],
        [
            'the chosen pill of the new titles',
            `${XTREAM}/new-titles/xtream-new-titles-page.component.scss`,
            '.new-titles__chip.is-on',
        ],
        [
            '« Lancer quand même » of a full account',
            `${XTREAM}/account-full/account-full-sheet.component.scss`,
            '.account-full-sheet__pill',
        ],
        [
            'the chosen tab of the first account',
            `${WELCOME}/welcome-account.component.scss`,
            '.is-active',
        ],
        [
            'the tick of the first account',
            `${WELCOME}/welcome-account.component.scss`,
            '.welcome-french__input:checked + .welcome-french__box',
        ],
        [
            '« 4K » on a poster',
            `${GRID}/grid-list-aurora.scss`,
            '.grid-card-tag--4k',
            '.grid-card-tag',
        ],
        [
            '« 4K » after the name of a channel',
            `${GRID}/grid-list-tiles.scss`,
            '.channel-tile-4k',
        ],
        [
            '« 4K » in the rows of the Accueil',
            'libs/workspace/dashboard/feature/src/lib/rails/dashboard-rail.component.scss',
            '.rail__art-tag--4k',
            '.rail__art-tag',
        ],
        [
            // 3R-VIOLET-TUNE-ACTIF-ROUGE-MASTER-F1: back on the old end with
            // the player's new look (19 Dec 2026), its white wheel at 3.88:1.
            'the white wheel of the open player settings',
            'libs/ui/playback/src/lib/player-controls/player-controls.component.scss',
            ':host :is(.player-controls__tune--active)',
            ':host :is(button[mat-icon-button]) mat-icon',
        ],
    ])(
        '%s reads at 4.5:1',
        (_, path, back, words = back, property = 'background') => {
            const sheet = rules(path);
            const tokens = new Map([...THEME, ...auroraTokens(sheet)]);
            const stops = colours(
                resolved(declared(sheet, back, property), tokens)
            );
            const [ink] = colours(
                resolved(declared(sheet, words, 'color'), tokens)
            );

            expect(stops.length).toBeGreaterThanOrEqual(2);
            expect(ink).toEqual([255, 255, 255]);
            expect(worst(ink, stops)).toBeGreaterThanOrEqual(4.5);
        }
    );

    it('leaves the count of a chosen pill of the new titles whole', () => {
        const sheet = rules(
            `${XTREAM}/new-titles/xtream-new-titles-page.component.scss`
        );
        expect(declared(sheet, '.new-titles__chip.is-on b', 'opacity')).toBe(
            '1'
        );
    });

    it('is the only violet of what is chosen: no sheet copies the old one', () => {
        const old = /120deg, ?#6a5cff, ?#(?:9d5cff|ff6cab)\)/i;
        const copies = ['apps/web/src', 'libs'].flatMap((folder) =>
            readdirSync(resolve(ROOT, folder), {
                recursive: true,
                encoding: 'utf8',
            })
                .filter((file) => /(?<!\.spec)\.(?:scss|ts|html)$/.test(file))
                .filter((file) => !/node_modules|[\\/]dist[\\/]/.test(file))
                .map((file) => join(folder, file))
                .filter((file) =>
                    old.test(readFileSync(resolve(ROOT, file), 'utf8'))
                )
        );
        expect(copies).toEqual([]);
    });
});
