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
    'EMBEDDED_MPV.PLAYER.NOT_AVAILABLE',
];

const NAMES_A_PLAYER_THAT_LEFT = /\b(MPV|VLC)\b/i;

describe('the embedded MPV texts (3R-LECTEURS-MPV-CLES-I18N)', () => {
    const fr = read('fr');
    const en = read('en');

    it('keeps none of the texts only the embedded MPV read', () => {
        // 23 since 3R-FORMAT-IMAGE-LECTEUR-F1: ASPECT_TOOLTIP came back, read
        // by the HTML5 player's picture format button (it is in the list of
        // the texts these controls read, below).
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
                'EMBEDDED_MPV.PLAYER.ASPECT_TOOLTIP',
            ]) {
                expect(typeof at(texts, key)).toBe('string');
            }
        }
        const names = (texts: Texts) =>
            Object.keys(at(texts, 'EMBEDDED_MPV.PLAYER') as Texts).sort();
        expect(names(fr)).toEqual(names(en));
    });

    // 3R-RECOMMENCER-PAS-A-ZERO-F1 (Hugo, 22 Dec 2026 at 09:31: « Et me dit
    // recommencer à X heures alors que il doit recommencer à 0 »): the player
    // writes « <RESUMED_AT> 1:23:45 <RESTART_FROM_START> » in one line; each
    // part names its own second, or the button reads as going to the first.
    it('says in the resume bandeau where the film resumes and that starting over is 0:00', () => {
        expect(at(fr, 'EMBEDDED_MPV.PLAYER.RESUMED_AT')).toBe('Tu reprends à');
        expect(at(fr, 'EMBEDDED_MPV.PLAYER.RESTART_FROM_START')).toBe(
            'Recommencer à 0:00'
        );
    });

    it('names MPV or VLC in no stream-format help (3R-LECTEURS-TEXTES-MPV-RESTANTS-F4)', () => {
        for (const texts of [fr, en]) {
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
    // code that showed them. The two button texts (OPENING_IN, STOP) left
    // after them (3R-INUTILE-RELEVE-F5, lot 4): the button state that named
    // them is gone, no code shows them, and tools/i18n/check-unused.mjs
    // refuses a text no code shows. The group that follows it in the files
    // is still there: the absence is read in the real texts.
    it('keeps no text of an outside MPV or VLC: the whole group left (P18f E2, 3R-INUTILE-RELEVE-F5)', () => {
        for (const texts of [fr, en]) {
            expect(at(texts, 'EXTERNAL_PLAYER')).toBeUndefined();
            expect(typeof at(texts, 'HOSTED_SERVER.TITLE')).toBe('string');
        }
    });
});
