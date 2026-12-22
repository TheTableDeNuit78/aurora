import type {
    TmdbCardPosterAnswer,
    TmdbCardTitleCandidate,
    TmdbCardTitleVerdict,
} from '@iptvnator/shared/interfaces';
import {
    TmdbApiError,
    type TmdbMovieDetails,
    type TmdbTvDetails,
} from '@iptvnator/shared/tmdb';
import { lookUpCardPosters } from './tmdb-card-poster-lookup';
import type { TmdbCardPosterHeard } from './tmdb-card-posters.service';
import type { CardNamesLent } from './tmdb-card-title-pass';

// C161 c: the posters of the cards left on their letters, out of
// `TmdbCardTitlesService` (C419 A, its 400 lines). Stryker (8 Dec 2026 at
// 23:14, cible/20261208-231218) found these paths untested: each is here.
const FILM: TmdbCardTitleCandidate = {
    title: 'FR - Kept (2020)',
    type: 'movie',
};
const ASKED: TmdbCardTitleCandidate = {
    title: 'FR - Asked (2021)',
    type: 'movie',
};
const SHOW: TmdbCardTitleCandidate = {
    title: 'FR - Show (2019)',
    type: 'series',
};
const NEVER: TmdbCardTitleCandidate = {
    title: 'FR - Never (2018)',
    type: 'movie',
};

const kept = (path: string | null): TmdbCardPosterAnswer => ({
    path,
    askId: null,
    judged: true,
});
const byNumber = (askId: number): TmdbCardPosterAnswer => ({
    path: null,
    askId,
    judged: true,
});
const unjudged: TmdbCardPosterAnswer = {
    path: null,
    askId: null,
    judged: false,
};

describe('the cards’ posters asked by number (C161 c)', () => {
    let live: boolean;
    let written: TmdbCardTitleVerdict[][];
    let heard: TmdbCardPosterHeard[][];
    let lent: CardNamesLent;
    let answers: TmdbCardPosterAnswer[];
    let read: jest.Mock<
        Promise<TmdbCardPosterAnswer[]>,
        [string, TmdbCardTitleCandidate[]]
    >;
    let api: {
        getMovieSummary: jest.Mock<
            Promise<TmdbMovieDetails>,
            [number, string, string]
        >;
        getTvAiring: jest.Mock<
            Promise<TmdbTvDetails>,
            [number, string, string]
        >;
    };

    const run = (titles: TmdbCardTitleCandidate[], pauseMs = 0) =>
        lookUpCardPosters(
            { dbGetTmdbCardPosters: read },
            titles,
            (posters) => heard.push([...posters]),
            { api, apiKey: () => 'key', pauseMs },
            lent
        );

    beforeEach(() => {
        live = true;
        written = [];
        heard = [];
        answers = [];
        read = jest.fn<
            Promise<TmdbCardPosterAnswer[]>,
            [string, TmdbCardTitleCandidate[]]
        >(async () => answers);
        lent = {
            live: () => live,
            worn: () => false,
            write: async (verdicts) => {
                written.push(verdicts);
            },
        };
        api = {
            getMovieSummary: jest.fn<
                Promise<TmdbMovieDetails>,
                [number, string, string]
            >(
                async (id) =>
                    ({
                        id,
                        title: `Film ${id}`,
                        original_title: `Original ${id}`,
                        poster_path: `/film-${id}.jpg`,
                    }) as TmdbMovieDetails
            ),
            getTvAiring: jest.fn<
                Promise<TmdbTvDetails>,
                [number, string, string]
            >(
                async (id) =>
                    ({
                        id,
                        name: `Série ${id}`,
                        poster_path: `/show-${id}.jpg`,
                    }) as TmdbTvDetails
            ),
        };
    });

    it('tells at once the posters the base keeps, and asks the base its titles in French', async () => {
        answers = [kept('/kept.jpg'), unjudged];
        await run([FILM, NEVER]);
        expect(read).toHaveBeenCalledWith('fr-FR', [FILM, NEVER]);
        expect(heard).toEqual([[[FILM, '/kept.jpg']]]);
        expect(api.getMovieSummary).not.toHaveBeenCalled();
        expect(written).toEqual([]);
    });

    it('tells nothing, asks nothing and writes nothing for titles never judged', async () => {
        answers = [unjudged, undefined as unknown as TmdbCardPosterAnswer];
        await run([NEVER, FILM]);
        expect(heard).toEqual([]);
        expect(api.getMovieSummary).not.toHaveBeenCalled();
        expect(written).toEqual([]);
    });

    it('asks a film and a series by number, tells each poster, writes their verdicts', async () => {
        answers = [byNumber(5), byNumber(9)];
        await run([ASKED, SHOW]);
        expect(api.getMovieSummary).toHaveBeenCalledWith(5, 'fr-FR', 'key');
        expect(api.getTvAiring).toHaveBeenCalledWith(9, 'fr-FR', 'key');
        expect(heard).toEqual([
            [[ASKED, '/film-5.jpg']],
            [[SHOW, '/show-9.jpg']],
        ]);
        expect(written).toEqual([
            [
                {
                    ...ASKED,
                    tmdbId: 5,
                    name: 'Film 5',
                    poster: '/film-5.jpg',
                    original: 'Original 5',
                },
                { ...SHOW, tmdbId: 9, name: 'Série 9', poster: '/show-9.jpg' },
            ],
        ]);
    });

    it('tells a match without a poster as none', async () => {
        api.getMovieSummary.mockResolvedValue({
            id: 5,
            title: 'Film 5',
            poster_path: null,
        } as unknown as TmdbMovieDetails);
        answers = [byNumber(5)];
        await run([ASKED]);
        expect(heard).toEqual([[[ASKED, null]]]);
    });

    it('stops at 401 and writes what it had', async () => {
        api.getMovieSummary
            .mockImplementationOnce(
                async () =>
                    ({
                        id: 5,
                        title: 'Film 5',
                        poster_path: '/film-5.jpg',
                    }) as TmdbMovieDetails
            )
            .mockRejectedValueOnce(new TmdbApiError(401));
        answers = [byNumber(5), byNumber(6), byNumber(7)];
        await run([ASKED, FILM, NEVER]);
        expect(api.getMovieSummary).toHaveBeenCalledTimes(2);
        expect(written).toHaveLength(1);
        expect(written[0].map((verdict) => verdict.tmdbId)).toEqual([5]);
    });

    it('goes on after another failure, writing nothing for it', async () => {
        api.getMovieSummary
            .mockRejectedValueOnce(new TmdbApiError(500))
            .mockRejectedValueOnce(new Error('offline'));
        answers = [byNumber(5), byNumber(6), byNumber(7)];
        await run([ASKED, FILM, NEVER]);
        expect(api.getMovieSummary).toHaveBeenCalledTimes(3);
        expect(written[0].map((verdict) => verdict.title)).toEqual([
            NEVER.title,
        ]);
    });

    it('stops asking once the cards no longer wear names', async () => {
        api.getMovieSummary.mockImplementation(async (id: number) => {
            live = false;
            return {
                id,
                title: `Film ${id}`,
                poster_path: null,
            } as unknown as TmdbMovieDetails;
        });
        answers = [byNumber(5), byNumber(6)];
        await run([ASKED, FILM]);
        expect(api.getMovieSummary).toHaveBeenCalledTimes(1);
        expect(written).toHaveLength(1);
    });

    it('waits its pace between two asks', async () => {
        jest.useFakeTimers();
        try {
            answers = [byNumber(5), byNumber(6)];
            const done = run([ASKED, FILM], 120);
            await jest.advanceTimersByTimeAsync(0);
            expect(api.getMovieSummary).toHaveBeenCalledTimes(1);
            await jest.advanceTimersByTimeAsync(119);
            expect(api.getMovieSummary).toHaveBeenCalledTimes(1);
            await jest.advanceTimersByTimeAsync(1);
            expect(api.getMovieSummary).toHaveBeenCalledTimes(2);
            await jest.advanceTimersByTimeAsync(120);
            await done;
        } finally {
            jest.useRealTimers();
        }
    });
});
