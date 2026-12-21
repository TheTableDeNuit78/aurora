import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { PortalCatalogHiddenTitle } from '@iptvnator/portal/shared/util';
import { XtreamHiddenTitlesService } from '@iptvnator/portal/xtream/data-access';
import { createXtreamHiddenTitles } from './xtream-hidden-titles';

describe('createXtreamHiddenTitles (C73 B)', () => {
    const screen = signal('vod');
    let hidden: XtreamHiddenTitlesService;
    let titles: ReturnType<typeof createXtreamHiddenTitles>;

    beforeEach(() => {
        localStorage.clear();
        TestBed.resetTestingModule();
        screen.set('vod');
        hidden = TestBed.inject(XtreamHiddenTitlesService);
        titles = TestBed.runInInjectionContext(() =>
            createXtreamHiddenTitles(screen)
        );
    });

    it('hides a card from the screen shown, by its title then its name', () => {
        expect(titles.supported()).toBe(true);
        expect(titles.count()).toBe(0);
        expect(titles.hide({ title: 'Dune', name: 'x' })).toEqual({
            type: 'vod',
            name: 'Dune',
        });
        expect(titles.count()).toBe(1);

        screen.set('series');
        expect(titles.count()).toBe(0);
        expect(titles.hide({ name: 'Dark' })).toEqual({
            type: 'series',
            name: 'Dark',
        });
        expect(hidden.titles()).toEqual([
            { type: 'vod', name: 'Dune' },
            { type: 'series', name: 'Dark' },
        ]);
    });

    it('offers nothing on Live, and hides no card without a name', () => {
        expect(titles.hide({ title: '  ' })).toBeNull();
        screen.set('live');
        expect(titles.supported()).toBe(false);
        expect(titles.hide({ title: 'TF1' })).toBeNull();
        titles.unhideShown();
        expect(hidden.titles()).toEqual([]);
    });

    it('shows one title again, or the whole screen shown', () => {
        const dune = titles.hide({ title: 'Dune' }) as PortalCatalogHiddenTitle;
        titles.hide({ title: 'Alien' });
        screen.set('series');
        titles.hide({ title: 'Dark' });

        titles.unhide(dune);
        screen.set('vod');
        expect(titles.count()).toBe(1);
        titles.unhideShown();
        expect(titles.count()).toBe(0);
        expect(hidden.titles()).toEqual([{ type: 'series', name: 'Dark' }]);
    });
});
