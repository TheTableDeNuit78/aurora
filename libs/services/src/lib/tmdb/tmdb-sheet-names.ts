import {
    CARD_TITLE_LANGUAGE,
    type TmdbCardTitleVerdict,
    type TmdbMediaType,
} from '@iptvnator/shared/interfaces';
import { cardTitleOfMatch } from '@iptvnator/shared/tmdb';
import type { CardNamesLent } from './tmdb-card-title-pass';

/**
 * C419 A (3R-RECHERCHE-NOM-FR-FICHE-F5; Hugo, 8 Dec 2026 at 22:05: « pk c'est
 * ecrit venimeuses sur la fiche mais le nom du titre est crawlers donc en
 * anglais et quand je cherche venimeuses je ne trouve pas » ; 22:37 : « 419 ca
 * serait pas mieux B A? »): what a sheet just read of TMDB — its match's
 * number, its name and original in the language it was read in —, for the
 * provider's list name it was opened on. The cards' pass hears it, so a card
 * TMDB left without a French name (« FR - Crawlers (2026) », matched before
 * TMDB had one) takes the sheet's (« Venimeuses ») at once, and the search
 * finds it: nothing more is asked of TMDB.
 */
export interface TmdbSheetNameHeard {
    readonly mediaType: TmdbMediaType;
    /** The provider's list name of the sheet's item (« FR - Crawlers (2026) »). */
    readonly title: string;
    readonly tmdbId: number;
    /** TMDB's name in `language` (`title` of a film, `name` of a series). */
    readonly name: string;
    readonly original?: string;
    /** The language the sheet's TMDB page was read in. */
    readonly language: string;
}

type SheetNameListener = (heard: TmdbSheetNameHeard) => void;
let listener: SheetNameListener | null = null;

/** The cards' pass hears each sheet's TMDB name; the call returned stops it. */
export function onTmdbSheetName(next: SheetNameListener): () => void {
    listener = next;
    return () => {
        if (listener === next) listener = null;
    };
}

/** The part of a TMDB page a sheet's name is read from. */
export interface TmdbSheetPage {
    readonly id?: number;
    readonly title?: string;
    readonly original_title?: string;
    readonly name?: string;
    readonly original_name?: string;
}

/**
 * Told by `TmdbEnrichmentService` once a sheet's TMDB page is read: only with
 * the sheet's list name, a TMDB number and a name — nothing for the rest (the
 * dashboard's rails, a sheet without its list name).
 */
export function tellTmdbSheetName(
    mediaType: TmdbMediaType,
    title: string | null | undefined,
    page: TmdbSheetPage | null,
    language: string
): void {
    if (!listener || !page || !title) return;
    const tmdbId = page.id;
    if (typeof tmdbId !== 'number' || !Number.isInteger(tmdbId) || tmdbId <= 0)
        return;
    const name = mediaType === 'movie' ? page.title : page.name;
    if (typeof name !== 'string' || !name.trim()) return;
    const original =
        mediaType === 'movie' ? page.original_title : page.original_name;
    listener({
        mediaType,
        title,
        tmdbId,
        name,
        ...(typeof original === 'string' && original ? { original } : {}),
        language,
    });
}

/** Whether the sheet's name is one its own card would wear (not its words). */
export function sheetNameWearable(heard: TmdbSheetNameHeard): boolean {
    return (
        cardTitleOfMatch(heard.tmdbId, heard.name, heard.title, heard.original)
            .title !== null
    );
}

/**
 * The verdicts the sheet's name gives the copies TMDB matched to its number
 * and left without a name (`titles`): each judged on its own provider's name,
 * as the pass judges it by the number; one whose words it would repeat, none.
 */
export function sheetNameVerdicts(
    heard: TmdbSheetNameHeard,
    titles: readonly string[]
): TmdbCardTitleVerdict[] {
    const type = heard.mediaType === 'movie' ? 'movie' : 'series';
    const verdicts: TmdbCardTitleVerdict[] = [];
    for (const title of titles) {
        if (typeof title !== 'string' || !title) continue;
        const verdict = cardTitleOfMatch(
            heard.tmdbId,
            heard.name,
            title,
            heard.original
        );
        if (!verdict.title) continue;
        verdicts.push({
            title,
            type,
            tmdbId: heard.tmdbId,
            name: verdict.title,
            ...(verdict.original ? { original: verdict.original } : {}),
        });
    }
    return verdicts;
}

/** The base's unnamed copies of one match (`dbGetTmdbCardTitlesOfMatch`). */
type MatchCopiesRead = NonNullable<
    NonNullable<Window['electron']>['dbGetTmdbCardTitlesOfMatch']
>;

/**
 * C419 A: the cards' pass follows each sheet's name with this. A sheet read
 * TMDB's French name of its match, which its own card does not wear (« FR -
 * Crawlers (2026) », matched before TMDB had one; « Venimeuses » on the
 * sheet): every copy TMDB matched to that number and left without a name
 * takes it at once, as the pass would by the number — the card and the
 * search alike. Read once per match and session, only when the sheet brings
 * a name to wear: nothing more is asked of TMDB. TMDB on, the app and the
 * sheet's page in French; written after the choices before it (`before`); a
 * failure is asked again at the next sheet of that match.
 */
export function sheetNameFollower(
    read: MatchCopiesRead | undefined,
    lent: CardNamesLent
): (heard: TmdbSheetNameHeard, before: Promise<void>) => Promise<void> {
    const asked = new Set<string>();
    return async (heard, before) => {
        if (!read || !lent.live()) return before;
        if (heard.language !== CARD_TITLE_LANGUAGE) return before;
        if (lent.worn(heard.title) || !sheetNameWearable(heard)) return before;
        const key = `${heard.mediaType}|${heard.tmdbId}`;
        if (asked.has(key)) return before;
        asked.add(key);
        try {
            const titles = await read(
                CARD_TITLE_LANGUAGE,
                heard.mediaType === 'movie' ? 'movie' : 'series',
                heard.tmdbId
            );
            const verdicts = sheetNameVerdicts(
                heard,
                Array.isArray(titles) ? titles : []
            );
            await before;
            if (verdicts.length > 0 && lent.live()) await lent.write(verdicts);
        } catch (error) {
            console.warn('[C419 A] sheet name not followed:', error);
            asked.delete(key);
            await before;
        }
    };
}
