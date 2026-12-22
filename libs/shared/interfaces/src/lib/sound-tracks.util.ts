import {
    isFrenchAudioTrack,
    type FrenchAudioVerdict,
} from './french-audio.util';

/**
 * The sound tracks of a film or an episode itself, not what its sheet says of
 * them (Hugo, 20 Dec 2026 at 01:20: « il y a des titres etranger qui sont dans
 * fr alors que pas de piste audio fr ? on peut eviter ce genre de truc »; his
 * go at 01:25): the sheet keeps one track's language, the last, and 121 of 200
 * name none.
 */
export interface SoundTrack {
    readonly language?: string | null;
    readonly title?: string | null;
}

export interface SoundTracksOfTitle {
    readonly playlistId: string;
    readonly type: 'movie' | 'series';
    /** The film's id, or the series' of the episode. */
    readonly xtreamId: number;
    readonly tracks: readonly SoundTrack[];
    /**
     * Every track of the file. A player lists only those it can play:
     * Chromium leaves AC3 and E-AC3 out, so « eng AAC + fre AC3 » shows no
     * French there. Its French counts; its lack of French is a doubt.
     */
    readonly complete: boolean;
}

/** Codes that name no language: undetermined, several, none, uncoded, local use. */
const NO_LANGUAGE = /^(?:und|mul|zxx|mis|unk|q[a-t][a-z])$/;

/** A track whose language is written: « eng », « nl », « pt-BR »; not « und ». */
function saysItsLanguage(language: string | null | undefined): boolean {
    const code = language?.trim().toLowerCase() ?? '';
    const [primary] = code.split(/[-_]/);
    return /^[a-z]{2,3}$/.test(primary) && !NO_LANGUAGE.test(primary);
}

/**
 * `french` when a track is heard in French, Quebec's included
 * (`isFrenchAudioTrack`); `other` when every track says its language and none
 * is French; `unknown` as soon as one says nothing: it may be the French one.
 */
export function soundTracksVerdict(
    tracks: readonly SoundTrack[]
): FrenchAudioVerdict {
    if (
        tracks.some(({ language, title }) =>
            isFrenchAudioTrack(language, title)
        )
    )
        return 'french';
    return tracks.length > 0 &&
        tracks.every(({ language }) => saysItsLanguage(language))
        ? 'other'
        : 'unknown';
}
