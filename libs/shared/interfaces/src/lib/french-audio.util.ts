/**
 * « Aucun film français caché » (C142 a, Hugo, 25 Nov 2026 at 16:22,
 * « C142A » ; 16:15: « je ne veux pas cacher un film en fr »): what a title
 * hidden by "Show French content only" says of its sound, without opening
 * any stream (16:06: « pour les trucs qui ont besoin du flux ne le fait
 * pas »). Two sources, both adapted from the old Aurora:
 * - its name: « EN - … (FRENCH ENG-SUB) », « AR - … (FR) », « ES - …
 *   [MULTI-AUDIO] » (`src/shared/langue.ts`, `candidatALaPiste`, D818);
 * - its provider sheet (`get_vod_info`, `get_series_info`), which keeps the
 *   server's ffprobe report of the audio (`src/main/xtream/client.ts`,
 *   `pistesAudio`, D818, D1109): the language of ONE track, the last, and,
 *   through its `index`, how many there are.
 * Measured on Hugo's provider, 25 Nov 2026 at 17:00 (200 sheets,
 * `notes/fenetre-1-25nov/langue/essai-200-fiches.txt`): every sheet answered,
 * 0.91 s each with the pause; 121 of 200 name no language at all.
 */
import { titleLanguageLabel } from './content-language.util';

/**
 * A word of a French version after a foreign title's tag, wherever it is:
 * TRUEFRENCH, VF and its kinds, MULTI (MULTI-AUDIO, MULTIAUDIO), « (FR) » /
 * « [VF] », or Quebec's, « (QC) », « (Québec) », « [FR-CA] » (Hugo, 20 Dec
 * 2026 at 01:31: « une piste francophone pas que francais mais aussi
 * quebecois on le met dans fr »). Never a subtitle: VOSTFR, SUBFRENCH,
 * « FRENCH SUB », « SUB FRENCH », MULTISUB(S), « MULTI-SUBS ».
 */
const FRENCH_AUDIO_MARK =
    /(?<![\p{L}\d])(?:TRUEFRENCH|VFF|VFQ|VFI|VFB|VF|MULTI(?:[- ]?AUDIO)?)(?![\p{L}\d])|[([]\s*(?:FR|VF|QC|CAFR|FR[-_ ]?CA|QU[EÉ]B[EÉ]C(?:OISE?)?)\s*[)\]]/iu;

const FRENCH_WORD = String.raw`(?<![\p{L}\d])FRENCH(?![\p{L}\d])`;
/**
 * S1-13: « French » is a word of many titles — « French Kiss », « The French
 * Montana Story », « The Bus: A French Football Mutiny », 7 of the 23 titles
 * « Aussi en français » showed on Hugo's provider (25 Nov 2026 at 21:13), each
 * sheet naming no language. It says a version only as the provider's tag: in
 * brackets (« (FRENCH ENG-SUB) »), after the year (« Heat (1995) FRENCH »), or
 * closing the name, nothing but tags after it (« Heat FRENCH (1995) »).
 */
const FRENCH_VERSION_TAG = new RegExp(
    String.raw`[([][^()[\]]*${FRENCH_WORD}[^()[\]]*[)\]]` +
        String.raw`|[([]\s*(?:19|20)\d{2}\s*[)\]].*${FRENCH_WORD}` +
        String.raw`|${FRENCH_WORD}(?:\s*[([][^()[\]]*[)\]])*\s*$`,
    'iu'
);
const SUBTITLE_MARK =
    /(?<![\p{L}\d])(?:VOSTFR|SUBFRENCH|FRENCH[- ]SUBS?|SUBS?[- ]FRENCH|MULTI[- ]?SUBS?)(?![\p{L}\d])/iu;

const SUBTITLE_MARKS = new RegExp(SUBTITLE_MARK.source, 'giu');

/**
 * Does a title's name, past its language tag, say it is heard in French?
 * Asked only of titles "Show French content only" hides (by their tag or
 * their category). « EN - Minimum Security (MULTI) (2026) (FR) » yes,
 * « Asterix Obelix The Middle Kingdom (FRENCH ENG-SUB) » yes, « EN - The
 * Rebellious FRENCH Sub English » no (a subtitle), « EN - TYSON
 * (MULTI-SUBS) » no; « PL - FRENCH GIRL (2024) » and « AR - French Kiss
 * (1995) » no — a word of the title (S1-13); only their sheet can say.
 */
export function nameSaysFrenchAudio(title: string | null | undefined): boolean {
    // Most names hold none of these letters: no regular expression for them.
    if (!title || !/fr|vf|multi|qc|qu[eé]b/i.test(title)) return false;
    const rest = titleLanguageLabel(title).name.replace(SUBTITLE_MARKS, ' ');
    return FRENCH_AUDIO_MARK.test(rest) || FRENCH_VERSION_TAG.test(rest);
}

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

/**
 * Where French may hide among the categories hidden for their language: Africa
 * and the Maghreb (C142 a, step 2) — « VOD - AFRICAN [AF] », and the Arabic
 * names of Hugo's provider: « أفلام مغربية » (Moroccan), « تونسية »
 * (Tunisian), « جزائرية » (Algerian), « أمازيغية » (Amazigh). 1,729 of his
 * titles, 25 Nov 2026 (`categories-cachees-1616.txt`).
 */
const AFRICA_OR_MAGHREB =
    /AFRI|MAGHREB|MAROC|MOROC|TUNIS|ALG[EÉ]R|AMAZIGH|BERB|مغرب|تونس|جزائر|أمازيغ|امازيغ/i;

export function isAfricaOrMaghrebCategory(
    name: string | null | undefined
): boolean {
    return !!name && AFRICA_OR_MAGHREB.test(name);
}

/**
 * Two copies of one title: « FR - Heat (2024) » and « EN - Heat (MULTI)
 * (2024) (FR) » — a hidden one whose French copy is shown is not hidden
 * French (C142 a: « sauf si leur version française l'est déjà »). Letters of
 * every script are kept: an Arabic title is not every other Arabic title.
 */
export function titleTwinKey(title: string): string {
    return titleLanguageLabel(title)
        .name.replace(/[([][^)\]]*[)\]]/g, ' ')
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

/** Each account's verdicts, in one app-state row: `aurora:heard-french:<playlistId>`. */
export const HEARD_FRENCH_PREFIX = 'aurora:heard-french:';

/**
 * What the phone app listened to itself in an account (the mobile app, 4.8),
 * whatever the verdict, until a PC has read it: `aurora:phone-listened:<playlistId>`.
 */
export const PHONE_LISTENED_PREFIX = 'aurora:phone-listened:';

/**
 * « Aussi en français »: the category, first in Films and in Séries, that
 * gathers the titles heard in French whose own category stays hidden for
 * its language. Never a database row: far above any real category id.
 */
export const ALSO_IN_FRENCH_CATEGORY_IDS = {
    movies: 2_000_000_001,
    series: 2_000_000_002,
} as const;
export const ALSO_IN_FRENCH_CATEGORY_NAME = 'Aussi en français';

/**
 * A film or a series the PC ranged under « Aussi en français »: heard in
 * French there. The phone, without listening, reads it from the PC's
 * catalog (Hugo, 3 Dec 2026 at 15:08: « je l'a vois pas sur mon tel »).
 */
export function isAlsoInFrenchCategory(
    type: unknown,
    categoryId: unknown
): boolean {
    const id =
        type === 'movie'
            ? ALSO_IN_FRENCH_CATEGORY_IDS.movies
            : type === 'series'
              ? ALSO_IN_FRENCH_CATEGORY_IDS.series
              : null;
    return (
        id !== null &&
        (typeof categoryId === 'number' || typeof categoryId === 'string') &&
        String(categoryId) === String(id)
    );
}

/** What was said of one title, keyed `movie:<xtreamId>` or `series:<xtreamId>`. */
export interface HeardFrenchEntry {
    /** Shown despite "Show French content only". */
    readonly f: boolean;
    readonly v: FrenchAudioVerdict;
    /** The title it was said of: a renamed title is listened to again. */
    readonly n: string;
    /** When its sheet was read (ms); 0 when only its name spoke. */
    readonly t: number;
    /**
     * Its sheet says French is spoken, and nothing of its tracks: its file is
     * worth reading. Kept apart (`heard_french_tracks`), never with the verdict.
     */
    readonly likely?: boolean;
}

export const heardFrenchKey = (
    type: 'movie' | 'series',
    xtreamId: number
): string => `${type}:${xtreamId}`;

const VERDICTS: readonly FrenchAudioVerdict[] = ['french', 'other', 'unknown'];

/** The verdicts of an app-state row; anything unreadable is dropped. */
export function parseHeardFrench(
    raw: string | null | undefined
): Record<string, HeardFrenchEntry> {
    const entries: Record<string, HeardFrenchEntry> = {};
    let value: unknown;
    try {
        value = raw ? JSON.parse(raw) : null;
    } catch {
        return entries;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return entries;
    for (const [key, entry] of Object.entries(
        value as Record<string, unknown>
    )) {
        const { f, v, n, t } = (entry ?? {}) as Partial<
            Record<keyof HeardFrenchEntry, unknown>
        >;
        if (!/^(?:movie|series):\d+$/.test(key) || typeof n !== 'string')
            continue;
        if (!VERDICTS.includes(v as FrenchAudioVerdict)) continue;
        entries[key] = {
            f: f === true,
            v: v as FrenchAudioVerdict,
            n,
            t: Number(t) || 0,
        };
    }
    return entries;
}

/**
 * A title is read once (3R-ECOUTE-NEUFS-RENOMMES, Hugo, 5 Dec 2026 at 13:10:
 * « quand c'est lu, c'est lu. À part si le titre a changé »): a new one, a
 * renamed one, or one only its name showed (t = 0, its sheet never read).
 * A sheet that named no language is not read again a week later, as the old
 * Aurora's was.
 */
export function needsListening(
    entry: HeardFrenchEntry | undefined,
    title: string
): boolean {
    return !entry || entry.n !== title || entry.t === 0;
}

/**
 * A film read before `since`, the first pass of the listening that keeps what
 * a sheet says is spoken (`sheetSaysFrenchSpoken`), and whose sheet named no
 * language of its sound: read once more (Hugo, 20 Dec 2026 at 01:55: « Faudrait
 * voir tous les films et séries qu'il y a dans mon compte […] ils ont un audio
 * français »). The one exception to « quand c'est lu, c'est lu »
 * (`needsListening`). Not the series: their sheets name no country.
 */
export function readBeforeSpokenLanguages(
    entry: HeardFrenchEntry | undefined,
    title: string,
    since: number
): boolean {
    return (
        !!entry &&
        entry.n === title &&
        entry.v === 'unknown' &&
        entry.t > 0 &&
        entry.t < since &&
        !heardAsFrench(entry)
    );
}

/**
 * Shown: its sheet says a French track; or its name says so and its sheet
 * does not say one track of another language (D1109).
 */
export function shownAsFrench(
    verdict: FrenchAudioVerdict,
    named: boolean
): boolean {
    return verdict === 'french' || (named && verdict !== 'other');
}

/**
 * Does a kept verdict show its title, by today's rule? Its `f` is what the
 * listening wrote — `shownAsFrench(v, nameSaysFrenchAudio(n))` under the rule
 * of that day —, so it is weighed again from its verdict and its name: a rule
 * made better (S1-13) shows or hides at once, without the title being
 * listened to again (`needsListening`).
 */
export function heardAsFrench(entry: HeardFrenchEntry): boolean {
    return shownAsFrench(entry.v, nameSaysFrenchAudio(entry.n));
}
