import {
    CARD_TITLE_LANGUAGE,
    type TmdbCardTitleVerdict,
} from '@iptvnator/shared/interfaces';
import { cardTitleOfMatch } from '@iptvnator/shared/tmdb';
import type { CardNamesLent } from './tmdb-card-title-pass';
import type { TmdbSheetNameHeard } from './tmdb-sheet-names';

// C419 A: what the cards' pass does with a sheet's name, loaded with the first
// sheet heard (`TmdbCardTitlesService.start`) — not in the app's start.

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
