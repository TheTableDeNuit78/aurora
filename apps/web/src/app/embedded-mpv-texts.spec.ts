import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/*
 * 3R-LECTEURS-MPV-CLES-I18N (C318 c): the embedded MPV left the app
 * (3R-LECTEURS-HTML5-SEUL, its web part), so the texts only it read leave
 * fr.json and en.json with it. The rest of the EMBEDDED_MPV.PLAYER group
 * stays: the HTML5 player's controls read it (player-controls.component.html,
 * player-settings-panel.component.html).
 *
 * 3R-LECTEURS-TEXTES-MPV-RESTANTS-F4: the last texts that still named MPV or
 * VLC. The keyboard shortcuts drive the HTML5 player
 * (html-video-player.component.html mounts its controls, whose
 * ControlsShortcuts read the keys), so their labels stay, without « MPV » —
 * and so does the stream-format help. EMBEDDED_MPV.PLAYER.NOT_AVAILABLE was
 * read by no code, and XTREAM.RESUME_TOOLTIP was the resume hint of an
 * outside player (start over through « ⋯ »): only RESUME_TOOLTIP_INLINE is
 * read (vod-details-hero.presenter.ts).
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
    'EMBEDDED_MPV.PLAYER.NOT_AVAILABLE',
];

/** The four shortcuts that once named the embedded MPV: they drive the HTML5 player. */
const PLAYER_SHORTCUTS = [
    'PLAY_PAUSE',
    'TOGGLE_FULLSCREEN',
    'SEEK',
    'CLOSE_PLAYER_POPOVERS',
];
const NAMES_A_PLAYER_THAT_LEFT = /\b(MPV|VLC)\b/i;

describe('the embedded MPV texts (3R-LECTEURS-MPV-CLES-I18N)', () => {
    const fr = read('fr');
    const en = read('en');

    it('keeps none of the texts only the embedded MPV read', () => {
        expect(LEFT_WITH_IT).toHaveLength(24);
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

    it('names MPV or VLC in no keyboard shortcut and no stream-format help: the keys drive the HTML5 player (3R-LECTEURS-TEXTES-MPV-RESTANTS-F4)', () => {
        for (const texts of [fr, en]) {
            const items = at(texts, 'WORKSPACE.SHORTCUTS.ITEMS') as Texts;
            expect(Object.keys(items).length).toBeGreaterThan(10);
            for (const key of PLAYER_SHORTCUTS) {
                expect(typeof items[key]).toBe('string');
            }
            expect(
                Object.entries(items)
                    .filter(([, text]) =>
                        NAMES_A_PLAYER_THAT_LEFT.test(String(text))
                    )
                    .map(([key]) => key)
            ).toEqual([]);
            const help = at(texts, 'SETTINGS.STREAM_FORMAT_DESCRIPTION');
            expect(typeof help).toBe('string');
            expect(String(help)).not.toMatch(NAMES_A_PLAYER_THAT_LEFT);
        }
    });

    it('keeps only the resume hint of the app player (3R-LECTEURS-TEXTES-MPV-RESTANTS-F4)', () => {
        for (const texts of [fr, en]) {
            expect(at(texts, 'XTREAM.RESUME_TOOLTIP')).toBeUndefined();
            expect(typeof at(texts, 'XTREAM.RESUME_TOOLTIP_INLINE')).toBe(
                'string'
            );
        }
    });

    // P18f E2: MPV and VLC can no longer be launched from the app, so their
    // launch and session errors (EXTERNAL_PLAYER.ERRORS) left with the page
    // code that showed them. The two button texts stay: the button state
    // still names them (external-playback-button-state.ts, kept with the TV
    // cast code, on hold).
    it('keeps no error text of an outside MPV or VLC, only the button texts (P18f E2)', () => {
        for (const texts of [fr, en]) {
            expect(at(texts, 'EXTERNAL_PLAYER.ERRORS')).toBeUndefined();
            expect(
                Object.keys(at(texts, 'EXTERNAL_PLAYER') as Texts).sort()
            ).toEqual(['OPENING_IN', 'STOP']);
        }
    });
});
