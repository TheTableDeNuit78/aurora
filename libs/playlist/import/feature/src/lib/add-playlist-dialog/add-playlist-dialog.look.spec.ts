import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// 3R-ECRANS-IPTVNATOR (Hugo, 19 Dec 2026 at 01:12): « Ajouter une playlist »
// was still IPTVnator's: six tiles with icons, a large drop zone, cards with a
// violet icon. Its models are the app's own: the kinds and the fields of
// « Ajoute ton abonnement », the frames of a channel's details. Measured in
// the real sheets.
const ROOT = process.cwd();
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};
const sheet = (path: string): string =>
    compile(resolve(ROOT, path), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    })
        .css.replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s+/g, ' ');

const FORMS = 'libs/playlist/import/feature/src/lib';
const form = (name: string): string =>
    sheet(`${FORMS}/${name}/${name}.component.scss`);
const html = (name: string): string =>
    readFileSync(
        resolve(ROOT, FORMS, `${name}/${name}.component.html`),
        'utf8'
    );

const DIALOG = form('add-playlist-dialog');
const DROP = form('file-upload');
const DETECTED = form('auto-import');
const LINK = form('url-upload');
const STALKER = form('stalker-portal-import');
const WELCOME = sheet(
    'libs/playlist/shared/ui/src/lib/recent-playlists/welcome-account/welcome-account.component.scss'
);
const DETAILS = sheet(
    'libs/ui/components/src/lib/channel-list-container/channel-details-dialog/channel-details-dialog.component.scss'
);

/** What the rules of `css` that name exactly `selector` declare. */
function style(css: string, selector: string): Record<string, string> {
    const found: Record<string, string> = {};
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!selectors.split(',').some((one) => one.trim() === selector)) {
            continue;
        }
        for (const line of body.split(';')) {
            const colon = line.indexOf(':');
            if (colon > 0) {
                found[line.slice(0, colon).trim()] = line
                    .slice(colon + 1)
                    .trim();
            }
        }
    }
    return found;
}

const pick = (
    from: Record<string, string>,
    names: string[]
): Record<string, string | undefined> =>
    Object.fromEntries(names.map((name) => [name, from[name]]));

describe('« Ajouter une playlist » is drawn as the rest of Aurora', () => {
    it('its ways are the kinds of « Ajoute ton abonnement »', () => {
        const track = ['display', 'gap', 'padding'];
        expect(pick(style(DIALOG, '.apd-method-grid'), track)).toEqual(
            pick(style(WELCOME, '.welcome-account__kinds'), track)
        );
        const pill = ['border-radius', 'background', 'color', 'white-space'];
        const theirs = style(WELCOME, '.welcome-kind');
        expect(theirs['border-radius']).toBe('999px');
        expect(pick(style(DIALOG, '.apd-method'), pill)).toEqual(
            pick(theirs, pill)
        );
        const chosen = style(WELCOME, '.welcome-kind.is-active');
        expect(chosen['background']).toContain('--app-chosen-bg');
        expect(style(DIALOG, '.apd-method.is-active')).toEqual(chosen);
    });

    it('its ways wrap inside their track, a finger high on a phone', () => {
        expect(style(DIALOG, '.apd-method-grid')['flex-wrap']).toBe('wrap');
        const phone = DIALOG.slice(DIALOG.indexOf('max-width: 600px'));
        expect(phone).toMatch(/^[^{]*\{ \.apd-method \{ min-height: 44px; \}/);
    });

    it('a way has a name that fits its pill, in French too', () => {
        const french = JSON.parse(
            readFileSync(
                resolve(ROOT, 'apps/web/src/assets/i18n/fr.json'),
                'utf8'
            )
        ).HOME.ADD_PLAYLIST as Record<string, string>;
        const names = Object.keys(french)
            .filter((key) => /^METHOD_\w+_LABEL$/.test(key))
            .filter((key) => key !== 'METHOD_GROUP_LABEL')
            .map((key) => french[key]);
        expect(names).toHaveLength(6);
        expect(names.filter((name) => name.length > 14)).toEqual([]);
    });

    it('a chosen file sits in the box of a field', () => {
        const field = style(WELCOME, '.welcome-field__box');
        const file = style(DROP, '.file-selected');
        expect(file['border-radius']).toBe(field['border-radius']);
        expect(file['min-height']).toBe(field['height']);
        expect(file['border']).toBe('1px solid var(--app-line-strong)');
        expect(style(DROP, '.file-drop')).toMatchObject({
            border: '1px dashed var(--app-line-strong)',
            'border-radius': field['border-radius'],
            background: file['background'],
        });
    });

    it('what is detected, and the Xtream hint, have the frame of a channel’s details', () => {
        const frame = ['border', 'border-radius'];
        const theirs = pick(
            style(DETAILS, '.channel-dialog__section dl'),
            frame
        );
        expect(theirs['border']).toBe('1px solid var(--app-separator)');
        expect(pick(style(DETECTED, '.auto-import__candidate'), frame)).toEqual(
            theirs
        );
        expect(pick(style(LINK, '.xtream-suggestion'), frame)).toEqual(theirs);

        const name = ['flex', 'color'];
        expect(pick(style(DETECTED, '.auto-import__row dt'), name)).toEqual(
            pick(style(DETAILS, '.channel-dialog__row dt'), name)
        );
        const value = ['color', 'overflow-wrap', 'min-width'];
        expect(pick(style(DETECTED, '.auto-import__row dd'), value)).toEqual(
            pick(style(DETAILS, '.channel-dialog__row dd'), value)
        );
    });

    it.each([
        [
            'the guide',
            DIALOG,
            '.apd-epg-option mat-checkbox',
            '.apd-epg-option p',
        ],
        [
            'the device IDs',
            STALKER,
            '.derive-device-ids mat-checkbox',
            '.derive-device-ids__note',
        ],
    ])(
        '%s: the app’s own box, its note under its words',
        (_, css, box, note) => {
            expect(style(css, `${box} ::ng-deep .mdc-checkbox`)['width']).toBe(
                '18px'
            );
            expect(
                style(css, `${box} ::ng-deep .mdc-label`)[
                    'padding-inline-start'
                ]
            ).toBe('10px');
            expect(style(css, note)['padding-inline-start']).toBe('28px');
        }
    );

    it('nothing is left of the tiles, their icons and their shadows', () => {
        expect(DIALOG + DROP + DETECTED + LINK + STALKER).not.toMatch(
            /box-shadow|scale\(|--mat-sys|letter-spacing: (?!0;)|--app-widget-header-border/
        );
        for (const name of [
            'add-playlist-dialog',
            'auto-import',
            'url-upload',
            'text-import',
        ]) {
            expect(html(name)).not.toContain('<mat-icon');
        }
        // The cross that takes the file away is the only icon left there.
        expect(html('file-upload').match(/<mat-icon/g)).toHaveLength(1);
    });
});
