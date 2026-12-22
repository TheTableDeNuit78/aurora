import { Injector, runInInjectionContext } from '@angular/core';
import { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import { CatalogTitleMatchService } from './catalog-title-match.service';
import { CrossPortalSimilarService } from './cross-portal-similar.service';

describe('CrossPortalSimilarService', () => {
    const rec = (title: string, year: number | null = 1999) => ({
        tmdbId: 1,
        title,
        year,
        posterUrl: null,
    });

    const match = (
        overrides: Partial<CatalogTitleMatch> = {}
    ): CatalogTitleMatch => ({
        queryTitle: 'The Matrix',
        playlistId: 'pl-1',
        playlistName: 'Portal One',
        categoryId: 7,
        xtreamId: 42,
        type: 'movie',
        trailingYear: null,
        ...overrides,
    });

    let matchTitles: jest.Mock;
    let isAvailable: boolean;

    // The services Jest target has no @angular/core/testing — construct
    // the service in a plain injection context instead of TestBed
    function createService(): CrossPortalSimilarService {
        const injector = Injector.create({
            providers: [
                {
                    provide: CatalogTitleMatchService,
                    useValue: {
                        get isAvailable() {
                            return isAvailable;
                        },
                        matchTitles,
                    },
                },
            ],
        });
        return runInInjectionContext(
            injector,
            () => new CrossPortalSimilarService()
        );
    }

    beforeEach(() => {
        isAvailable = true;
        matchTitles = jest.fn().mockResolvedValue([match()]);
    });

    it('resolves to [] in the PWA', async () => {
        isAvailable = false;
        const service = createService();
        await expect(
            service.matchRecommendations([rec('The Matrix')], 'movie')
        ).resolves.toEqual([]);
        expect(matchTitles).not.toHaveBeenCalled();
    });

    // 3R-TENDANCES-TITRE-FR-EN-F5 (Hugo, 10 Dec 2026 at 15:00: « on a
    // toujours un problème sur les noms anglais-français des films et
    // séries »): the original title is searched too, as in the portal's rail.
    it('finds a recommendation by its original title', async () => {
        matchTitles.mockResolvedValue([
            match({ queryTitle: 'The Odyssey', xtreamId: 2026 }),
        ]);
        const service = createService();

        const items = await service.matchRecommendations(
            [
                { ...rec("L'Odyssée", 2026), originalTitle: 'The Odyssey' },
                { ...rec('Clayface', 2026), originalTitle: 'Clayface' },
            ],
            'movie'
        );

        expect(matchTitles).toHaveBeenCalledWith([
            "L'Odyssée",
            'The Odyssey',
            'Clayface',
        ]);
        expect(items.map((item) => [item.title, item.match.xtreamId])).toEqual([
            ["L'Odyssée", 2026],
        ]);
    });

    it('returns matched recommendations with navigation targets', async () => {
        const service = createService();
        const items = await service.matchRecommendations(
            [rec('The Matrix'), rec('Unmatched Title')],
            'movie'
        );

        expect(items).toHaveLength(1);
        expect(items[0].match.playlistName).toBe('Portal One');
        expect(service.buildLink(items[0])).toEqual([
            '/workspace/xtreams',
            'pl-1',
            'vod',
            '7',
            '42',
        ]);
    });

    it('excludes the current playlist but keeps other playlists', async () => {
        matchTitles.mockResolvedValue([
            match({ playlistId: 'current' }),
            match({ playlistId: 'other', playlistName: 'Portal Two' }),
        ]);
        const service = createService();

        const items = await service.matchRecommendations(
            [rec('The Matrix')],
            'movie',
            { excludePlaylistId: 'current' }
        );

        expect(items).toHaveLength(1);
        expect(items[0].match.playlistId).toBe('other');
    });

    it('picks the year-compatible copy when one playlist holds several', async () => {
        matchTitles.mockResolvedValue([
            match({ queryTitle: 'Dune', trailingYear: 1984, xtreamId: 84 }),
            match({ queryTitle: 'Dune', trailingYear: 2021, xtreamId: 21 }),
        ]);
        const service = createService();

        const items = await service.matchRecommendations(
            [rec('Dune', 2021)],
            'movie'
        );

        expect(items).toHaveLength(1);
        expect(items[0].match.xtreamId).toBe(21);
    });

    it('drops type mismatches and year-incompatible matches', async () => {
        matchTitles.mockResolvedValue([
            match({ type: 'series' }),
            match({ queryTitle: 'Blade Runner', trailingYear: 2049 }),
        ]);
        const service = createService();

        const items = await service.matchRecommendations(
            [rec('The Matrix'), rec('Blade Runner', 1982)],
            'movie'
        );

        expect(items).toEqual([]);
    });

    // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): `visible`
    // withholds nothing any more; it only drops a second card for a row.
    it('keeps every item but a second card for the same catalog row', () => {
        const service = createService();
        const first = {
            title: 'A',
            posterUrl: null,
            year: null,
            match: match(),
        };
        const other = {
            title: 'B',
            posterUrl: null,
            year: null,
            match: match({ xtreamId: 99 }),
        };
        const sameRow = {
            title: 'A again',
            posterUrl: null,
            year: null,
            match: match(),
        };

        expect(service.visible([first, other, sameRow])).toEqual([
            first,
            other,
        ]);
    });
});
