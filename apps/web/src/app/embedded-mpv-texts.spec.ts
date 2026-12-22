import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/*
 * 3R-LECTEURS-MPV-CLES-I18N (C318 c): the embedded MPV left the app
 * (3R-LECTEURS-HTML5-SEUL, its web part), so the texts only it read leave
 * fr.json and en.json with it. The rest of the EMBEDDED_MPV.PLAYER group
 * stays: the HTML5 player's controls read it (player-controls.component.html,
 * player-settings-panel.component.html).
 */
// The web tests run as ES modules (no __dirname): from the workspace root, as
// Nx runs them, or from apps/web — as welcome-account-texts.spec.ts finds them.
const roots = [process.cwd(), resolve(process.cwd(), '../..')];
const root =
    roots.find((candidate) =>
        existsSync(join(candidate, 'apps/web/src/assets/i18n/fr.json'))
    ) ?? roots[0];
const i18n = join(root, 'apps/web/src/assets/i18n');

type Texts = Record<string, unknown>;
const read = (language: 'fr' | 'en'): Texts =>
    JSON.parse(readFileSync(join(i18n, `${language}.json`), 'utf8'));

/** The value at a dotted key, or undefined. */
function at(texts: Texts, dotted: string): unknown {
    let value: unknown = texts;
    for (const part of dotted.split('.')) {
        if (value === null || typeof value !== 'object') return undefined;
        value = (value as Texts)[part];
    }
    return value;
}

/** The texts only the embedded MPV read: its choice, its settings, its own player states. */
const LEFT_WITH_IT = [
    'SETTINGS.PLAYER_EMBEDDED_MPV',
    'SETTINGS.EMBEDDED_MPV_NOTICE_TITLE',
    'SETTINGS.EMBEDDED_MPV_NOTICE_DESCRIPTION',
    'SETTINGS.EMBEDDED_MPV_FRAME_COPY',
    'SETTINGS.EMBEDDED_MPV_FRAME_COPY_DESCRIPTION',
    'SETTINGS.EMBEDDED_MPV_FRAME_COPY_RESTART',
    'SETTINGS.EMBEDDED_MPV_EXTRA_OPTIONS',
    'SETTINGS.EMBEDDED_MPV_EXTRA_OPTIONS_DESCRIPTION',
    'SETTINGS.EMBEDDED_MPV_EXTRA_OPTIONS_HINT',
    'SETTINGS.EMBEDDED_MPV_EXTRA_OPTIONS_INVALID_LINES',
    'SETTINGS.EMBEDDED_MPV_EXTRA_OPTIONS_FORBIDDEN_KEYS',
    'SETTINGS.EMBEDDED_MPV_AUTO_RECONNECT',
    'SETTINGS.EMBEDDED_MPV_AUTO_RECONNECT_DESCRIPTION',
    'EMBEDDED_MPV.PLAYER.STALLED',
    'EMBEDDED_MPV.PLAYER.PLAYBACK_FAILED',
    'EMBEDDED_MPV.PLAYER.RECONNECTING',
    'EMBEDDED_MPV.PLAYER.STREAM_ENDED',
    'EMBEDDED_MPV.PLAYER.CHECKING_SUPPORT',
    'EMBEDDED_MPV.PLAYER.FRAME_VIEW_FAILED',
    'EMBEDDED_MPV.PLAYER.LOADING_STREAM',
    'EMBEDDED_MPV.PLAYER.TRACK_DEFAULT',
    'EMBEDDED_MPV.PLAYER.AUDIO_TRACK_FALLBACK',
    'EMBEDDED_MPV.PLAYER.ASPECT_TOOLTIP',
];

describe('the embedded MPV texts (3R-LECTEURS-MPV-CLES-I18N)', () => {
    const fr = read('fr');
    const en = read('en');

    it('keeps none of the texts only the embedded MPV read', () => {
        expect(LEFT_WITH_IT).toHaveLength(23);
        for (const texts of [fr, en]) {
            expect(
                LEFT_WITH_IT.filter((key) => at(texts, key) !== undefined)
            ).toEqual([]);
        }
    });

    it('names no setting after the embedded MPV any more', () => {
        for (const texts of [fr, en]) {
            const settings = Object.keys(at(texts, 'SETTINGS') as Texts);
            expect(settings.length).toBeGreaterThan(100);
            expect(settings.filter((key) => /EMBEDDED_MPV/.test(key))).toEqual(
                []
            );
        }
    });

    it('keeps the player texts the HTML5 controls read, alike in both languages', () => {
        for (const texts of [fr, en]) {
            for (const key of [
                'EMBEDDED_MPV.PLAYER.PAUSE',
                'EMBEDDED_MPV.PLAYER.VOLUME',
                'EMBEDDED_MPV.PLAYER.QUALITY_AUTO',
            ]) {
                expect(typeof at(texts, key)).toBe('string');
            }
        }
        const names = (texts: Texts) =>
            Object.keys(at(texts, 'EMBEDDED_MPV.PLAYER') as Texts).sort();
        expect(names(fr)).toEqual(names(en));
    });
});
