import {
    EnvironmentInjector,
    createEnvironmentInjector,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { announceContentLanguageChange } from '@iptvnator/services';
// The service's own name for the event: the dashboard writes it, never
// imports it (R-octets-initiaux) — this keeps both equal.
import { XTREAM_CATALOG_CHANGED_EVENT } from '@iptvnator/services/xtream-daily-refresh';
import { connectDashboardRecentlyAdded } from './dashboard-recently-added-reload';

/** Each test's injector, destroyed after it: its window listener goes too. */
const injectors: EnvironmentInjector[] = [];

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
    injectors.push(injector);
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
    return { playlists, favoritesLoaded, reload, injector };
}

const settle = async () => {
    await Promise.resolve();
    await Promise.resolve();
    TestBed.tick();
};

/** What the Xtream update's service says once an account's catalog changed. */
const catalogChanged = () =>
    window.dispatchEvent(
        new CustomEvent(XTREAM_CATALOG_CHANGED_EVENT, {
            detail: { playlistId: 'p' },
        })
    );

describe('connectDashboardRecentlyAdded', () => {
    afterEach(() => {
        for (const injector of injectors.splice(0)) injector.destroy();
    });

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

    // 3R-NOUVEAUTES-NOTIF (Hugo, 1 Dec 2026 at 01:25: « recharge l'ecran ou
    // asns voir visuel de changement »).
    it("loads again, once, when an account's catalog changed — the dashboard already open", async () => {
        const { favoritesLoaded, reload } = connect();
        favoritesLoaded.set(true);
        TestBed.tick();
        await settle();
        expect(reload).toHaveBeenCalledTimes(1);

        catalogChanged();
        await settle();
        expect(reload).toHaveBeenCalledTimes(2);
        expect(reload).toHaveBeenLastCalledWith(12);

        // An update that changed nothing says nothing (the service's spec):
        // another event reads nothing either.
        window.dispatchEvent(new CustomEvent('aurora-something-else'));
        await settle();
        expect(reload).toHaveBeenCalledTimes(2);
    });

    it('a catalog changed before the first load, or without an Xtream provider, reads nothing more', async () => {
        const { favoritesLoaded, playlists, reload } = connect();
        // The favorites not loaded yet: the first load comes after them.
        catalogChanged();
        await settle();
        expect(reload).not.toHaveBeenCalled();

        favoritesLoaded.set(true);
        TestBed.tick();
        await settle();
        expect(reload).toHaveBeenCalledTimes(1);

        playlists.set(0);
        TestBed.tick();
        catalogChanged();
        await settle();
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('once the dashboard is gone, a catalog changed reads nothing', async () => {
        const { favoritesLoaded, reload, injector } = connect();
        favoritesLoaded.set(true);
        TestBed.tick();
        await settle();
        expect(reload).toHaveBeenCalledTimes(1);

        // Destroyed here, not again after the test.
        injectors.splice(injectors.indexOf(injector), 1);
        injector.destroy();
        catalogChanged();
        await settle();
        expect(reload).toHaveBeenCalledTimes(1);
    });
});
