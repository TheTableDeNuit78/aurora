import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SettingsStore } from '@iptvnator/services';
import type { CoverSize, Settings } from '@iptvnator/shared/interfaces';
import {
    CATALOG_COVER_SIZES,
    createCatalogCoverSizes,
} from './catalog-cover-sizes';

describe('createCatalogCoverSizes (C61 2 B, the old size pill)', () => {
    const coverSize = signal<CoverSize | undefined>(undefined);
    const updateSettings = jest.fn(async (patch: Partial<Settings>) => {
        coverSize.set(patch.coverSize);
    });

    function create() {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { coverSize, updateSettings },
                },
            ],
        });
        return TestBed.runInInjectionContext(() => createCatalogCoverSizes());
    }

    beforeEach(() => {
        coverSize.set(undefined);
        updateSettings.mockClear();
    });

    it('offers the old four sizes, smallest first, each with its little cover', () => {
        expect(
            CATALOG_COVER_SIZES.map(({ value, height, width }) => [
                value,
                height,
                width,
            ])
        ).toEqual([
            ['xsmall', 8, 5],
            ['small', 11, 7],
            ['medium', 13, 9],
            ['large', 16, 11],
        ]);
        expect(CATALOG_COVER_SIZES.map((size) => size.labelKey)).toEqual([
            'WORKSPACE.SHOWCASE_TOOLBAR.SIZE_XSMALL',
            'WORKSPACE.SHOWCASE_TOOLBAR.SIZE_SMALL',
            'WORKSPACE.SHOWCASE_TOOLBAR.SIZE_MEDIUM',
            'WORKSPACE.SHOWCASE_TOOLBAR.SIZE_LARGE',
        ]);
    });

    it('reads and writes the cover-size setting Settings shows, medium when unset', async () => {
        const sizes = create();
        expect(sizes.current()).toBe('medium');

        sizes.set('xsmall');
        expect(updateSettings).toHaveBeenCalledWith({ coverSize: 'xsmall' });
        await Promise.resolve();
        expect(sizes.current()).toBe('xsmall');

        // The size already chosen: nothing to save.
        sizes.set('xsmall');
        expect(updateSettings).toHaveBeenCalledTimes(1);
    });

    it('leaves a failed save to the store, never as an unhandled rejection', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
            /* expected */
        });
        updateSettings.mockRejectedValueOnce(new Error('quota exceeded'));
        try {
            const sizes = create();
            sizes.set('large');
            await new Promise((resolve) => setTimeout(resolve));
            expect(warn).toHaveBeenCalledWith(
                '[CategoryContentView] Cover size not saved',
                expect.any(Error)
            );
        } finally {
            warn.mockRestore();
        }
    });
});
