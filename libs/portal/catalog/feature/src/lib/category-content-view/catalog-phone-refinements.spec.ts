import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router } from '@angular/router';
import type {
    PortalCatalogPlaylistMeta,
    PortalCatalogRefinements,
} from '@iptvnator/portal/shared/util';
import { Subject } from 'rxjs';
import { createCatalogPhoneRefinements } from './catalog-phone-refinements';

const WHOLE: PortalCatalogRefinements = {
    sort: 'date-desc',
    watch: null,
    platform: null,
};
const NARROWED: PortalCatalogRefinements = {
    sort: 'name-asc',
    watch: 'unwatched',
    platform: 'netflix',
};

// APK-MOBILE.md, 4.46.
describe('createCatalogPhoneRefinements', () => {
    const phone = globalThis as { AuroraPhone?: unknown };
    const playlist = signal<PortalCatalogPlaylistMeta | null>(null);
    const refinements = signal(WHOLE);
    const restoreRefinements = jest.fn((kept: PortalCatalogRefinements) =>
        refinements.set(kept)
    );
    let events: Subject<unknown>;

    /** The entry as Android hands it back, or as the router writes it. */
    const entry = (kept?: PortalCatalogRefinements) =>
        history.replaceState(
            {
                navigationId: 4,
                ...(kept && { auroraPlace: { refinements: kept } }),
            },
            ''
        );
    const inEntry = () => history.state.auroraPlace?.refinements;
    const build = (
        own: { refinements?: typeof refinements } = { refinements },
        aside?: () => boolean
    ) =>
        TestBed.runInInjectionContext(() =>
            createCatalogPhoneRefinements(
                {
                    playlist,
                    restoreRefinements,
                    ...own,
                },
                aside
            )
        );
    const open = (page = build()) => {
        page.listOpened();
        TestBed.tick();
        return page;
    };

    beforeEach(() => {
        phone.AuroraPhone = { tell: jest.fn() };
        events = new Subject();
        playlist.set({ id: 'a' });
        refinements.set(WHOLE);
        restoreRefinements.mockClear();
        entry();
        TestBed.configureTestingModule({
            providers: [{ provide: Router, useValue: { events } }],
        });
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        delete phone.AuroraPhone;
        history.replaceState(null, '');
    });

    it('keeps them with the entry, and again once the router wrote it anew', () => {
        open();
        refinements.set(NARROWED);
        TestBed.tick();
        expect(history.state).toEqual({
            navigationId: 4,
            auroraPlace: { refinements: NARROWED },
        });

        entry();
        events.next(new NavigationEnd(5, '/vod/8', '/vod/8'));
        expect(inEntry()).toEqual(NARROWED);
    });

    // 5-TEL-ONGLETS-LENTS-F5: the page is kept out of the document.
    it('writes nothing in the entry of the page that took its place, and its own again once back', () => {
        let aside = false;
        open(build(undefined, () => aside));
        refinements.set(NARROWED);
        TestBed.tick();

        aside = true;
        entry();
        events.next(new NavigationEnd(5, '/series', '/series'));
        expect(inEntry()).toBeUndefined();

        aside = false;
        events.next(new NavigationEnd(6, '/vod', '/vod'));
        expect(inEntry()).toEqual(NARROWED);
    });

    it('puts them back in the first list a new page opens; that page’s own go for the next', () => {
        entry(NARROWED);
        open();
        expect(restoreRefinements.mock.calls).toEqual([[NARROWED]]);
        expect(inEntry()).toEqual(NARROWED);

        refinements.set(WHOLE);
        entry(NARROWED);
        open();
        expect(restoreRefinements).toHaveBeenCalledTimes(1);
        expect(inEntry()).toEqual(WHOLE);
    });

    it('waits for the account, which starts the list over', () => {
        entry(NARROWED);
        playlist.set(null);
        const page = open();
        events.next(new NavigationEnd(5, '/vod', '/vod'));
        expect(restoreRefinements).not.toHaveBeenCalled();
        expect(inEntry()).toEqual(NARROWED);

        playlist.set({ id: 'a' });
        open(page);
        open(page);
        expect(restoreRefinements).toHaveBeenCalledTimes(1);
    });

    it.each(['a browser', 'a portal that has none'])(
        'neither keeps nor puts back in %s',
        (where) => {
            entry(NARROWED);
            const { state } = history;
            if (where === 'a browser') delete phone.AuroraPhone;
            open(build(where === 'a browser' ? undefined : {}));
            events.next(new NavigationEnd(5, '/vod', '/vod'));
            expect(restoreRefinements).not.toHaveBeenCalled();
            expect(history.state).toEqual(state);
        }
    );
});
