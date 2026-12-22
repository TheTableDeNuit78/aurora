import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { SettingsStore } from '@iptvnator/services';
import type { CoverSize, Settings } from '@iptvnator/shared/interfaces';
import {
    createLiveTileSizes,
    createLiveTilesView,
    injectLiveLanguage,
    LIVE_TILE_SIZES,
    LIVE_TILES_VIEW_STORAGE_KEY,
} from './live-tiles-view';

describe('injectLiveLanguage (the language Direct names countries in)', () => {
    it('follows the app language, English before any is set', async () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
        });
        const language = TestBed.runInInjectionContext(() =>
            injectLiveLanguage()
        );
        expect(language()).toBe('en');

        await TestBed.inject(TranslateService).use('fr').toPromise();
        expect(language()).toBe('fr');
    });
});

// The old Direct toolbar's grid / list switch and size pill
// (`notes/ecrans-ancien/direct.md` § 6 points 5 and 6).
describe('createLiveTilesView (the old grid / list switch of Direct)', () => {
    beforeEach(() => localStorage.clear());

    it('starts on the tiles, as the old `defaultView="grid"`', () => {
        expect(createLiveTilesView().view()).toBe('grid');
    });

    it('keeps the list for Direct apart, under its own key', () => {
        localStorage.setItem('aurora-catalog-view-vod', 'list');
        const first = createLiveTilesView();
        expect(first.view()).toBe('grid');

        first.set('list');
        expect(first.view()).toBe('list');
        expect(localStorage.getItem(LIVE_TILES_VIEW_STORAGE_KEY)).toBe('list');
        expect(LIVE_TILES_VIEW_STORAGE_KEY).toBe('aurora-catalog-view-live');
        // The next visit opens on the list.
        expect(createLiveTilesView().view()).toBe('list');

        first.set('grid');
        expect(localStorage.getItem(LIVE_TILES_VIEW_STORAGE_KEY)).toBe('grid');
    });

    it('keeps the choice for the session when the storage refuses', () => {
        const setItem = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(() => {
                throw new Error('quota exceeded');
            });
        try {
            const view = createLiveTilesView();
            view.set('list');
            expect(view.view()).toBe('list');
        } finally {
            setItem.mockRestore();
        }
    });
});

describe('createLiveTileSizes (the old size pill of Direct)', () => {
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
        return TestBed.runInInjectionContext(() => createLiveTileSizes());
    }

    beforeEach(() => {
        coverSize.set(undefined);
        updateSettings.mockClear();
    });

    it('offers the old four sizes, smallest first, each with its little cover', () => {
        expect(
            LIVE_TILE_SIZES.map(({ value, labelKey, height, width }) => [
                value,
                labelKey,
                height,
                width,
            ])
        ).toEqual([
            ['xsmall', 'WORKSPACE.SHOWCASE_TOOLBAR.SIZE_XSMALL', 8, 5],
            ['small', 'WORKSPACE.SHOWCASE_TOOLBAR.SIZE_SMALL', 11, 7],
            ['medium', 'WORKSPACE.SHOWCASE_TOOLBAR.SIZE_MEDIUM', 13, 9],
            ['large', 'WORKSPACE.SHOWCASE_TOOLBAR.SIZE_LARGE', 16, 11],
        ]);
    });

    it('reads and writes the cover-size setting Settings shows, medium when unset', async () => {
        const sizes = create();
        expect(sizes.current()).toBe('medium');

        sizes.set('large');
        expect(updateSettings).toHaveBeenCalledWith({ coverSize: 'large' });
        await Promise.resolve();
        expect(sizes.current()).toBe('large');

        sizes.set('large');
        expect(updateSettings).toHaveBeenCalledTimes(1);
    });

    it('leaves a failed save to the store, never as an unhandled rejection', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
            /* expected */
        });
        updateSettings.mockRejectedValueOnce(new Error('quota exceeded'));
        try {
            create().set('small');
            await new Promise((resolve) => setTimeout(resolve));
            expect(warn).toHaveBeenCalledWith(
                '[LiveTiles] Cover size not saved',
                expect.any(Error)
            );
        } finally {
            warn.mockRestore();
        }
    });
});
