import { TestBed } from '@angular/core/testing';
import { sheetTargetOfOpening } from './navigation/sheet-opening';
import {
    getGlobalFavoriteNavigation,
    getRecentItemNavigation,
} from './navigation/workspace-portal-navigation';
import {
    PORTAL_SHEET_PREFETCH,
    type PortalSheetPrefetch,
    type PortalSheetTarget,
    sheetTargetOfLink,
} from './portal-sheet-prefetch';

describe('PORTAL_SHEET_PREFETCH (C145 d2)', () => {
    afterEach(() => TestBed.resetTestingModule());

    it('is absent where no portal provides it: a surface then asks nothing', () => {
        expect(
            TestBed.inject(PORTAL_SHEET_PREFETCH, null, { optional: true })
        ).toBeNull();
    });

    it('hands a surface the portal’s own asker, target and urgency untouched', () => {
        const asked: [PortalSheetTarget, boolean][] = [];
        const asker: PortalSheetPrefetch = {
            prefetch: (target, urgent) => asked.push([target, urgent]),
        };
        TestBed.configureTestingModule({
            providers: [{ provide: PORTAL_SHEET_PREFETCH, useValue: asker }],
        });

        TestBed.inject(PORTAL_SHEET_PREFETCH).prefetch(
            { kind: 'series', id: 42, playlistId: 'p1' },
            true
        );

        expect(asked).toEqual([
            [{ kind: 'series', id: 42, playlistId: 'p1' }, true],
        ]);
    });
});

// A home page card's link names the sheet it opens.
describe('sheetTargetOfLink (C145 d2)', () => {
    it("reads an Xtream film's or series' link as its sheet", () => {
        expect(
            sheetTargetOfLink(['/workspace', 'xtreams', 'p1', 'vod', '5', '42'])
        ).toEqual({ kind: 'vod', id: '42', categoryId: '5', playlistId: 'p1' });
        expect(
            sheetTargetOfLink([
                '/workspace',
                'xtreams',
                'p1',
                'series',
                '8',
                '7',
            ])
        ).toEqual({
            kind: 'series',
            id: '7',
            categoryId: '8',
            playlistId: 'p1',
        });
    });

    it('reads nothing from a channel, a list, Stalker, M3U or no link', () => {
        for (const link of [
            ['/workspace', 'xtreams', 'p1', 'live', '5', '42'],
            ['/workspace', 'xtreams', 'p1', 'vod', '5'],
            ['/workspace', 'xtreams', 'p1', 'vod'],
            ['/workspace', 'stalker', 'p1', 'vod', '5', '42'],
            ['/workspace', 'playlists', 'p1', 'all'],
            ['/workspace', 'xtreams', '', 'vod', '5', '42'],
            ['/workspace', 'xtreams', 'p1', 'vod', '5', ''],
            ['workspace', 'xtreams', 'p1', 'vod', '5', '42'],
            ['/workspace', 'xtreams', 'p1', 'vod', '5', '42', 'extra'],
        ])
            expect(sheetTargetOfLink(link)).toBeNull();
        expect(sheetTargetOfLink(null)).toBeNull();
        expect(sheetTargetOfLink(undefined)).toBeNull();
        expect(sheetTargetOfLink([])).toBeNull();
    });
});

// A favourite and a title to resume share one link, over « Favoris » and
// « À reprendre »: which one a click opens is only in their navigation state.
describe('sheetTargetOfOpening (5-ACCUEIL-REPRENDRE-ET-FAVORIS-FICHE-PAS-PREPAREE-F5)', () => {
    const row = {
        id: 81,
        title: 'One',
        type: 'movie' as const,
        playlist_id: 'p1',
        category_id: 12,
        xtream_id: 99,
        source: 'xtream' as const,
        added_at: '2026-03-01T00:00:00.000Z',
        viewed_at: '2026-03-01T00:00:00.000Z',
    };

    it('reads a favourite and a title to resume in their navigation state', () => {
        const film = {
            kind: 'vod',
            id: 99,
            categoryId: '12',
            playlistId: 'p1',
        };
        expect(sheetTargetOfOpening(getGlobalFavoriteNavigation(row))).toEqual(
            film
        );
        expect(sheetTargetOfOpening(getRecentItemNavigation(row))).toEqual(
            film
        );
    });

    it('opens the series of an episode to resume, never the episode', () => {
        expect(
            sheetTargetOfOpening(
                getRecentItemNavigation(
                    { ...row, type: 'series', xtream_id: 8024 },
                    {
                        seriesXtreamId: 8000,
                        contentXtreamId: 8024,
                        seasonNumber: 2,
                        episodeNumber: 4,
                    }
                )
            )
        ).toEqual({
            kind: 'series',
            id: 8000,
            categoryId: '12',
            playlistId: 'p1',
        });
    });

    it('keeps the sheet its link names, whatever its state says', () => {
        expect(
            sheetTargetOfOpening({
                ...getGlobalFavoriteNavigation(row),
                link: ['/workspace', 'xtreams', 'p2', 'series', '8', '7'],
            })
        ).toEqual({
            kind: 'series',
            id: '7',
            categoryId: '8',
            playlistId: 'p2',
        });
    });

    it('reads nothing from Stalker, a channel, or a list opened alone', () => {
        for (const opening of [
            getGlobalFavoriteNavigation({ ...row, source: 'stalker' }),
            getGlobalFavoriteNavigation({ ...row, type: 'live' }),
            { link: ['/workspace', 'global-favorites'] },
            { link: ['/workspace', 'global-recent'], state: {} },
        ])
            expect(sheetTargetOfOpening(opening)).toBeNull();
    });
});
