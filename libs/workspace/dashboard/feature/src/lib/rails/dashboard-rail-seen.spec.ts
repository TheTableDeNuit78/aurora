import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { PortalActivityItem } from '@iptvnator/shared/interfaces';
import type { DashboardRailCard } from './dashboard-rail.component';
import {
    connectDashboardSeenPositions,
    dashboardFilmPosterAccounts,
} from './dashboard-rail-seen';

// 4-8 (Hugo's choice C121 3): the home rows name the accounts of the film
// posters they show, so a poster's « VU » is read even where no history row
// names its account — and nothing is asked again while that set stays.

const poster = (
    id: string,
    playlistId: string,
    type: 'movie' | 'series' = 'movie'
): DashboardRailCard => {
    const item: PortalActivityItem = {
        id: 1,
        title: `FR - ${id}`,
        type,
        playlist_id: playlistId,
        category_id: '3',
        xtream_id: 501,
        source: 'xtream',
    };
    return {
        id,
        title: item.title,
        icon: 'movie',
        contentType: type,
        link: ['/workspace', 'title', id],
        favorite: { key: `${playlistId}|${type}|501`, item },
    };
};

describe('dashboardFilmPosterAccounts (4-8)', () => {
    it('names each account of a shown film poster once, sorted', () => {
        expect(
            dashboardFilmPosterAccounts([
                [poster('a', 'xt-2'), poster('b', 'xt-1')],
                [poster('c', 'xt-2')],
                [],
            ])
        ).toEqual(['xt-1', 'xt-2']);
    });

    it('leaves out series, which are never « VU », and cards without a star', () => {
        const plain: DashboardRailCard = {
            ...poster('d', 'xt-4'),
            favorite: null,
        };
        expect(
            dashboardFilmPosterAccounts([
                [poster('s', 'xt-3', 'series'), plain],
            ])
        ).toEqual([]);
    });
});

describe('connectDashboardSeenPositions (4-8)', () => {
    afterEach(() => TestBed.resetTestingModule());

    it('names the accounts on start, then only when the set changes', () => {
        const rows = signal<DashboardRailCard[][]>([[poster('a', 'xt-1')]]);
        const readWatchedPositions = jest.fn();
        TestBed.runInInjectionContext(() =>
            connectDashboardSeenPositions(
                { data: { readWatchedPositions } },
                () => rows()
            )
        );
        TestBed.tick();
        expect(readWatchedPositions.mock.calls).toEqual([[['xt-1']]]);

        // The same accounts in new cards (a star toggled, the language):
        // nothing asked again.
        rows.set([[poster('a2', 'xt-1'), poster('b', 'xt-1')]]);
        TestBed.tick();
        expect(readWatchedPositions).toHaveBeenCalledTimes(1);

        rows.set([[poster('a', 'xt-1')], [poster('c', 'xt-2')]]);
        TestBed.tick();
        expect(readWatchedPositions).toHaveBeenLastCalledWith(['xt-1', 'xt-2']);

        rows.set([]);
        TestBed.tick();
        expect(readWatchedPositions).toHaveBeenLastCalledWith([]);
        expect(readWatchedPositions).toHaveBeenCalledTimes(3);
    });
});
