import type {
    TmdbCardTitleCandidate,
    TmdbCardTitleVerdict,
} from '@iptvnator/shared/interfaces';
import type { ProviderSheetRead } from '@iptvnator/shared/tmdb';
import { askCardTitle } from './tmdb-title-choice';

type CardTitleApi = Parameters<typeof askCardTitle>[0];

/**
 * What the cards' pass lends what names cards outside its passes — the
 * posters asked by number (C161 c), a sheet's French name (C419 A).
 */
export interface CardNamesLent {
    /** True while the cards may wear names (TMDB on, the app in French), not stopped. */
    readonly live: () => boolean;
    /** Whether the card of that provider's name wears a name now. */
    readonly worn: (title: string) => boolean;
    /** The verdicts written, the cards and the search following; never `[]`. */
    readonly write: (verdicts: TmdbCardTitleVerdict[]) => Promise<void>;
}

type SheetBridge = Pick<
    NonNullable<Window['electron']>,
    'dbGetTmdbCardProviderSheet'
>;

/** What a pass's TMDB client answers once the pass is no longer wanted. */
export class CardTitlesPassStopped extends Error {
    constructor() {
        super('The French-names pass is no longer wanted');
        this.name = 'CardTitlesPassStopped';
    }
}

/**
 * C204 c: the TMDB client of one pass. Each request first asks whether the
 * pass is still wanted — not stopped, TMDB on, the app in French —: none
 * leaves after, even in the middle of a card (a provider's sheet can take
 * 15 s); the card's own asking then fails, and nothing of it is written.
 */
export function whileWanted(
    api: CardTitleApi,
    wanted: () => boolean
): CardTitleApi {
    const ask = <R>(request: () => Promise<R>): Promise<R> =>
        wanted() ? request() : Promise.reject(new CardTitlesPassStopped());
    const withCredits = api.getMovieWithCredits;
    return {
        searchMovie: (...args: Parameters<CardTitleApi['searchMovie']>) =>
            ask(() => api.searchMovie(...args)),
        searchTv: (...args: Parameters<CardTitleApi['searchTv']>) =>
            ask(() => api.searchTv(...args)),
        getPosterFiles: (...args: Parameters<CardTitleApi['getPosterFiles']>) =>
            ask(() => api.getPosterFiles(...args)),
        getMovieSummary: (
            ...args: Parameters<CardTitleApi['getMovieSummary']>
        ) => ask(() => api.getMovieSummary(...args)),
        getTvAiring: (...args: Parameters<CardTitleApi['getTvAiring']>) =>
            ask(() => api.getTvAiring(...args)),
        ...(withCredits
            ? {
                  getMovieWithCredits: (
                      ...args: Parameters<typeof withCredits>
                  ) => ask(() => withCredits.apply(api, args)),
              }
            : {}),
    };
}

/**
 * C204 c: one pass's provider sheets. A film's is asked of the main process
 * (`dbGetTmdbCardProviderSheet`: a shown row's account reads it, only its
 * `info` comes back) when its search leaves namesakes tied, never once the
 * pass is no longer wanted; a series has none; an older main, none at all.
 * A sheet not read — no answer, an HTTP error, no `info` — counts as none,
 * and is said once in the pass, not once per card.
 */
export function passSheets(
    bridge: SheetBridge,
    wanted: () => boolean
): (candidate: TmdbCardTitleCandidate) => ProviderSheetRead | undefined {
    let told = false;
    const tell = (why: unknown) => {
        if (told) return;
        told = true;
        console.warn('[C204 c] provider sheet unread (once a pass):', why);
    };
    return (candidate) => {
        if (candidate.type !== 'movie' || !bridge.dbGetTmdbCardProviderSheet)
            return undefined;
        return async () => {
            const read = bridge.dbGetTmdbCardProviderSheet;
            if (!read || !wanted()) return null;
            let sheet: Awaited<ReturnType<typeof read>>;
            try {
                sheet = await read(candidate.title);
            } catch (error) {
                tell(error);
                return null;
            }
            if (!sheet) return null;
            if ('failed' in sheet) {
                tell(sheet.failed);
                return null;
            }
            return sheet.info;
        };
    };
}

/**
 * C204 c: what one pass asks its cards with — its TMDB client and its films'
 * sheets, both silent once the pass is no longer wanted —, made once a pass
 * (a sheet not read is said once a pass).
 */
export interface PassAsking {
    readonly wanted: () => boolean;
    readonly card: (
        candidate: TmdbCardTitleCandidate
    ) => ReturnType<typeof askCardTitle>;
}

export function passAsking(
    api: CardTitleApi,
    apiKey: () => Parameters<typeof askCardTitle>[1],
    bridge: SheetBridge,
    wanted: () => boolean
): PassAsking {
    const client = whileWanted(api, wanted);
    const sheetOf = passSheets(bridge, wanted);
    return {
        wanted,
        card: (candidate) =>
            askCardTitle(
                client,
                apiKey(),
                candidate,
                undefined,
                sheetOf(candidate)
            ),
    };
}
