import { DashboardDataService } from './dashboard-data.service';
import type { PortalRecentItem } from '@iptvnator/shared/interfaces';

it('removes the phone’s Dashboard history through its typed data source', async () => {
    const removeRecentItem = jest.fn().mockResolvedValue(undefined);
    const nativeRemove = jest.fn();
    const service = Object.assign(
        Object.create(DashboardDataService.prototype),
        {
            runtime: { supportsPortalActivityStorage: false },
            xtreamDataSource: { removeRecentItem },
            dbService: { removeRecentItem: nativeRemove },
            reloadGlobalRecentItems: jest.fn().mockResolvedValue(undefined),
        }
    ) as DashboardDataService;
    const item = {
        id: 91,
        xtream_id: 7001,
        type: 'movie',
        source: 'xtream',
        playlist_id: 'synthetic-source',
    } as PortalRecentItem;
    await service.removeGlobalRecentItem(item);
    expect(removeRecentItem).toHaveBeenCalledWith(
        { id: 91, type: 'movie', providerId: 7001 },
        'synthetic-source'
    );
    expect(nativeRemove).not.toHaveBeenCalled();
});

it.each([true, false])(
    'takes a title off the PC’s Dashboard history, or fails when the database refuses (saved: %s)',
    async (saved) => {
        const nativeRemove = jest.fn().mockResolvedValue(saved);
        const reload = jest.fn().mockResolvedValue(undefined);
        const service = Object.assign(
            Object.create(DashboardDataService.prototype),
            {
                runtime: { supportsPortalActivityStorage: true },
                dbService: { removeRecentItem: nativeRemove },
                reloadGlobalRecentItems: reload,
            }
        ) as DashboardDataService;
        const removal = service.removeGlobalRecentItem({
            id: 91,
            xtream_id: 7001,
            type: 'movie',
            source: 'xtream',
            playlist_id: 'synthetic-source',
        } as PortalRecentItem);

        if (saved) await removal;
        else await expect(removal).rejects.toThrow('could not be saved');

        expect(nativeRemove).toHaveBeenCalledWith(91, 'synthetic-source');
        expect(reload).toHaveBeenCalledTimes(saved ? 1 : 0);
    }
);

it('retains catalog identity in the phone’s history projected for Dashboard', () => {
    const service = Object.create(DashboardDataService.prototype) as {
        mapPwaXtreamRecentItem: (item: unknown, playlist: unknown) => unknown;
    };
    const projected = service.mapPwaXtreamRecentItem(
        {
            id: 1,
            xtream_id: 42,
            type: 'movie',
            title: 'Synthetic title',
            tmdb_id: 100,
            release_year: 2024,
            original_title: '  Synthetic original  ',
        },
        { _id: 'source', title: 'Synthetic source' }
    );
    expect(projected).toEqual(
        expect.objectContaining({
            tmdb_id: 100,
            release_year: 2024,
            original_title: 'Synthetic original',
        })
    );
});
