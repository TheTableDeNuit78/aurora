import { computed, Injector, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access';
import {
    XTREAM_DATA_SOURCE,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { WorkspaceShellContextDrawerService } from '@iptvnator/workspace/shell/util';

import {
    type CategoryListRequest,
    categoryListRequest,
    EVERY_COUNT_KEY,
    EveryXtreamCategoryService,
    FOREIGN_HIDDEN_KEY,
} from './every-xtream-category.service';
import { WorkspaceContextPanelComponent } from './workspace-context-panel.component';
import { WorkspaceShellSearchSyncService } from '../workspace-shell/services/workspace-shell-search-sync.service';
import {
    warmBarPages,
    xtreamFeature,
} from '../workspace-shell/warm-player-chunk';

/**
 * C69 A (Hugo, 18 Nov 2026 at 14:00): the old « Catégories (N) », lit while
 * categories are masked, N the ones shown (films.md § 2.2, item 4). The
 * column knows what it shows; the masked ones only the manage dialog's read
 * of every category (`getAllCategories`) counts.
 */
describe('WorkspaceContextPanelComponent: the categories shown while some are masked', () => {
    let fixture: ComponentFixture<WorkspaceContextPanelComponent>;
    const shown = signal([
        { id: 0, category_id: '*', name: 'All' },
        { id: 1, category_id: 1, name: 'News' },
        { id: 2, category_id: 2, name: 'Sports' },
        { id: 3, category_id: 3, name: 'Kids' },
    ]);
    const everyCategory = jest.fn();
    const ready = signal('ready');
    const loadingCategories = signal(false);
    /** The section the store shows: told after the page has opened. */
    const storeSection = signal('vod');
    const frenchOnly = signal(true);
    /** The PC, which has its own base, or a page without one. */
    const runtime = { supportsXtreamSqliteDataSource: false };
    const settle = async (): Promise<void> => {
        for (let turn = 0; turn < 5; turn += 1) {
            TestBed.flushEffects();
            await new Promise((resolve) => setTimeout(resolve));
        }
    };

    beforeEach(async () => {
        shown.set([
            { id: 0, category_id: '*', name: 'All' },
            { id: 1, category_id: 1, name: 'News' },
            { id: 2, category_id: 2, name: 'Sports' },
            { id: 3, category_id: 3, name: 'Kids' },
        ]);
        everyCategory.mockReset();
        everyCategory.mockResolvedValue(new Array(5).fill({}));
        ready.set('ready');
        loadingCategories.set(false);
        storeSection.set('vod');
        frenchOnly.set(true);
        runtime.supportsXtreamSqliteDataSource = false;
        localStorage.removeItem(FOREIGN_HIDDEN_KEY);
        localStorage.removeItem(EVERY_COUNT_KEY);
        await TestBed.configureTestingModule({
            imports: [WorkspaceContextPanelComponent, NoopAnimationsModule],
            providers: [
                {
                    provide: WorkspaceShellSearchSyncService,
                    useValue: { searchQuery: signal('') },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
                {
                    provide: XtreamStore,
                    useValue: {
                        getCategoriesBySelectedType: shown,
                        selectedContentType: storeSection,
                        liveStreams: signal([]),
                        getCategoryItemCounts: signal(new Map()),
                        selectedCategoryId: signal(null),
                        selectedTypeContentState: ready,
                        selectedTypeContentReady: computed(
                            () => ready() === 'ready'
                        ),
                        selectedTypeCountsReady: computed(
                            () => ready() === 'ready'
                        ),
                        isImporting: signal(false),
                        currentImportPhase: signal<string | null>(null),
                        isLoadingCategories: loadingCategories,
                        isContentBlocked: signal(false),
                        setSelectedItem: jest.fn(),
                        setSelectedCategory: jest.fn(),
                        reloadCategories: jest.fn(),
                    },
                },
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: { getAllCategories: everyCategory },
                },
                {
                    provide: SettingsStore,
                    useValue: { showFrenchContentOnly: frenchOnly },
                },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                { provide: StalkerStore, useValue: {} },
                { provide: Router, useValue: { navigate: jest.fn() } },
                { provide: MatDialog, useValue: { open: jest.fn() } },
                {
                    provide: WorkspaceShellContextDrawerService,
                    useValue: { close: jest.fn(), isOpen: signal(false) },
                },
            ],
        }).compileComponents();
    });

    // Each test opens its page itself, never `beforeEach`: with no zone a page
    // draws itself as soon as it is created, and one drawn before the first
    // test began had read the files of the lines already
    // (5-INSTABLE-JEST-LIGNE-AUTRE-LANGUE-F2).
    function open(): void {
        fixture = TestBed.createComponent(WorkspaceContextPanelComponent);
        fixture.componentRef.setInput('context', {
            provider: 'xtreams',
            playlistId: 'playlist-1',
        });
        fixture.componentRef.setInput('section', 'vod');
    }

    // 5-FILMS-1RE-OUVERTURE-LIGNE-PREVUE-F6: the file of « 122 d'une autre
    // langue » came once the list was painted, and the line pushed it down.
    // The first test here: Angular reads that file once, for all of them.
    it('keeps the place of the line under « Tout » while it comes', async () => {
        open();
        const list = categoryListRequest('playlist-1', 'vod');
        if (!list) throw new Error('no list');
        const every = TestBed.inject(EveryXtreamCategoryService);
        const panel = fixture.componentInstance;
        fixture.componentRef.setInput('showcase', true);
        // No line to come: never counted where no base will say, or the
        // option off.
        expect(panel.keepsForeignLine()).toBe(false);
        every.keepForeignHidden(list.key, 2);
        frenchOnly.set(false);
        expect(panel.keepsForeignLine()).toBe(false);
        frenchOnly.set(true);

        // The line reads its count again once there: the same.
        const keep = jest
            .spyOn(every, 'keepForeignHidden')
            .mockImplementation(() => undefined);

        /** The place kept, and the line in it. */
        const seen = () => {
            const place = fixture.nativeElement.querySelector(
                '.context-foreign-place'
            );
            return [
                !!place?.classList.contains('is-kept'),
                !!place?.querySelector('app-context-foreign-hidden-chip'),
            ];
        };
        fixture.detectChanges();
        expect(seen()).toEqual([true, false]);
        await settle();
        expect(seen()).toEqual([true, true]);

        // 5-FILMS-1ER-CLIC-PROFIL-NEUF-F7: its file there, it came 41 to 58 ms
        // after the list all the same. With it from the first image now, as
        // the notice at the top, and its click still opens the categories.
        fixture.destroy();
        open();
        fixture.componentRef.setInput('showcase', true);
        const opened = jest
            .spyOn(fixture.componentInstance, 'openManageCategories')
            .mockResolvedValue(undefined);
        fixture.detectChanges();
        expect(seen()).toEqual([true, true]);
        const column: HTMLElement = fixture.nativeElement;
        expect(
            column.querySelector('app-context-french-hidden-notice')
        ).not.toBeNull();
        column
            .querySelector<HTMLElement>(
                '[data-test-id="context-foreign-hidden-chip"]'
            )
            ?.click();
        expect(opened).toHaveBeenCalledTimes(1);

        // None hidden any more: nothing is left empty above the list.
        keep.mockRestore();
        every.keepForeignHidden(list.key, 0);
        fixture.detectChanges();
        expect(seen()).toEqual([false, true]);

        // 5-LIGNE-AUTRE-LANGUE-TOUTE-PREMIERE-FOIS-F6: Séries never opened
        // yet. On the PC its base is about to say: the line came above the
        // list, and pushed it 33px down.
        runtime.supportsXtreamSqliteDataSource = true;
        const keptOn = (section: string) => {
            fixture.componentRef.setInput('section', section);
            fixture.detectChanges();
            return seen()[0];
        };
        const series = 'playlist-1\nseries';
        // Its first import failed: a base without a category counted none.
        everyCategory.mockResolvedValue([]);
        expect(keptOn('series')).toBe(true);
        await settle();
        expect(every.foreignHidden(series)).toBeNull();
        expect(keptOn('vod')).toBe(false);
        everyCategory.mockResolvedValue([{ id: 1, name: 'DE | Krimi' }]);
        expect(keptOn('series')).toBe(true);
        await settle();
        expect(every.foreignHidden(series)).toBe(1);
        expect(keptOn('series')).toBe(true);
        // « Mettre à jour les listes » empties the base before it fills it:
        // the line went meanwhile, and pushed the list down once back.
        everyCategory.mockResolvedValue([]);
        shown.update((rows) => [...rows]);
        await settle();
        expect(every.foreignHidden(series)).toBe(1);
        expect(keptOn('series')).toBe(true);

        // None after all: the list does not go up while it is looked at. It
        // is known from then on, at the next launch too.
        const live = 'playlist-1\nlive';
        everyCategory.mockResolvedValue([{ id: 1, name: 'FR | Info' }]);
        expect(keptOn('live')).toBe(true);
        await settle();
        expect(every.foreignHidden(live)).toBe(0);
        expect(keptOn('live')).toBe(true);
        expect(keptOn('series')).toBe(true);
        expect(keptOn('live')).toBe(false);
        const nextLaunch = TestBed.runInInjectionContext(
            () => new EveryXtreamCategoryService()
        );
        expect(nextLaunch.foreignHidden(live)).toBe(0);
        expect(nextLaunch.foreignHidden(series)).toBe(1);
    });

    it('gives the 3 shown when 5 exist, reading every film category of the account', async () => {
        open();
        fixture.componentRef.setInput('showcase', true);
        fixture.detectChanges();
        await settle();

        expect(everyCategory).toHaveBeenCalledWith('playlist-1', 'movies');
        expect(fixture.componentInstance.xtreamShownCategoryCount()).toBe(3);
    });

    // R6 (18 Nov 2026, R1's measure): opening Films read every category
    // twice before the first page — the empty list, then the loaded one.
    it('reads once, when the categories and the section are loaded', async () => {
        open();
        ready.set('loading');
        loadingCategories.set(true);
        const loaded = shown();
        shown.set([]);
        fixture.componentRef.setInput('showcase', true);
        fixture.detectChanges();
        await settle();
        expect(everyCategory).not.toHaveBeenCalled();

        shown.set(loaded);
        loadingCategories.set(false);
        await settle();
        expect(everyCategory).not.toHaveBeenCalled();

        // Not in the turn that renders the first page either: after it.
        ready.set('ready');
        TestBed.flushEffects();
        expect(everyCategory).not.toHaveBeenCalled();
        await settle();
        expect(everyCategory).toHaveBeenCalledTimes(1);
        expect(fixture.componentInstance.xtreamShownCategoryCount()).toBe(3);
    });

    it('gives nothing when none is masked', async () => {
        open();
        everyCategory.mockResolvedValue(new Array(3).fill({}));
        fixture.componentRef.setInput('showcase', true);
        fixture.detectChanges();
        await settle();

        expect(fixture.componentInstance.xtreamShownCategoryCount()).toBeNull();
    });

    it('reads again once the manage dialog changed what shows', async () => {
        open();
        fixture.componentRef.setInput('showcase', true);
        fixture.detectChanges();
        await settle();

        shown.update((list) => [
            ...list,
            { id: 4, category_id: 4, name: 'Music' },
        ]);
        await settle();

        expect(everyCategory).toHaveBeenCalledTimes(2);
        expect(fixture.componentInstance.xtreamShownCategoryCount()).toBe(4);
    });

    // 5-CATEGORIES-OUVRE-SUR-LA-LISTE-DEJA-LUE-F3: the dialog read this same
    // list again before it drew a row.
    it('hands the manage dialog the list it read, while the column shows what it was read with', async () => {
        open();
        const every = [1, 2, 3, 4, 5].map((id) => ({ id }));
        everyCategory.mockResolvedValue(every);
        const panel = fixture.componentInstance;
        panel.loadXtreamCategoryDialog = async () => class DialogStub {};
        const dialog = TestBed.inject(MatDialog).open as jest.Mock;
        const known = async (closedWith = false) => {
            dialog.mockReturnValueOnce({
                afterClosed: () => of(closedWith),
            });
            await panel.openManageCategories();
            return dialog.mock.lastCall?.[1].data.known;
        };
        fixture.componentRef.setInput('showcase', true);
        fixture.detectChanges();
        // Not read yet: the dialog reads it itself.
        expect(await known()).toBeNull();
        await settle();

        const { categories, shown: onScreen } = await known(true);
        expect(categories).toBe(every);
        expect(every.filter(({ id }) => onScreen.has(id))).toEqual([
            { id: 1 },
            { id: 2 },
            { id: 3 },
        ]);

        // Saved: the list kept is the one before, until the next read. The
        // count stays meanwhile.
        expect(await known()).toBeNull();
        expect(panel.xtreamShownCategoryCount()).toBe(3);
        shown.update((list) => list.slice(0, -1));
        expect(await known()).toBeNull();
        await settle();
        expect((await known()).shown.has(3)).toBe(false);

        // Another section, or the column changed under it: read again first.
        fixture.componentRef.setInput('section', 'series');
        fixture.detectChanges();
        expect(await known()).toBeNull();
        await settle();
        expect(await known()).not.toBeNull();
        shown.update((list) => [...list]);
        expect(await known()).toBeNull();
    });

    // 5-TEL-FILMS-BOITE-CATEGORIES-177MS-F6: on a phone the dialog opened on
    // a spinner, then read a list already in memory.
    it('on a phone, reads the dialog its list while its code loads; empty, late or refused, the dialog reads it', async () => {
        open();
        const panel = fixture.componentInstance;
        panel.loadXtreamCategoryDialog = async () => class DialogStub {};
        const dialog = TestBed.inject(MatDialog).open as jest.Mock;
        const phoneList = async () => {
            dialog.mockClear();
            dialog.mockReturnValueOnce({ afterClosed: () => of(false) });
            await panel.openManageCategories();
            expect(dialog).toHaveBeenCalledTimes(1);
            return dialog.mock.lastCall?.[1].data.phoneList;
        };
        const all = [{ id: 1 }, { id: 2 }];
        everyCategory.mockResolvedValue(all);
        expect(await phoneList()).toEqual({ pc: null, all });
        expect(everyCategory).toHaveBeenLastCalledWith('playlist-1', 'movies');

        // Its PC's list, or its own choices: never the provider's beside it.
        everyCategory.mockClear();
        const pc = [{ xtreamId: 1, name: 'FR', hidden: false, fr: 1 }];
        const read = jest.fn().mockResolvedValue(pc);
        Object.assign(TestBed.inject(XTREAM_DATA_SOURCE), {
            pcCategoryLists: async () => ({ read }),
        });
        expect(await phoneList()).toEqual({ pc, all: [] });
        expect(read).toHaveBeenCalledWith('playlist-1', 'movies');
        expect(everyCategory).not.toHaveBeenCalled();

        for (const answer of [
            () => Promise.resolve([]),
            () => new Promise(() => undefined),
            () => Promise.reject(new Error('offline')),
        ]) {
            read.mockImplementation(answer);
            expect(await phoneList()).toBeNull();
        }

        // The PC's dialog opens on `known`, then its base speaks.
        read.mockClear();
        runtime.supportsXtreamSqliteDataSource = true;
        expect(await phoneList()).toBeNull();
        expect(read).not.toHaveBeenCalled();
    });

    // The same: `import()` answers a task later even once the code is there,
    // and the page drew an image without the dialog meanwhile.
    it('opens the dialog from the code already loaded, at rest or by a first tap, and never keeps a load that failed', async () => {
        class DialogStub {}
        const barPageLoaders = jest.fn(() => []);
        const code = {
            CategoryManagementDialogComponent: DialogStub,
            barPageLoaders,
            loadBarPages: () => new Promise(() => undefined),
        } as unknown as Awaited<ReturnType<typeof xtreamFeature>>;
        const load = jest
            .fn(async () => code)
            .mockRejectedValueOnce(new Error('offline'));
        await expect(xtreamFeature(load)).rejects.toThrow('offline');
        expect(await xtreamFeature(load)).toBe(code);
        expect(await xtreamFeature(load)).toBe(code);
        expect(load).toHaveBeenCalledTimes(2);

        open();
        const dialog = TestBed.inject(MatDialog).open as jest.Mock;
        dialog.mockReturnValueOnce({ afterClosed: () => of(false) });
        await fixture.componentInstance.openManageCategories();
        expect(dialog.mock.lastCall?.[0]).toBe(DialogStub);

        // The rest loads that same code: the first tap finds it there.
        warmBarPages(
            {
                config: [],
                events: new Subject(),
                navigated: true,
            } as unknown as Router,
            TestBed.inject(Injector),
            undefined,
            (run) => run()
        );
        await settle();
        expect(barPageLoaders).toHaveBeenCalledTimes(1);
    });

    // 5-CATEGORIES-LIGNE-AUTRE-LANGUE-TARD-F3: at each visit the button came
    // without its number, and the dialog read its list, until the base spoke.
    it('has its number, and the dialog its list, from the first image of another visit', async () => {
        open();
        const reopen = () => {
            fixture.destroy();
            open();
            fixture.componentRef.setInput('showcase', true);
            fixture.detectChanges();
            return fixture.componentInstance;
        };
        reopen();
        await settle();
        everyCategory.mockReturnValue(new Promise(() => undefined));

        const panel = reopen();
        expect(panel.xtreamShownCategoryCount()).toBe(3);
        panel.loadXtreamCategoryDialog = async () => class DialogStub {};
        const dialog = TestBed.inject(MatDialog).open as jest.Mock;
        dialog.mockReturnValueOnce({ afterClosed: () => of(false) });
        await panel.openManageCategories();
        expect(dialog.mock.lastCall?.[1].data.known.categories).toHaveLength(5);

        // Another list on screen: kept beside it, the total may be wrong.
        shown.update((list) => [...list]);
        expect(reopen().xtreamShownCategoryCount()).toBeNull();
    });

    // 5-FILMS-1ER-CLIC-PROFIL-NEUF-F7: at the first click of every launch
    // the button came without its number, the last thing to change on Films.
    it('has its number from the first image of the next launch, before the base speaks', async () => {
        open();
        /** A launch: what the app keeps in memory is gone. */
        const launch = (section = 'vod') => {
            fixture.destroy();
            const next = TestBed.runInInjectionContext(
                () => new EveryXtreamCategoryService()
            );
            const every = TestBed.inject(EveryXtreamCategoryService);
            Object.assign(every, next);
            open();
            fixture.componentRef.setInput('showcase', true);
            fixture.componentRef.setInput('section', section);
            fixture.detectChanges();
            return fixture.componentInstance;
        };
        launch();
        await settle();
        everyCategory.mockReturnValue(new Promise(() => undefined));

        expect(launch().xtreamShownCategoryCount()).toBe(3);
        // The number is the list's, whatever was kept: one more, hidden since.
        const four = { id: 4, category_id: 4, name: 'Music' };
        shown.update((list) => [...list, four]);
        expect(fixture.componentInstance.xtreamShownCategoryCount()).toBe(4);
        // All shown now: none is masked, and nothing says so.
        const five = { id: 5, category_id: 5, name: 'Local' };
        shown.update((list) => [...list, five]);
        expect(fixture.componentInstance.xtreamShownCategoryCount()).toBeNull();

        // The list not there yet: never « Catégories (0) ».
        shown.set([]);
        expect(launch().xtreamShownCategoryCount()).toBeNull();

        // Séries just opened, the store still on Films: not Films' number.
        localStorage.setItem(
            EVERY_COUNT_KEY,
            JSON.stringify({ 'playlist-1\nseries': 9 })
        );
        shown.set([{ id: 1, category_id: 1, name: 'News' }]);
        const series = launch('series');
        expect(series.xtreamShownCategoryCount()).toBeNull();
        storeSection.set('series');
        expect(series.xtreamShownCategoryCount()).toBe(1);

        // « Mettre à jour les listes » empties the base first: kept all along.
        everyCategory.mockResolvedValue([]);
        shown.update((list) => [...list]);
        await settle();
        expect(launch('series').xtreamShownCategoryCount()).toBe(1);
    });

    it('shares its read with the line and the notice; the last one asked has the last word', async () => {
        open();
        const every = TestBed.inject(EveryXtreamCategoryService);
        const films = categoryListRequest(
            'playlist-1',
            'vod'
        ) as CategoryListRequest;
        let answerFirst: (rows: object[]) => void = () => undefined;
        everyCategory.mockReturnValueOnce(
            new Promise((resolve) => {
                answerFirst = resolve;
            })
        );
        void every.read(films, shown());
        fixture.componentRef.setInput('showcase', true);
        fixture.detectChanges();
        await settle();
        expect(everyCategory).toHaveBeenCalledTimes(1);

        shown.update((list) => [...list]);
        await settle();
        expect(everyCategory).toHaveBeenCalledTimes(2);
        answerFirst(new Array(9).fill({}));
        await settle();
        expect(every.known(films.key)?.categories).toHaveLength(5);
        expect(every.known(films.key)?.shown).toBe(shown());
    });

    it('reads the series of the account on Series, the channels on Direct', async () => {
        open();
        fixture.componentRef.setInput('showcase', true);
        fixture.componentRef.setInput('section', 'series');
        fixture.detectChanges();
        await settle();
        fixture.componentRef.setInput('section', 'live');
        fixture.detectChanges();
        await settle();

        expect(everyCategory.mock.calls.map((call) => call[1])).toEqual([
            'series',
            'live',
        ]);
    });

    it("reads nothing in IPTVnator's own column (no showcase)", async () => {
        open();
        fixture.componentRef.setInput('showcase', false);
        fixture.detectChanges();
        await settle();

        expect(everyCategory).not.toHaveBeenCalled();
        expect(fixture.componentInstance.xtreamShownCategoryCount()).toBeNull();
    });
});
