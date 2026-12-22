import {
    EnvironmentInjector,
    createEnvironmentInjector,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { announceContentLanguageChange } from '@iptvnator/services';
import { connectDashboardRecentlyAdded } from './dashboard-recently-added-reload';

function connect() {
    const playlists = signal(1);
    const favoritesLoaded = signal(false);
    const loaded = signal(false);
    const reload = jest.fn((limit: number) => {
        // As the real one: its "loaded" flag read before its first await.
        void limit;
        loaded();
        return Promise.resolve().then(() => loaded.set(true));
    });
    const injector = createEnvironmentInjector(
        [],
        TestBed.inject(EnvironmentInjector)
    );
    injector.runInContext(() =>
        connectDashboardRecentlyAdded(
            {
                xtreamPlaylistCount: () => playlists(),
                data: {
                    globalFavoritesLoaded: () => favoritesLoaded(),
                    reloadXtreamRecentlyAddedItems: reload,
                },
            },
            12
        )
    );
    TestBed.tick();
    return { playlists, favoritesLoaded, reload };
}

const settle = async () => {
    await Promise.resolve();
    await Promise.resolve();
    TestBed.tick();
};

describe('connectDashboardRecentlyAdded', () => {
    it('waits for the favorites, then loads once', async () => {
        const { favoritesLoaded, reload } = connect();
        expect(reload).not.toHaveBeenCalled();

        favoritesLoaded.set(true);
        TestBed.tick();
        await settle();

        // Its own "loaded" flag, set by the answer, used to wake it again.
        expect(reload).toHaveBeenCalledTimes(1);
        expect(reload).toHaveBeenCalledWith(12);
    });

    it('loads again when a provider is added', async () => {
        const { favoritesLoaded, playlists, reload } = connect();
        favoritesLoaded.set(true);
        TestBed.tick();
        await settle();

        playlists.set(2);
        TestBed.tick();
        await settle();

        expect(reload).toHaveBeenCalledTimes(2);
    });

    it('loads nothing without an Xtream provider', () => {
        const { favoritesLoaded, playlists, reload } = connect();
        playlists.set(0);
        favoritesLoaded.set(true);
        TestBed.tick();

        expect(reload).not.toHaveBeenCalled();
    });

    // Hugo, 17 Nov 2026 at 20:30: « totu les trucs etrangers se cache direct
    // pareil dans la vitrine ».
    it('loads again when "French content only" changes', async () => {
        const { favoritesLoaded, reload } = connect();
        favoritesLoaded.set(true);
        TestBed.tick();
        await settle();

        announceContentLanguageChange();
        TestBed.tick();
        await settle();

        expect(reload).toHaveBeenCalledTimes(2);
    });
});
