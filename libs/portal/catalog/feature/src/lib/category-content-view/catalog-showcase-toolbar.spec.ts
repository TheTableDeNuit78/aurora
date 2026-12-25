import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import {
    CatalogShowcaseLayoutService,
    type PortalCatalogSortMode,
} from '@iptvnator/portal/shared/util';
import {
    type CatalogCountText,
    createCatalogShowcaseToolbar,
} from './catalog-showcase-toolbar';

/**
 * Films' toolbar as the old Aurora's (T7a F4, films.md § 2.2): the count as
 * its "106 174 résultat(s)", the sort list, and the workspace's "Refresh"
 * and "Categories" it borrows through `CatalogShowcaseLayoutService`.
 */
describe('createCatalogShowcaseToolbar', () => {
    const langChange = new Subject<{ lang: string }>();
    const subtitle = signal<CatalogCountText>({
        key: 'WORKSPACE.CONTEXT.ITEM_COUNT_OTHER',
        params: { count: 106174 },
    });
    const contentSortMode = signal<PortalCatalogSortMode | null>('date-desc');
    const setContentSortMode = jest.fn();
    let layout: CatalogShowcaseLayoutService;

    function create() {
        return TestBed.runInInjectionContext(() =>
            createCatalogShowcaseToolbar({
                subtitle,
                contentSortMode,
                setContentSortMode,
            })
        );
    }

    function changeTo(value: string): Event {
        const select = document.createElement('select');
        const option = document.createElement('option');
        option.value = value;
        select.append(option);
        select.value = value;
        const event = new Event('change');
        Object.defineProperty(event, 'target', { value: select });
        return event;
    }

    beforeEach(() => {
        subtitle.set({
            key: 'WORKSPACE.CONTEXT.ITEM_COUNT_OTHER',
            params: { count: 106174 },
        });
        contentSortMode.set('date-desc');
        setContentSortMode.mockClear();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'fr',
                        defaultLang: 'en',
                        onLangChange: langChange,
                    },
                },
            ],
        });
        layout = TestBed.inject(CatalogShowcaseLayoutService);
    });

    it('counts as the old "106 174 résultat(s)", grouped as the language does', () => {
        const toolbar = create();
        const french = new Intl.NumberFormat('fr').format(106174);
        expect(french).not.toBe('106174');
        expect(toolbar.count()).toEqual({
            key: 'WORKSPACE.SHOWCASE_TOOLBAR.RESULTS',
            params: { count: french },
        });

        langChange.next({ lang: 'en' });
        expect(toolbar.count().params).toEqual({ count: '106,174' });

        subtitle.set({
            key: 'WORKSPACE.CONTEXT.ITEM_COUNT_ONE',
            params: { count: 1 },
        });
        expect(toolbar.count()).toEqual({
            key: 'WORKSPACE.SHOWCASE_TOOLBAR.RESULTS',
            params: { count: '1' },
        });

        // A platform's list still growing (idea 65).
        subtitle.set({
            key: 'WORKSPACE.CONTEXT.ITEM_COUNT_MORE',
            params: { count: 1200 },
        });
        expect(toolbar.count()).toEqual({
            key: 'WORKSPACE.SHOWCASE_TOOLBAR.RESULTS_MORE',
            params: { count: '1,200' },
        });
    });

    it('builds without the translations until the count is read, and counts plain where Intl refuses the language', () => {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({});
        // The page of a spec with an empty template: no TranslateService.
        const toolbar = create();
        expect(toolbar.canRefresh()).toBe(false);

        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'not a tag',
                        defaultLang: 'en',
                        onLangChange: new Subject(),
                    },
                },
            ],
        });
        expect(create().count().params).toEqual({ count: '106174' });
    });

    it("keeps IPTVnator's text for a load and an error", () => {
        const toolbar = create();
        for (const text of [
            { key: 'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING', params: {} },
            { key: 'PORTALS.CATALOG_LOAD_ERROR.TITLE', params: {} },
        ]) {
            subtitle.set(text);
            expect(toolbar.count()).toBe(text);
        }
    });

    it('sorts from its list, only on a change', () => {
        const toolbar = create();
        toolbar.sortChanged(changeTo('name-asc'));
        expect(setContentSortMode).toHaveBeenCalledWith('name-asc');

        setContentSortMode.mockClear();
        toolbar.sortChanged(changeTo('date-desc'));
        expect(setContentSortMode).not.toHaveBeenCalled();
    });

    it('runs the refresh the workspace lends, never twice at once', () => {
        const toolbar = create();
        // Outside the workspace nothing is lent: shown, disabled.
        expect(toolbar.canRefresh()).toBe(false);
        expect(toolbar.refreshing()).toBe(false);
        expect(() => toolbar.refresh()).not.toThrow();

        const run = jest.fn();
        const enabled = signal(true);
        const busy = signal(false);
        const giveBack = layout.lend('refresh', { run, enabled, busy });
        expect(toolbar.canRefresh()).toBe(true);
        toolbar.refresh();
        expect(run).toHaveBeenCalledTimes(1);

        busy.set(true);
        expect(toolbar.refreshing()).toBe(true);
        expect(toolbar.canRefresh()).toBe(false);
        toolbar.refresh();
        expect(run).toHaveBeenCalledTimes(1);

        busy.set(false);
        enabled.set(false);
        expect(toolbar.canRefresh()).toBe(false);
        toolbar.refresh();
        expect(run).toHaveBeenCalledTimes(1);

        giveBack();
        expect(layout.refresh()).toBeNull();
        expect(toolbar.canRefresh()).toBe(false);
    });

    it("opens the column's manage dialog the workspace lends", () => {
        const toolbar = create();
        expect(toolbar.canManageCategories()).toBe(false);

        const run = jest.fn();
        const enabled = signal(true);
        layout.lend('manageCategories', { run, enabled });
        expect(toolbar.canManageCategories()).toBe(true);
        toolbar.manageCategories();
        expect(run).toHaveBeenCalledTimes(1);

        enabled.set(false);
        toolbar.manageCategories();
        expect(run).toHaveBeenCalledTimes(1);
    });

    it("gives a command back without taking a newer lender's", () => {
        const first = { run: jest.fn(), enabled: signal(true) };
        const second = { run: jest.fn(), enabled: signal(true) };
        const giveBackFirst = layout.lend('manageCategories', first);
        const giveBackSecond = layout.lend('manageCategories', second);

        giveBackFirst();
        expect(layout.manageCategories()).toBe(second);
        giveBackSecond();
        expect(layout.manageCategories()).toBeNull();
    });

    // T-CATEGORIES-PASTILLES: the column's categories as pills, lent by the
    // workspace on a phone held upright only.
    it('shows the categories the workspace lends, and none once taken back', () => {
        const toolbar = create();
        expect(toolbar.categories()).toBeNull();

        const lent = {
            items: signal([{ id: '1', label: 'News' }]),
            chosenId: signal<string | null>(null),
            count: signal(1),
            choose: jest.fn(),
            openList: jest.fn(),
        };
        const giveBack = layout.lendCategories(lent);
        expect(toolbar.categories()).toBe(lent);

        giveBack();
        expect(toolbar.categories()).toBeNull();
    });
});
