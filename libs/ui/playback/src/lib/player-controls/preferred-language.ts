import { InjectionToken, Signal } from '@angular/core';
import { saysQuebec } from '../web-video-support/french-audio-versions';
import { saysForced } from '../web-video-support/web-video-film-subtitles.auto';
import type { PlayerTrack } from './player-controls.model';

/**
 * Idea 36 (CHOISIES.md:169-172): the audio and subtitle languages chosen in
 * the settings — ISO 639-1 codes, `''` for none. The track in that language
 * plays from the start, unless the title remembers another one (idea 35).
 */
export interface PlayerPreferredLanguages {
    readonly audio: Signal<string>;
    readonly subtitles: Signal<string>;
}

/** Provided by the player view; absent, no language is preferred. */
export const PLAYER_PREFERRED_LANGUAGES =
    new InjectionToken<PlayerPreferredLanguages>('PLAYER_PREFERRED_LANGUAGES');

/**
 * How tracks name the languages the settings offer: the 639-1 and 639-2
 * codes, the English, native and French names, and the French release tags.
 */
const LANGUAGE_FORMS: Readonly<Record<string, readonly string[]>> = {
    fr: ['fr', 'fra', 'fre', 'french', 'français', 'francais', 'vf', 'vff'],
    en: ['en', 'eng', 'english', 'anglais'],
    es: ['es', 'spa', 'spanish', 'español', 'espanol', 'espagnol'],
    de: ['de', 'deu', 'ger', 'german', 'deutsch', 'allemand'],
    it: ['it', 'ita', 'italian', 'italiano', 'italien'],
    pt: ['pt', 'por', 'portuguese', 'português', 'portugues', 'portugais'],
    nl: ['nl', 'nld', 'dut', 'dutch', 'nederlands', 'néerlandais'],
    ar: ['ar', 'ara', 'arabic', 'arabe', 'العربية', 'عربي'],
    tr: ['tr', 'tur', 'turkish', 'türkçe', 'turkce', 'turc'],
    pl: ['pl', 'pol', 'polish', 'polski', 'polonais'],
    ru: ['ru', 'rus', 'russian', 'русский', 'russe'],
    ja: ['ja', 'jpn', 'japanese', '日本語', 'japonais'],
    ko: ['ko', 'kor', 'korean', '한국어', 'coréen', 'coreen'],
    zh: ['zh', 'zho', 'chi', 'chinese', '中文', 'chinois', 'mandarin'],
    hi: ['hi', 'hin', 'hindi'],
};

/** The French release tags that mean French audio too. */
const FRENCH_TAGS = ['vfq', 'vfi', 'truefrench'];

function formsOf(code: string): readonly string[] {
    return code === 'fr'
        ? [...LANGUAGE_FORMS['fr'], ...FRENCH_TAGS]
        : (LANGUAGE_FORMS[code] ?? []);
}

/** `fr-FR`, `FRE`, ` fr ` → `fr`, `fre`, `fr`: the language, no region. */
function baseLanguage(value: string | undefined): string {
    return (value ?? '').trim().toLowerCase().split(/[-_]/)[0] ?? '';
}

function languageMatches(track: PlayerTrack, code: string): boolean {
    const language = baseLanguage(track.language);
    if (!language) {
        return false;
    }
    const forms = formsOf(code);
    // A code the table does not know: its beginning, as the old app did
    // (« fr » takes « fre »).
    return forms.length ? forms.includes(language) : language.startsWith(code);
}

/**
 * A label names the language when one of its words is a name, a 3-letter
 * code or the « VF » tag of it. A 2-letter code counts only in a short label
 * (« FR », « Audio FR »): in « Version en français », « en » is not English.
 */
function labelMatches(track: PlayerTrack, code: string): boolean {
    const words = track.label
        .toLowerCase()
        .split(/[^\p{L}]+/u)
        .filter(Boolean);
    const forms = formsOf(code);
    return words.some(
        (word) =>
            forms.includes(word) &&
            (word.length > 2 || word === 'vf' || words.length <= 2)
    );
}

/**
 * The track in the preferred language: the first whose language says so,
 * else the first whose label does; none for `''` or when nothing matches.
 */
export function findPreferredTrack(
    tracks: readonly PlayerTrack[],
    preferred: string
): PlayerTrack | undefined {
    const code = baseLanguage(preferred);
    if (!code) {
        return undefined;
    }
    return (
        tracks.find((track) => languageMatches(track, code)) ??
        tracks.find((track) => labelMatches(track, code))
    );
}

/** The tracks in that language: by their language, else by their label. */
function tracksIn(tracks: readonly PlayerTrack[], code: string): PlayerTrack[] {
    const byLanguage = tracks.filter((track) => languageMatches(track, code));
    return byLanguage.length
        ? byLanguage
        : tracks.filter((track) => labelMatches(track, code));
}

/**
 * 3R-ST-PREFERE-FORCEE (the 1, 4 Dec. 2026 at 10:07: « Le Message » MULTI
 * played its English sound under « French Forced », never « French
 * Complet »): the subtitles in the preferred language, read against the
 * `sound` that plays, the way `preferredFilmSubtitle` reads « show
 * subtitles » — over a sound in another language, or one not known, the
 * first track not forced, else a forced one; over a sound in that language,
 * only a forced one: never the full subtitles of the sound that plays.
 */
export function findPreferredSubtitleTrack(
    tracks: readonly PlayerTrack[],
    preferred: string,
    sound: PlayerTrack | undefined
): PlayerTrack | undefined {
    const code = baseLanguage(preferred);
    if (!code) {
        return undefined;
    }
    const own = tracksIn(tracks, code);
    const forced = own.find(isForcedTrack);
    if (sound && tracksIn([sound], code).length) {
        return forced;
    }
    return own.find((track) => !isForcedTrack(track)) ?? forced;
}

/**
 * Idea 16: the full subtitles in that language, whatever the sound says —
 * they are asked because it is not heard.
 */
export function findFullSubtitleTrack(
    tracks: readonly PlayerTrack[],
    language: string
): PlayerTrack | undefined {
    const code = baseLanguage(language);
    return code
        ? tracksIn(tracks, code).find((track) => !isForcedTrack(track))
        : undefined;
}

/**
 * A forced track: its engine says so (3R-ST-FORCEE-HLS: an HLS or DASH flag,
 * the name maybe a bare « Français »), or its name does.
 */
export function isForcedTrack(track: PlayerTrack): boolean {
    return track.forced === true || saysForced(track.label);
}

/** A Quebec track: a `CA` region on its language, or a label that says so. */
function isQuebecTrack(track: PlayerTrack): boolean {
    const region = (track.language ?? '').trim().toLowerCase().split(/[-_]/)[1];
    return region === 'ca' || saysQuebec(track.label);
}

/**
 * The sound to play first in the preferred language: `findPreferredTrack`,
 * but French plays France's version first (C342 a, Hugo, 4 Dec. 2026 at
 * 01:37: « toujours vFF pour français, ici québécois, VFQ ») — a Quebec track
 * (fr-CA, « VFQ ») only when no other French track is there, looked for among
 * the tracks found the same way (`tracksIn`: by language, else by label).
 * Subtitles: `findPreferredSubtitleTrack`.
 */
export function findPreferredAudioTrack(
    tracks: readonly PlayerTrack[],
    preferred: string
): PlayerTrack | undefined {
    const found = findPreferredTrack(tracks, preferred);
    if (!found || baseLanguage(preferred) !== 'fr' || !isQuebecTrack(found)) {
        return found;
    }
    return (
        tracksIn(tracks, 'fr').find((track) => !isQuebecTrack(track)) ?? found
    );
}
