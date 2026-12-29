import { computed } from '@angular/core';
import {
    askCardTitle,
    followTitleChoice,
    onTmdbTitleChoice,
    readTmdbTitleChoice,
    rowWideImage,
    tellTmdbTitleChoice,
    titlesFollowingChoice,
    tmdbMatchTitleKey,
    tmdbTitleChoice,
} from './tmdb-title-choice';

// C204 d (C312 b; Hugo, C260 1: « son choix gardé, la carte et la fiche
// suivent »): a sheet's TMDB choice is kept for every copy of its title and
// year, and the cards' pass reads it before any search.
const ODYSSEY = 'FR - The Odyssey (2026)';
const chosen = { mode: 'manual' as const, tmdbId: 1033462, title: "L'Odyssée" };

function fakeApi() {
    return {
        searchMovie: jest.fn(async () => [
            {
                id: 11,
                title: "L'Odyssée",
                original_title: 'The Odyssey',
                release_date: '2026-07-17',
            },
        ]),
        searchTv: jest.fn(async () => []),
        getPosterFiles: jest.fn(async () => []),
        getMovieSummary: jest.fn(async (id: number) => ({
            id,
            title:
                id === chosen.tmdbId ? "L'Odyssée (version choisie)" : 'Autre',
            poster_path: '/choisie.jpg',
        })),
        getTvAiring: jest.fn(async (id: number) => ({
            id,
            name: 'La Série choisie',
            poster_path: '/serie.jpg',
        })),
    };
}

/** The provider's poster: TMDB's own file of the namesake 22. */
const ODYSSEY_B_POSTER =
    'https://image.tmdb.org/t/p/w600_and_h900_bestv2/odyssey-b.jpg';

/**
 * C204 d: two 2026 films called « The Odyssey », whatever is searched — the
 * title and the year cannot part them, only their posters.
 */
function namesakesApi() {
    return {
        ...fakeApi(),
        searchMovie: jest.fn(async () => [
            {
                id: 11,
                title: "L'Odyssée (A)",
                original_title: 'The Odyssey',
                release_date: '2026-07-17',
                poster_path: '/odyssey-a.jpg',
            },
            {
                id: 22,
                title: "L'Odyssée (B)",
                original_title: 'The Odyssey',
                release_date: '2026-07-17',
                poster_path: '/odyssey-b.jpg',
            },
        ]),
    };
}

beforeEach(() => localStorage.clear());
afterEach(() => jest.restoreAllMocks());

describe('tmdbMatchTitleKey', () => {
    it('gives every copy of one title and year the same key', () => {
        const key = tmdbMatchTitleKey('movie', ODYSSEY);
        expect(key).not.toBeNull();
        expect(tmdbMatchTitleKey('movie', 'The Odyssey (2026)')).toBe(key);
        expect(tmdbMatchTitleKey('movie', 'EN - THE ODYSSEY (2026)')).toBe(key);
    });

    it('keeps another year, the other media type and a yearless copy apart', () => {
        const key = tmdbMatchTitleKey('movie', 'Dune (2021)');
        expect(tmdbMatchTitleKey('movie', 'Dune (1984)')).not.toBe(key);
        expect(tmdbMatchTitleKey('tv', 'Dune (2021)')).not.toBe(key);
        expect(tmdbMatchTitleKey('movie', 'Dune')).not.toBe(key);
    });

    it.each([null, undefined, '', '   '])('has no key for %p', (title) => {
        expect(tmdbMatchTitleKey('movie', title)).toBeNull();
    });
});

describe('readTmdbTitleChoice', () => {
    it('reads the choice another copy saved, and nothing malformed', () => {
        localStorage.setItem(
            tmdbMatchTitleKey('movie', ODYSSEY) as string,
            JSON.stringify(chosen)
        );
        expect(readTmdbTitleChoice('movie', 'The Odyssey (2026)')).toEqual(
            chosen
        );
        expect(readTmdbTitleChoice('tv', 'The Odyssey (2026)')).toBeNull();
        localStorage.setItem(
            tmdbMatchTitleKey('movie', ODYSSEY) as string,
            '{"mode":"manual","tmdbId":0,"title":"x"}'
        );
        expect(readTmdbTitleChoice('movie', ODYSSEY)).toBeNull();
    });

    it('leaves the automatic match when storage fails', () => {
        const storage = {
            getItem: () => {
                throw new Error('gone');
            },
        };
        expect(readTmdbTitleChoice('movie', ODYSSEY, storage)).toBeNull();
    });
});

describe('tmdbTitleChoice', () => {
    it('follows each choice saved, and reads the storage once between two', () => {
        const save = (choice: typeof chosen | { mode: 'provider' } | null) => {
            const key = tmdbMatchTitleKey('movie', ODYSSEY) as string;
            if (choice) localStorage.setItem(key, JSON.stringify(choice));
            else localStorage.removeItem(key);
            tellTmdbTitleChoice({
                mediaType: 'movie',
                title: ODYSSEY,
                choice,
            });
        };
        const seen = computed(() =>
            tmdbTitleChoice('movie', 'The Odyssey (2026)')
        );
        // DEFAUT-VITRINE-IMAGE-DE-L-ANCIEN-FILM-F7: the row's wide image
        // comes from the match he turned down.
        const wide = 'https://image.tmdb.org/t/p/w1280/first-match.jpg';
        const kept = computed(() => rowWideImage('movie', ODYSSEY, wide));
        save(null);
        expect(seen()).toBeNull();
        expect(kept()).toBe(wide);

        save(chosen);
        expect(seen()).toEqual(chosen);
        expect(kept()).toBeUndefined();
        expect(rowWideImage('tv', ODYSSEY, wide)).toBe(wide);
        const listed = jest.spyOn(Storage.prototype, 'key');
        expect(tmdbTitleChoice('movie', ODYSSEY)).toEqual(chosen);
        expect(tmdbTitleChoice('tv', ODYSSEY)).toBeNull();
        expect(tmdbTitleChoice('movie', 'The Odyssey (1997)')).toBeNull();
        expect(listed).not.toHaveBeenCalled();

        save({ mode: 'provider' });
        expect(seen()).toEqual({ mode: 'provider' });
        expect(kept()).toBeUndefined();
        save(null);
        expect(seen()).toBeNull();
        expect(kept()).toBe(wide);
    });
});

describe('askCardTitle', () => {
    it('names the card by the chosen number, never by a search', async () => {
        const api = fakeApi();
        const verdict = await askCardTitle(
            api,
            'key',
            { title: ODYSSEY, type: 'movie' },
            () => chosen
        );
        expect(api.getMovieSummary).toHaveBeenCalledWith(
            chosen.tmdbId,
            'fr-FR',
            'key'
        );
        expect(api.searchMovie).not.toHaveBeenCalled();
        expect(verdict).toEqual({
            tmdbId: chosen.tmdbId,
            title: "L'Odyssée (version choisie)",
            poster: '/choisie.jpg',
        });
    });

    it('asks a chosen series by its number too', async () => {
        const api = fakeApi();
        const verdict = await askCardTitle(
            api,
            'key',
            { title: 'The Bear', type: 'series' },
            () => ({ mode: 'manual', tmdbId: 136315, title: 'The Bear' })
        );
        expect(api.getTvAiring).toHaveBeenCalledWith(136315, 'fr-FR', 'key');
        expect(verdict.title).toBe('La Série choisie');
    });

    it('wears no TMDB name nor poster on « Données du fournisseur », asking nothing', async () => {
        const api = fakeApi();
        const verdict = await askCardTitle(
            api,
            'key',
            { title: ODYSSEY, type: 'movie' },
            () => ({ mode: 'provider' })
        );
        expect(verdict).toEqual({ tmdbId: null, title: null, poster: null });
        expect(api.searchMovie).not.toHaveBeenCalled();
        expect(api.getMovieSummary).not.toHaveBeenCalled();
    });

    it('searches as before without a choice, the stored one by default', async () => {
        const api = fakeApi();
        const verdict = await askCardTitle(api, 'key', {
            title: ODYSSEY,
            type: 'movie',
        });
        expect(api.searchMovie).toHaveBeenCalled();
        expect(api.getMovieSummary).not.toHaveBeenCalled();
        expect(verdict.tmdbId).toBe(11);

        localStorage.setItem(
            tmdbMatchTitleKey('movie', ODYSSEY) as string,
            JSON.stringify(chosen)
        );
        api.searchMovie.mockClear();
        await askCardTitle(api, 'key', { title: ODYSSEY, type: 'movie' });
        expect(api.searchMovie).not.toHaveBeenCalled();
        expect(api.getMovieSummary).toHaveBeenCalledTimes(1);
    });
});

describe('followTitleChoice', () => {
    it('renames the sheet copy and every named copy of the same title and year', async () => {
        const api = fakeApi();
        const verdicts = await followTitleChoice(
            { mediaType: 'movie', title: ODYSSEY, choice: chosen },
            api,
            'key',
            ['The Odyssey [MULTI] (2026)', 'The Odyssey (1997)', ODYSSEY, 'Up']
        );
        expect(verdicts).toEqual([
            {
                title: ODYSSEY,
                type: 'movie',
                tmdbId: chosen.tmdbId,
                name: "L'Odyssée (version choisie)",
                poster: '/choisie.jpg',
            },
            {
                title: 'The Odyssey [MULTI] (2026)',
                type: 'movie',
                tmdbId: chosen.tmdbId,
                name: "L'Odyssée (version choisie)",
                poster: '/choisie.jpg',
            },
        ]);
        expect(api.getMovieSummary).toHaveBeenCalledTimes(2);
    });

    it('takes the TMDB name away on « Données du fournisseur »', async () => {
        const api = fakeApi();
        const verdicts = await followTitleChoice(
            {
                mediaType: 'movie',
                title: ODYSSEY,
                choice: { mode: 'provider' },
            },
            api,
            'key',
            [ODYSSEY]
        );
        expect(verdicts).toEqual([
            {
                title: ODYSSEY,
                type: 'movie',
                tmdbId: null,
                name: null,
                poster: null,
            },
        ]);
    });

    it('asks the automatic match again on « Automatique », even over a stored choice', async () => {
        localStorage.setItem(
            tmdbMatchTitleKey('movie', ODYSSEY) as string,
            JSON.stringify(chosen)
        );
        const api = fakeApi();
        const verdicts = await followTitleChoice(
            { mediaType: 'movie', title: ODYSSEY, choice: null },
            api,
            'key',
            []
        );
        expect(api.searchMovie).toHaveBeenCalled();
        expect(api.getMovieSummary).not.toHaveBeenCalled();
        expect(verdicts[0]).toMatchObject({ title: ODYSSEY, tmdbId: 11 });
    });

    it('follows nothing for a name with nothing left once folded', async () => {
        const api = fakeApi();
        expect(
            await followTitleChoice(
                { mediaType: 'movie', title: '  ', choice: chosen },
                api,
                'key',
                ['  ']
            )
        ).toEqual([]);
        expect(api.getMovieSummary).not.toHaveBeenCalled();
    });

    it('lets a TMDB error go up to the caller', async () => {
        const api = fakeApi();
        api.getMovieSummary.mockRejectedValue(new Error('429'));
        await expect(
            followTitleChoice(
                { mediaType: 'movie', title: ODYSSEY, choice: chosen },
                api,
                'key',
                []
            )
        ).rejects.toThrow('429');
    });

    // 3B-C204D-AUTO-AFFICHE-F1 (Hugo, C260 1: « les homonymes avec leur
    // affiche, leur année ET leur réalisateur »): « Automatique » parts the
    // namesakes by the provider's poster, as the pass does.
    describe('« Automatique » between namesakes only a poster parts', () => {
        const TITLE = 'The Odyssey (2026)';
        const automatic = {
            mediaType: 'movie' as const,
            title: TITLE,
            choice: null,
        };

        it('A. names the namesake whose poster the provider shows', async () => {
            const verdicts = await followTitleChoice(
                automatic,
                namesakesApi(),
                'key',
                [],
                new Map([[TITLE, ODYSSEY_B_POSTER]])
            );
            expect(verdicts).toEqual([
                expect.objectContaining({
                    title: 'The Odyssey (2026)',
                    tmdbId: 22,
                }),
            ]);
            expect(verdicts[0].name).toBe("L'Odyssée (B)");
        });

        it("A'. parts none without the provider's poster", async () => {
            const verdicts = await followTitleChoice(
                automatic,
                namesakesApi(),
                'key',
                []
            );
            expect(verdicts[0].tmdbId).not.toBe(22);
            // A miss: the provider's name kept until the pass asks again.
            expect(verdicts).toEqual([
                expect.objectContaining({
                    title: TITLE,
                    type: 'movie',
                    tmdbId: null,
                    name: null,
                }),
            ]);
        });

        it("A''. follows the sheet copy and the copies of its title and year, nothing else", () => {
            expect(
                titlesFollowingChoice(
                    {
                        mediaType: 'movie',
                        title: 'FR - The Odyssey (2026)',
                        choice: null,
                    },
                    [
                        'The Odyssey [MULTI] (2026)',
                        'The Odyssey (1997)',
                        'Dune (2021)',
                    ]
                ).sort()
            ).toEqual([
                'FR - The Odyssey (2026)',
                'The Odyssey [MULTI] (2026)',
            ]);
        });
    });
});

describe('onTmdbTitleChoice', () => {
    it('tells the one listener each choice saved, until it leaves', () => {
        const first = jest.fn();
        const second = jest.fn();
        const leaveFirst = onTmdbTitleChoice(first);
        const saved = {
            mediaType: 'movie' as const,
            title: ODYSSEY,
            choice: chosen,
        };
        tellTmdbTitleChoice(saved);
        expect(first).toHaveBeenCalledWith(saved);

        const leaveSecond = onTmdbTitleChoice(second);
        // A listener already replaced leaving does not silence the new one.
        leaveFirst();
        tellTmdbTitleChoice(saved);
        expect(first).toHaveBeenCalledTimes(1);
        expect(second).toHaveBeenCalledTimes(1);

        leaveSecond();
        tellTmdbTitleChoice(saved);
        expect(second).toHaveBeenCalledTimes(1);
    });
});
