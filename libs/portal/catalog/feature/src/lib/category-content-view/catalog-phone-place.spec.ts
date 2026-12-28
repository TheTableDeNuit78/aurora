import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    type CatalogPhoneList,
    type CatalogPhonePlace,
    createCatalogPhonePlace,
} from './catalog-phone-place';

/** Films as the store shows them: 100 cards, then 50 more at a time. */
function films(total: number, provider: 'xtream' | 'stalker' = 'xtream') {
    const size = signal(total);
    const shown = signal(100);
    const loading = signal(false);
    const catalog: CatalogPhoneList = {
        provider,
        selectedItem: signal(null),
        paginatedContent: computed(() =>
            Array.from({ length: Math.min(size(), shown()) })
        ),
        isPaginatedContentLoading: loading,
        hasMore: computed(() => size() > shown()),
        loadMore: jest.fn(() => shown.update((count) => count + 50)),
    };
    return { catalog, size, shown, loading };
}

describe('createCatalogPhonePlace', () => {
    const phone = globalThis as { AuroraPhone?: unknown };
    const title = {
        key: 'vod-9',
        layout: '3|110',
        fromLine: -4,
        scrollTop: 900,
    };
    let list: ReturnType<typeof signal<string>>;
    let restore: jest.Mock;

    /** The entry Android handed back, written by a page now gone. */
    const place = (change: Partial<CatalogPhonePlace> = {}) => {
        const kept = { page: 1, list: 'a|vod|7', count: 240, top: 900, title };
        history.replaceState(
            { navigationId: 4, auroraPlace: { list: { ...kept, ...change } } },
            ''
        );
    };
    const open = (catalog: CatalogPhoneList) =>
        TestBed.runInInjectionContext(() =>
            createCatalogPhonePlace(catalog, () => list(), restore)
        );
    /** Signals settle, then the two frames of a restore. */
    const settle = () => {
        TestBed.tick();
        jest.advanceTimersByTime(50);
    };

    beforeEach(() => {
        jest.useFakeTimers();
        phone.AuroraPhone = { tell: jest.fn() };
        history.replaceState({ navigationId: 4 }, '');
        list = signal('a|vod|7');
        restore = jest.fn();
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        delete phone.AuroraPhone;
        history.replaceState(null, '');
        jest.useRealTimers();
    });

    it('keeps the list, its cards, its offset and its title with the entry', () => {
        const { catalog, shown } = films(1000);
        shown.set(150);
        open(catalog)(900, title);
        expect(history.state).toEqual({
            navigationId: 4,
            auroraPlace: {
                list: {
                    page: performance.timeOrigin,
                    list: 'a|vod|7',
                    count: 150,
                    top: 900,
                    title,
                },
            },
        });
        // This page still has it all in memory.
        TestBed.resetTestingModule();
        open(catalog);
        settle();
        expect(restore).not.toHaveBeenCalled();
    });

    it('waits for the list, then grows it to its cards before it goes back', () => {
        place();
        const { catalog, size, shown, loading } = films(0);
        const keep = open(catalog);
        settle();
        loading.set(true);
        size.set(1000);
        settle();
        expect(restore).not.toHaveBeenCalled();
        // The page's own first scrolls are not a place.
        keep(0, null);
        expect(history.state.auroraPlace.list.top).toBe(900);

        loading.set(false);
        settle();
        expect(shown()).toBe(250);
        expect(restore).toHaveBeenCalledTimes(1);
        expect(restore.mock.calls[0][0]).toMatchObject({ top: 900, title });

        keep(40, null);
        expect(history.state.auroraPlace.list.top).toBe(40);
        settle();
        expect(restore).toHaveBeenCalledTimes(1);
    });

    it('goes back in a list that has fewer titles than it had', () => {
        place();
        const { catalog } = films(120);
        open(catalog);
        settle();
        expect(catalog.loadMore).toHaveBeenCalledTimes(1);
        expect(restore).toHaveBeenCalledTimes(1);
    });

    // APK-MOBILE.md, 4.46: TMDB gives a platform's titles a hundred at a time.
    it.each(['enough of them', 'the last of them', 'a refusal'])(
        'waits for the titles of a platform, up to %s',
        (end) => {
            place({ count: 400 });
            const { catalog, size, shown } = films(100);
            const more = signal(true);
            const appendFailed = signal(false);
            const chosen = signal({ key: 'netflix', label: 'Netflix' });
            open(
                Object.assign(catalog, {
                    platforms: { chosen, more, appendFailed },
                })
            );
            settle();
            size.set(250);
            settle();
            expect(shown()).toBe(250);
            expect(restore).not.toHaveBeenCalled();

            if (end === 'enough of them') size.set(450);
            else if (end === 'a refusal') appendFailed.set(true);
            else more.set(false);
            settle();
            expect(restore).toHaveBeenCalledTimes(1);
        }
    );

    it('leaves another list alone, and the right one once the user has touched it', () => {
        place({ list: 'a|vod|8' });
        const { catalog } = films(1000);
        open(catalog);
        settle();
        expect(restore).not.toHaveBeenCalled();
        window.dispatchEvent(new Event('pointerdown'));
        list.set('a|vod|8');
        settle();
        expect(restore).not.toHaveBeenCalled();
    });

    it('does nothing once its page is gone', () => {
        place();
        const { catalog, size } = films(0);
        open(catalog);
        settle();
        TestBed.resetTestingModule();
        size.set(1000);
        jest.advanceTimersByTime(50);
        expect(restore).not.toHaveBeenCalled();
    });

    it.each(['a browser', 'Stalker, whose pages come one by one'])(
        'neither keeps nor waits in %s',
        (where) => {
            place();
            const { state } = history;
            const { catalog } = films(
                1000,
                where === 'a browser' ? 'xtream' : 'stalker'
            );
            if (where === 'a browser') delete phone.AuroraPhone;
            open(catalog)(40, null);
            settle();
            expect(restore).not.toHaveBeenCalled();
            expect(history.state).toEqual(state);
        }
    );
});
