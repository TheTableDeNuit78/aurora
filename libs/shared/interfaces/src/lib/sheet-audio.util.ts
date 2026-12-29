/**
 * What a sound track, and a provider's sheet, say of the language heard. Apart
 * from `french-audio.util`, which the home page reads: only the listening, in
 * the background, needs this, and its code comes with it (4.78).
 */
const wordSet = (list: string): ReadonlySet<string> =>
    new Set(list.trim().split(/\s+/));

/** French, whatever its country, as a language field writes it out. */
const FRENCH_NAMES = wordSet(`
    fr fre fra french francais francaise vf vff vfq vfi vfb truefrench cafr qc
    quebec quebecois quebecoise
`);

/** What may stand beside it: where that French is spoken. */
const FRENCH_PLACES = wordSet(`
    ca canada canadian canadien canadienne france belgium belgian belgique
    belge switzerland swiss suisse luxembourg
`);

/**
 * A track language that says French: ISO 639-1 « fr », ISO 639-2 « fre »
 * (bibliographic) and « fra » (terminology), with a region (« fr-CA »), or
 * the words, Quebec's French as France's (Hugo, 20 Dec 2026 at 01:31):
 * « Québécois », « VFQ », « Canadian French », « Français (Canada) ».
 * « und » says nothing; « frm » is Middle French; « Canadian » alone may be
 * English.
 */
export function isFrenchAudioLanguage(
    code: string | null | undefined
): boolean {
    if (!code) return false;
    if (/^(?:fr|fre|fra)(?:[-_][a-z]{2,3})?$/i.test(code.trim())) return true;
    const said = code
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .split(/[^\p{L}]+/u)
        .filter(Boolean);
    return (
        said.some((word) => FRENCH_NAMES.has(word)) &&
        said.every((word) => FRENCH_NAMES.has(word) || FRENCH_PLACES.has(word))
    );
}

/** French in a track's own title: a version's tag, or the language's name. */
const FRENCH_TRACK_TITLE =
    /(?<![\p{L}\d])(?:TRUEFRENCH|VF[FQIB]?|QC|QU[EÉ]B[EÉ]C(?:OISE?)?|FRENCH|FRAN[CÇ]AISE?)(?![\p{L}\d])/iu;
/** A track title that names French without being a French version. */
const NOT_A_FRENCH_VERSION =
    /VOST|SUBFRENCH|(?<!\p{L})(?:SUB(?:S|TITLES?|BED)?|SOUS[- ]?TITR\p{L}*|COMMENT\p{L}*)(?!\p{L})/iu;

/**
 * A sound track heard in French: its language says so, or its own title
 * (« VFQ », « Québécois », « Français 5.1 »), which wins over a language
 * left out or wrong. A commentary or a mention of subtitles says nothing.
 */
export function isFrenchAudioTrack(
    language: string | null | undefined,
    title: string | null | undefined
): boolean {
    return (
        isFrenchAudioLanguage(language) ||
        (!!title &&
            FRENCH_TRACK_TITLE.test(title) &&
            !NOT_A_FRENCH_VERSION.test(title))
    );
}

/** What a sheet says of a title's audio: the languages written, and how many tracks. */
export interface SheetAudio {
    readonly languages: readonly string[];
    readonly tracks: number;
}

const text = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() ? value.trim() : null;

/**
 * The languages a block's tracks say; « fr » for a track whose title alone
 * says French (`isFrenchAudioTrack`).
 */
function blockLanguages(audio: unknown): string[] {
    const tracks = Array.isArray(audio)
        ? audio
        : audio && typeof audio === 'object'
          ? [audio]
          : [];
    return tracks
        .map(
            (
                track: {
                    tags?: {
                        language?: unknown;
                        LANGUAGE?: unknown;
                        title?: unknown;
                    };
                    language?: unknown;
                } | null
            ) => {
                const language =
                    text(track?.tags?.language) ??
                    text(track?.tags?.LANGUAGE) ??
                    text(track?.language);
                return !isFrenchAudioLanguage(language) &&
                    isFrenchAudioTrack(null, text(track?.tags?.title))
                    ? 'fr'
                    : language;
            }
        )
        .filter((language): language is string => language !== null)
        .map((language) => language.toLowerCase())
        .filter((language) => language !== 'und');
}

/**
 * How many tracks a block describes (D1109): an array's length; for ffprobe's
 * single object, its `index` — libavformat numbers the video 0, so the last
 * audio track's index is their count (107 times out of 107 streams opened by
 * the old Aurora, `PERF.md` O129); an object without one counts one.
 */
function blockTracks(audio: unknown): number {
    if (Array.isArray(audio)) return audio.length;
    if (!audio || typeof audio !== 'object') return 0;
    const index = Number((audio as { index?: unknown }).index);
    return Number.isInteger(index) && index >= 1 ? index : 1;
}

/**
 * The audio a provider sheet describes: a film's `info.audio` and
 * `movie_data.audio`; a series' every episode's `info.audio`, with the
 * episode that has the most tracks.
 */
export function sheetAudio(
    sheet: unknown,
    type: 'movie' | 'series'
): SheetAudio {
    const raw = sheet as {
        info?: { audio?: unknown } | unknown[] | null;
        movie_data?: { audio?: unknown } | null;
        episodes?: Record<string, unknown[]> | unknown[] | null;
    } | null;
    // Loops, not `flat` / `flatMap`: the web app builds this library for ES2018.
    const blocks: unknown[] = [];
    if (type === 'movie') {
        blocks.push(
            raw?.info && !Array.isArray(raw.info)
                ? (raw.info as { audio?: unknown }).audio
                : undefined,
            raw?.movie_data?.audio
        );
    } else {
        // Each season's list of episodes, or, in a flat list, each episode.
        for (const season of Object.values(raw?.episodes ?? {}) as unknown[]) {
            for (const episode of Array.isArray(season) ? season : [season]) {
                blocks.push(
                    (episode as { info?: { audio?: unknown } } | null)?.info
                        ?.audio
                );
            }
        }
    }
    const languages = new Set<string>();
    for (const block of blocks) {
        for (const language of blockLanguages(block)) languages.add(language);
    }
    return {
        languages: [...languages],
        tracks: Math.max(0, ...blocks.map(blockTracks)),
    };
}

/**
 * The verdict on a sheet: `french` when a track it describes is French;
 * `other` when it has ONE track, written in another language (D1109: one
 * track never lied on 77 streams); `unknown` otherwise — no language written
 * (121 sheets of 200), or several tracks whose last is not French: the
 * French one may be another (10 of 23 films in the old Aurora).
 */
export type FrenchAudioVerdict = 'french' | 'other' | 'unknown';

export function frenchAudioVerdict(audio: SheetAudio): FrenchAudioVerdict {
    if (audio.languages.some(isFrenchAudioLanguage)) return 'french';
    return audio.languages.length > 0 && audio.tracks <= 1
        ? 'other'
        : 'unknown';
}

const FRENCH_SPOKEN = /fran[cçksz]|french/i;

/**
 * Does a film's sheet say French is spoken in it? Its `country` holds the
 * languages spoken (« Français », « English, Français »), or the country
 * (« France »). It speaks of the film, not of this file's sound: only a reason
 * to read that one (`soundTracksToRead`). Of 145 films of French origin whose
 * file was read on Hugo's provider (20 Dec 2026 at 03:52), 53 say it and 26 of
 * them are heard in French; 2 are, of the 30 that name another language.
 */
export function sheetSaysFrenchSpoken(sheet: unknown): boolean {
    const info = (sheet as { info?: unknown } | null)?.info;
    const country =
        info && !Array.isArray(info)
            ? (info as { country?: unknown }).country
            : null;
    return typeof country === 'string' && FRENCH_SPOKEN.test(country);
}

/**
 * The TMDB number of a sheet that names no country, else null: TMDB then says
 * the title's original language, as good a reason to read its file as
 * `sheetSaysFrenchSpoken`. Of the same 145 films, 62 sheets name none: all
 * carry their number, and 27 of these films are heard in French. A sheet that
 * names another language gives none: only 2 films of 30 are.
 */
export function sheetTmdbIdWithoutCountry(sheet: unknown): number | null {
    const info = (sheet as { info?: unknown } | null)?.info;
    if (!info || typeof info !== 'object' || Array.isArray(info)) return null;
    const { country, tmdb_id, tmdb } = info as Record<string, unknown>;
    if (country != null && String(country).trim()) return null;
    for (const value of [tmdb_id, tmdb]) {
        const id = String(value ?? '').trim();
        if (/^[1-9]\d{0,9}$/.test(id)) return Number(id);
    }
    return null;
}
