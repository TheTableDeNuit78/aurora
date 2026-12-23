import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    XtreamHiddenTitlesService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    CrossPortalSimilarItem,
    CrossPortalSimilarService,
} from '@iptvnator/services';
import {
    normalizeTitleKeys,
    type TmdbRecommendation,
} from '@iptvnator/shared/interfaces';
import { provideXtreamAccounts } from '../other-accounts-similar.testing';
import type { SimilarLeaveOut } from '../vod-details/vod-details-similar.service';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';
import { SerialDetailsSimilarService } from './serial-details-similar.service';

// 3B-SAGA-SERIES: a show the « Du même créateur » row above already shows
// leaves « Séries similaires », as the film's saga does on « Similaires »
// (S2-16): one card per title on the whole sheet.

const RECOMMENDATIONS = [
    { tmdbId: 60059, title: 'Better Call Saul', year: 2015, posterUrl: null },
    { tmdbId: 1100, title: 'Ozark', year: 2017, posterUrl: null },
    { tmdbId: 1906, title: 'The Lone Gunmen', year: 2001, posterUrl: null },
    { tmdbId: 1200, title: 'Narcos', year: 2015, posterUrl: null },
];

/** This playlist's shows: the open one, and two it recommends. */
const CATALOG = [
    { series_id: 1, name: 'Breaking Bad', category_id: '3' },
    { series_id: 2, name: 'Better Call Saul', category_id: '3' },
    { series_id: 5, name: 'Ozark', category_id: '3' },
];

function inPortal(title: string, xtreamId: number): CrossPortalSimilarItem {
    return {
        title,
        posterUrl: null,
        year: 2001,
        match: {
            playlistId: 'pl-2',
            playlistName: 'Backup',
            type: 'series',
            categoryId: 9,
            xtreamId,
        },
    } as CrossPortalSimilarItem;
}

describe('SerialDetailsSimilarService', () => {
    afterEach(() => localStorage.clear());

    const setUp = (
        leaveOut?: SimilarLeaveOut,
        accounts: string[] = ['pl-1', 'pl-2']
    ) => {
        TestBed.configureTestingModule({
            providers: [
                SerialDetailsSimilarService,
                provideXtreamAccounts(...accounts),
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ id: 'pl-1' }),
                        serialStreams: signal(CATALOG),
                    },
                },
                {
                    provide: CrossPortalSimilarService,
                    useValue: {
                        isAvailable: true,
                        // They answer for what they are asked only.
                        matchRecommendations: async (
                            asked: readonly TmdbRecommendation[]
                        ) =>
                            [
                                inPortal('The Lone Gunmen', 40),
                                inPortal('Narcos', 41),
                                inPortal('Better Call Saul', 42),
                            ].filter((item) =>
                                asked.some(({ title }) => title === item.title)
                            ),
                        visible: <T>(items: T[]) => items,
                    },
                },
            ],
        });
        const service = TestBed.inject(SerialDetailsSimilarService);
        service.bind({
            selectedItem: signal({
                series_id: 1,
                info: {
                    name: 'Breaking Bad',
                    tmdb_recommendations: RECOMMENDATIONS,
                },
            } as unknown as XtreamSerieDetailsView),
            ...(leaveOut ? { leaveOut: signal(leaveOut) } : {}),
        });
        return service;
    };

    const settle = async () => {
        for (let round = 0; round < 3; round += 1) {
            TestBed.tick();
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
    };

    it('shows every match when nothing is left out, as before', async () => {
        const service = setUp();
        await settle();

        expect(service.similarItems().map((item) => item.id)).toEqual([2, 5]);
        // Better Call Saul is this playlist's: its other account's copy goes.
        expect(service.similarInPortals().map((item) => item.title)).toEqual([
            'The Lone Gunmen',
            'Narcos',
        ]);
    });

    it('asks no other account when this one is the only one', async () => {
        const service = setUp(undefined, ['pl-1']);
        const asked = jest.spyOn(
            TestBed.inject(CrossPortalSimilarService),
            'matchRecommendations'
        );
        await settle();

        expect(asked).not.toHaveBeenCalled();
        expect(service.similarItems().map((item) => item.id)).toEqual([2, 5]);
    });

    it('leaves out what the creator row shows, here and in the other accounts', async () => {
        const service = setUp({
            catalogIds: new Set([2]),
            keys: new Set(['xpl-2-40']),
            titles: new Set([normalizeTitleKeys('Better Call Saul').exact]),
        });
        await settle();

        expect(service.similarItems().map((item) => item.id)).toEqual([5]);
        expect(service.similarInPortals().map((item) => item.title)).toEqual([
            'Narcos',
        ]);
    });

    // 3R-SIMILAIRES-TITRE-MASQUE-F3, as the old sheet's rows (D1204).
    it('leaves out a show hidden by hand, here and in the other accounts, its namesake of another year apart', async () => {
        const hidden = TestBed.inject(XtreamHiddenTitlesService);
        hidden.hide('series', 'FR - Better Call Saul (2015)');
        hidden.hide('series', 'FR - Narcos');
        hidden.hide('series', 'FR - Ozark (1999)');
        TestBed.resetTestingModule();
        const service = setUp();
        await settle();

        expect(service.similarItems().map((item) => item.id)).toEqual([5]);
        expect(service.similarInPortals().map((item) => item.title)).toEqual([
            'The Lone Gunmen',
        ]);
    });
});
