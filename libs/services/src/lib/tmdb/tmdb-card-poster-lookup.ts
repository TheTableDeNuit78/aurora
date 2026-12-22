import {
    CARD_TITLE_LANGUAGE,
    type TmdbCardTitleCandidate,
    type TmdbCardTitleVerdict,
} from '@iptvnator/shared/interfaces';
import { resolveCardTitleById, TmdbApiError } from '@iptvnator/shared/tmdb';
import type { CardNamesLent } from './tmdb-card-title-pass';
import type { TmdbCardPosterHeard } from './tmdb-card-posters.service';
import { originalOf } from './tmdb-title-choice';

type PosterReadBridge = Required<
    Pick<NonNullable<Window['electron']>, 'dbGetTmdbCardPosters'>
>;

/** TMDB, asked by number: the pass's client, its key and its pace. */
export interface PosterAsking {
    readonly api: Parameters<typeof resolveCardTitleById>[0];
    readonly apiKey: () => string;
    readonly pauseMs: number;
}

/**
 * C161 c: the posters of the cards left on their letters — at once those
 * the database holds; a title matched before posters were kept, asked of
 * TMDB by its number, one at a time, and written as a verdict. A title
 * never judged waits for the pass. 401 ends it; another failure writes
 * nothing, for a later session to ask again. (Out of `TmdbCardTitlesService`
 * for its 400 lines, C419 A; unchanged.)
 */
export async function lookUpCardPosters(
    bridge: PosterReadBridge,
    titles: readonly TmdbCardTitleCandidate[],
    heard: (posters: readonly TmdbCardPosterHeard[]) => void,
    asking: PosterAsking,
    lent: CardNamesLent
): Promise<void> {
    const answers = await bridge.dbGetTmdbCardPosters(CARD_TITLE_LANGUAGE, [
        ...titles,
    ]);
    const told: TmdbCardPosterHeard[] = [];
    const byNumber: [TmdbCardTitleCandidate, number][] = [];
    titles.forEach((title, index) => {
        const answer = answers[index];
        if (!answer?.judged) return;
        if (answer.askId === null) told.push([title, answer.path]);
        else byNumber.push([title, answer.askId]);
    });
    if (told.length > 0) heard(told);
    const written: TmdbCardTitleVerdict[] = [];
    try {
        for (const [title, tmdbId] of byNumber) {
            if (!lent.live()) return;
            try {
                const verdict = await resolveCardTitleById(
                    asking.api,
                    asking.apiKey(),
                    CARD_TITLE_LANGUAGE,
                    title.type === 'movie' ? 'movie' : 'tv',
                    tmdbId,
                    title.title
                );
                written.push({
                    ...title,
                    tmdbId: verdict.tmdbId,
                    name: verdict.title,
                    poster: verdict.poster,
                    ...originalOf(verdict),
                });
                heard([[title, verdict.poster ?? null]]);
            } catch (error) {
                if (error instanceof TmdbApiError && error.status === 401)
                    return;
            }
            await wait(asking.pauseMs);
        }
    } finally {
        if (written.length > 0) await lent.write(written);
    }
}

function wait(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
