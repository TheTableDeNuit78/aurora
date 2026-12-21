import { signal } from '@angular/core';
import {
    CATALOG_VIEW_STORAGE_PREFIX,
    createCatalogViewOptions,
} from './catalog-view-options';

// C61 2 B (Hugo, 18 Nov 2026 at 12:55: « C61 1 B /2 B /3 A »): the old
// toolbar's grid / list switch (`films.md` § 1, § 2.2 point 5), kept for each
// screen as the old one was (`xh:view:movies`).
describe('createCatalogViewOptions — grid or list', () => {
    beforeEach(() => localStorage.clear());

    it('starts on the grid, and on nothing outside Films and Series', () => {
        const type = signal<'vod' | 'series' | null>('vod');
        const options = createCatalogViewOptions(type);
        expect(options.view()).toBe('grid');

        type.set(null);
        options.setView('list');
        expect(options.view()).toBe('grid');
        expect(localStorage.length).toBe(0);
    });

    it('keeps Films and Series apart, and remembers each', () => {
        const type = signal<'vod' | 'series' | null>('vod');
        const options = createCatalogViewOptions(type);
        options.setView('list');
        expect(options.view()).toBe('list');
        expect(localStorage.getItem(`${CATALOG_VIEW_STORAGE_PREFIX}vod`)).toBe(
            'list'
        );

        type.set('series');
        expect(options.view()).toBe('grid');

        // A page opened again reads what was chosen.
        const again = createCatalogViewOptions(signal('vod'));
        expect(again.view()).toBe('list');
    });

    it('ignores an unknown stored value, and a storage that refuses', () => {
        localStorage.setItem(`${CATALOG_VIEW_STORAGE_PREFIX}vod`, 'mosaic');
        expect(createCatalogViewOptions(signal('vod')).view()).toBe('grid');

        const setItem = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(() => {
                throw new Error('QuotaExceededError');
            });
        try {
            const options = createCatalogViewOptions(signal('series'));
            options.setView('list');
            // Chosen for the session even when it cannot be kept.
            expect(options.view()).toBe('list');
        } finally {
            setItem.mockRestore();
        }
    });
});
