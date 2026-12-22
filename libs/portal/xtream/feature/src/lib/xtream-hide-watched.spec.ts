import { signal } from '@angular/core';
import type { PortalWatchStateFilter } from '@iptvnator/portal/shared/util';
import {
    createXtreamHideWatched,
    HIDE_WATCHED_STORAGE_PREFIX,
} from './xtream-hide-watched';

function fakeStore() {
    const selectedContentType = signal('vod');
    const hideWatchedTitles = signal({ vod: false, series: false });
    const watchStateFilter = signal<PortalWatchStateFilter>(null);
    return {
        selectedContentType,
        hideWatchedTitles,
        watchedVodIds: signal<ReadonlySet<number>>(new Set([1, 2])),
        watchedSeriesIds: signal<ReadonlySet<number>>(new Set([900])),
        emptiedByWatchedTitles: signal(false),
        watchStateFilter,
        setHideWatchedTitles: jest.fn(
            (screen: 'vod' | 'series', value: boolean) =>
                hideWatchedTitles.update((hide) => ({
                    ...hide,
                    [screen]: value,
                }))
        ),
        setWatchStateFilter: jest.fn((value: PortalWatchStateFilter) =>
            watchStateFilter.set(value)
        ),
    };
}

describe('createXtreamHideWatched', () => {
    afterEach(() => localStorage.clear());

    it('is offered on Films and Series only, off by default', () => {
        const store = fakeStore();
        const watched = createXtreamHideWatched(store);
        expect(watched.supported()).toBe(true);
        expect(watched.enabled()).toBe(false);
        expect(watched.count()).toBe(2);

        store.selectedContentType.set('series');
        expect(watched.supported()).toBe(true);
        expect(watched.count()).toBe(1);

        store.selectedContentType.set('live');
        expect(watched.supported()).toBe(false);
        expect(watched.count()).toBe(0);
        watched.setEnabled(true);
        expect(store.setHideWatchedTitles).not.toHaveBeenCalled();
        expect(watched.enabled()).toBe(false);
        expect(localStorage).toHaveLength(0);
    });

    it('says when it alone emptied the list, as the store knows it', () => {
        const store = fakeStore();
        const watched = createXtreamHideWatched(store);
        expect(watched.emptied()).toBe(false);
        store.emptiedByWatchedTitles.set(true);
        expect(watched.emptied()).toBe(true);
    });

    it('turns it on for the screen shown, and saves nothing', () => {
        const store = fakeStore();
        const watched = createXtreamHideWatched(store);
        watched.setEnabled(true);
        expect(store.setHideWatchedTitles).toHaveBeenCalledWith('vod', true);
        expect(watched.enabled()).toBe(true);

        store.selectedContentType.set('series');
        expect(watched.enabled()).toBe(false);
        // No button turns it on any more (Hugo, 29 Nov 2026 at 03:05).
        expect(localStorage).toHaveLength(0);
    });

    // « Masquer les vus » left Films and Series (Hugo, 29 Nov 2026 at 03:05:
    // « je ne veux plus les voir, que ce soit dans séries, films ou autre »):
    // a choice saved before hides nothing, with no button to show them again.
    it('ignores the choice each screen saved before, and erases nothing', () => {
        localStorage.setItem(HIDE_WATCHED_STORAGE_PREFIX + 'vod', '1');
        localStorage.setItem(HIDE_WATCHED_STORAGE_PREFIX + 'series', '1');
        const store = fakeStore();
        store.hideWatchedTitles.set({ vod: true, series: true });
        createXtreamHideWatched(store).restore();
        expect(store.hideWatchedTitles()).toEqual({
            vod: false,
            series: false,
        });
        expect(localStorage.getItem(HIDE_WATCHED_STORAGE_PREFIX + 'vod')).toBe(
            '1'
        );
        expect(
            localStorage.getItem(HIDE_WATCHED_STORAGE_PREFIX + 'series')
        ).toBe('1');
    });

    it('clears the « Vus » status it would leave without a film', () => {
        const store = fakeStore();
        const watched = createXtreamHideWatched(store);
        store.watchStateFilter.set('watched');
        watched.setEnabled(true);
        expect(store.watchStateFilter()).toBeNull();

        // Another status goes with it.
        store.watchStateFilter.set('in-progress');
        watched.setEnabled(false);
        watched.setEnabled(true);
        expect(store.watchStateFilter()).toBe('in-progress');
    });

    it('turns itself off for the « Vus » status, the last thing asked', () => {
        const store = fakeStore();
        const watched = createXtreamHideWatched(store);
        // Off: nothing to write.
        watched.statusAsked('watched');
        expect(store.setHideWatchedTitles).not.toHaveBeenCalled();
        expect(localStorage).toHaveLength(0);

        watched.setEnabled(true);
        watched.statusAsked('unwatched');
        watched.statusAsked(null);
        expect(watched.enabled()).toBe(true);
        watched.statusAsked('watched');
        expect(watched.enabled()).toBe(false);
        expect(localStorage).toHaveLength(0);
    });
});
