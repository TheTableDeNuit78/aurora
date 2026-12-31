import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog, MatDialogConfig } from '@angular/material/dialog';
import {
    PORTAL_CATALOG_FACADE,
    PortalCatalogSortMode,
    PortalWatchStateFilter,
} from '@iptvnator/portal/shared/util';
import { Subject } from 'rxjs';
import {
    type CatalogChoice,
    type CatalogChoiceSheet,
    CATALOG_CHOICE_BACKDROP,
    CATALOG_CHOICE_PANEL,
    CatalogChoiceSheetComponent,
} from './catalog-choice-sheet/catalog-choice-sheet.component';
import { createCatalogPhoneSheets } from './catalog-phone-sheets';
import { CATALOG_SORT_OPTIONS } from './catalog-sort-options';
import { CATALOG_WATCH_FILTER_OPTIONS } from './catalog-watch-filter-options';

// T-FEUILLES-OUTILS (Hugo, 7 Dec 2026 at 19:53, #2170; 21:10, #2184): on a
// phone held upright, Films' sort and watch status are two pills that open
// their sheet from the bottom, with the lists' own rows and names.
describe('createCatalogPhoneSheets', () => {
    let closed: Subject<CatalogChoice<unknown> | undefined>;
    let open: jest.Mock;
    const contentType = signal<string | null | undefined>('vod');
    const contentSortMode = signal<PortalCatalogSortMode | null>('date-desc');
    const sortOptions = signal(CATALOG_SORT_OPTIONS);
    const watchValue = signal<PortalWatchStateFilter>(null);
    const setContentSortMode = jest.fn();
    const setWatch = jest.fn();

    const create = () =>
        TestBed.runInInjectionContext(() =>
            createCatalogPhoneSheets({
                contentType,
                sortOptions,
                contentSortMode,
                setContentSortMode,
                watch: {
                    options: CATALOG_WATCH_FILTER_OPTIONS,
                    value: watchValue,
                    set: setWatch,
                    selectLabelKey: (option) =>
                        option.value === null
                            ? 'WORKSPACE.SHOWCASE_TOOLBAR.WATCH_ALL'
                            : option.labelKey,
                },
            })
        );
    /** The sheet the last `open` received, and its config. */
    const opened = () => {
        const [component, config] = open.mock.calls.at(-1) as [
            unknown,
            MatDialogConfig<CatalogChoiceSheet<unknown>>,
        ];
        return { component, config, sheet: config.data };
    };

    beforeEach(() => {
        closed = new Subject();
        open = jest.fn(() => ({ afterClosed: () => closed }));
        TestBed.configureTestingModule({
            providers: [{ provide: MatDialog, useValue: { open } }],
        });
        contentType.set('vod');
        contentSortMode.set('date-desc');
        sortOptions.set(CATALOG_SORT_OPTIONS);
        watchValue.set(null);
        setContentSortMode.mockReset();
        setWatch.mockReset();
    });

    it('names the pills by the lists’ own values', () => {
        const sheets = create();
        expect(sheets.sortLabelKey()).toBe('WORKSPACE.SORT_SELECT.NEWEST');
        expect(sheets.watchLabelKey()).toBe(
            'WORKSPACE.SHOWCASE_TOOLBAR.WATCH_ALL'
        );
        contentSortMode.set('rating-desc');
        watchValue.set('in-progress');
        expect(sheets.sortLabelKey()).toBe('WORKSPACE.SORT_SELECT.TOP_RATED');
        expect(sheets.watchLabelKey()).toBe(
            'WORKSPACE.REFINE_WATCH_IN_PROGRESS'
        );
        // Series' own names, and a sort outside the list read as custom.
        contentType.set('series');
        expect(sheets.sortLabelKey()).toBe(
            'WORKSPACE.SORT_SELECT.TOP_RATED_SERIES'
        );
        contentSortMode.set('server' as PortalCatalogSortMode);
        expect(sheets.sortLabelKey()).toBe('WORKSPACE.SORT_CUSTOM');
    });

    it('opens « Trier les films » from the bottom, the six sorts, the active one chosen', () => {
        create().openSort();
        const { component, config, sheet } = opened();
        expect(component).toBe(CatalogChoiceSheetComponent);
        expect(config.panelClass).toBe(CATALOG_CHOICE_PANEL);
        expect(config.backdropClass).toBe(CATALOG_CHOICE_BACKDROP);
        expect(config.position).toEqual({ bottom: '0' });
        expect(config.width).toBe('100vw');
        expect(config.maxWidth).toBe('100vw');
        expect(config.restoreFocus).toBe(true);
        expect(sheet?.titleKey).toBe(
            'WORKSPACE.SHOWCASE_TOOLBAR.SORT_SHEET_MOVIES'
        );
        expect(sheet?.chosen).toBe('date-desc');
        expect(sheet?.options).toEqual([
            { value: 'date-desc', labelKey: 'WORKSPACE.SORT_SELECT.NEWEST' },
            { value: 'date-asc', labelKey: 'WORKSPACE.SORT_SELECT.OLDEST' },
            { value: 'name-asc', labelKey: 'WORKSPACE.SORT_SELECT.NAME_ASC' },
            { value: 'name-desc', labelKey: 'WORKSPACE.SORT_SELECT.NAME_DESC' },
            {
                value: 'rating-desc',
                labelKey: 'WORKSPACE.SORT_SELECT.TOP_RATED',
            },
            {
                value: 'rating-asc',
                labelKey: 'WORKSPACE.SORT_SELECT.LOWEST_RATED',
            },
        ]);
    });

    it('titles Series’ sheet « Trier les séries », with their own names', () => {
        contentType.set('series');
        sortOptions.set(CATALOG_SORT_OPTIONS.filter((o) => !o.byRating));
        create().openSort();
        const { sheet } = opened();
        expect(sheet?.titleKey).toBe(
            'WORKSPACE.SHOWCASE_TOOLBAR.SORT_SHEET_SERIES'
        );
        // A provider that cannot sort by rating: its rows are not offered.
        expect(sheet?.options.map((o) => o.value)).toEqual([
            'date-desc',
            'date-asc',
            'name-asc',
            'name-desc',
        ]);
    });

    it('sends the row touched to the store, and nothing for the same row, the veil or Escape', () => {
        const sheets = create();
        sheets.openSort();
        closed.next({ value: 'name-asc' });
        closed.complete();
        expect(setContentSortMode).toHaveBeenCalledWith('name-asc');

        for (const choice of [{ value: 'date-desc' }, undefined]) {
            setContentSortMode.mockReset();
            closed = new Subject();
            sheets.openSort();
            closed.next(choice);
            closed.complete();
            expect(setContentSortMode).not.toHaveBeenCalled();
        }
    });

    it('opens « Montrer » with the four watch states and applies the one touched', () => {
        watchValue.set('watched');
        const sheets = create();
        sheets.openWatch();
        const { sheet } = opened();
        expect(sheet?.titleKey).toBe('WORKSPACE.SHOWCASE_TOOLBAR.WATCH_SHEET');
        expect(sheet?.chosen).toBe('watched');
        expect(sheet?.options).toEqual([
            { value: null, labelKey: 'WORKSPACE.SHOWCASE_TOOLBAR.WATCH_ALL' },
            {
                value: 'unwatched',
                labelKey: 'WORKSPACE.REFINE_WATCH_UNWATCHED',
            },
            {
                value: 'in-progress',
                labelKey: 'WORKSPACE.REFINE_WATCH_IN_PROGRESS',
            },
            { value: 'watched', labelKey: 'WORKSPACE.REFINE_WATCH_WATCHED' },
        ]);
        // « Tous les films » clears the filter: its value is null.
        closed.next({ value: null });
        closed.complete();
        expect(setWatch).toHaveBeenCalledWith(null);
    });

    // Idea 65: « Netflix » by a pill too, its sheet by the pill's own name.
    it('opens the platforms, « Toutes » first, and applies the one touched', () => {
        const NETFLIX = { key: 'netflix', label: 'Netflix' };
        const options = signal<(typeof NETFLIX)[]>([]);
        const chosen = signal<typeof NETFLIX | null>(null);
        const choose = jest.fn();
        expect(create().platformLabelKey()).toBeNull();
        TestBed.resetTestingModule().configureTestingModule({
            providers: [
                { provide: MatDialog, useValue: { open } },
                {
                    provide: PORTAL_CATALOG_FACADE,
                    useValue: { platforms: { options, chosen, choose } },
                },
            ],
        });
        const sheets = create();
        // TMDB off, or not answering yet: no pill.
        expect(sheets.platformLabelKey()).toBeNull();
        options.set([NETFLIX]);
        expect(sheets.platformLabelKey()).toBe('WORKSPACE.PLATFORMS.PILL');

        sheets.openPlatform();
        const { sheet } = opened();
        expect(sheet?.titleKey).toBe('WORKSPACE.PLATFORMS.PILL');
        expect(sheet?.chosen).toBeNull();
        expect(sheet?.options).toEqual([
            { value: null, labelKey: 'WORKSPACE.PLATFORMS.ALL' },
            { value: 'netflix', labelKey: 'Netflix' },
        ]);
        closed.next({ value: 'netflix' });
        closed.complete();
        expect(choose).toHaveBeenCalledWith('netflix');
        chosen.set(NETFLIX);
        expect(sheets.platformLabelKey()).toBe('Netflix');
    });

    it('opens one sheet at a time: a second touch while it is up opens nothing', () => {
        const sheets = create();
        sheets.openSort();
        sheets.openWatch();
        sheets.openSort();
        expect(open).toHaveBeenCalledTimes(1);
        closed.next(undefined);
        closed.complete();
        closed = new Subject();
        sheets.openWatch();
        expect(open).toHaveBeenCalledTimes(2);
    });

    it('opens no sort sheet while the page has no sort', () => {
        contentSortMode.set(null);
        create().openSort();
        expect(open).not.toHaveBeenCalled();
    });
});
