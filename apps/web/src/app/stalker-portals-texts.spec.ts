import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/*
 * « Portails Stalker » (C546 D; Hugo, 14 Dec 2026 at 13:28: « juste le
 * désactiver […] dans un paramètre », 13:35: « Je valide pour Stalker »):
 * Stalker hides everywhere until switched on or a portal is there. The
 * texts every library shows — Settings' descriptions, the empty favorites —
 * say « your accounts » (Xtream and Stalker are accounts in the app, #29),
 * right with the setting on or off. The setting's own row says what it does.
 */
// The web tests run as ES modules (no __dirname): from the workspace root, as
// Nx runs them, or from apps/web — as french-tu.spec.ts finds them.
const candidates = [
    resolve(process.cwd(), 'apps/web/src/assets/i18n'),
    resolve(process.cwd(), 'src/assets/i18n'),
];
const directory =
    candidates.find((candidate) => existsSync(join(candidate, 'fr.json'))) ??
    candidates[0];

function textAt(json: unknown, key: string): string {
    const value = key
        .split('.')
        .reduce<unknown>(
            (node, part) => (node as Record<string, unknown>)?.[part],
            json
        );
    if (typeof value !== 'string') {
        throw new Error(`${key}: no text`);
    }
    return value;
}

const SHOWN_WITHOUT_A_PORTAL = [
    'SETTINGS.PORTAL_CONNECTIVITY_GUARD_DESCRIPTION',
    'SETTINGS.SERIES_AUTOPLAY_DESCRIPTION',
    'SETTINGS.IMPORT_EXPORT_DATA_DESCRIPTION',
    'SETTINGS.REMOVE_ALL_DESCRIPTION',
    'WORKSPACE.GLOBAL_FAVORITES.EMPTY_HINT',
];

describe.each(['en', 'fr'])('« Portails Stalker » texts (%s)', (language) => {
    const json = JSON.parse(
        readFileSync(join(directory, `${language}.json`), 'utf8')
    );

    it.each(SHOWN_WITHOUT_A_PORTAL)(
        '%s never names Stalker, shown without a portal',
        (key) => {
            expect(textAt(json, key)).not.toMatch(/stalker|ministra/i);
        }
    );

    it('names Stalker in the setting that brings it back', () => {
        expect(textAt(json, 'SETTINGS.SHOW_STALKER_PORTALS')).toMatch(
            /stalker/i
        );
        expect(
            textAt(json, 'SETTINGS.SHOW_STALKER_PORTALS_DESCRIPTION')
        ).toMatch(/stalker/i);
        expect(textAt(json, 'SETTINGS.CARD_ACCOUNT_KINDS')).toBeTruthy();
    });
});

it('says « tes comptes » for Xtream and Stalker in French', () => {
    const french = JSON.parse(readFileSync(join(directory, 'fr.json'), 'utf8'));
    for (const key of SHOWN_WITHOUT_A_PORTAL) {
        expect(textAt(french, key)).toMatch(/\btes comptes\b|tous les comptes/);
    }
});
