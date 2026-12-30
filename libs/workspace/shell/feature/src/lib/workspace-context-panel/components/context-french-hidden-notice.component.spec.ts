import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    MatSnackBar,
    MatSnackBarRef,
    TextOnlySnackBar,
} from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { Observable, of, Subject } from 'rxjs';
import {
    IXtreamDataSource,
    XTREAM_DATA_SOURCE,
    XtreamCategoryFromDb,
    XtreamPcCategory,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    DatabaseService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { EveryXtreamCategoryService } from '../every-xtream-category.service';
import { ContextFrenchHiddenNoticeComponent } from './context-french-hidden-notice.component';

type Store = InstanceType<typeof XtreamStore>;
type Settings = InstanceType<typeof SettingsStore>;
type PcLists = Awaited<
    ReturnType<NonNullable<IXtreamDataSource['pcCategoryLists']>>
>;

const NOTICE = 'WORKSPACE.CONTEXT.FRENCH_HIDDEN.NOTICE';

const category = (
    id: number,
    name: string,
    hidden: boolean,
    playlistId = 'p1'
): XtreamCategoryFromDb => ({
    id,
    name,
    hidden,
    playlist_id: playlistId,
    type: 'movies',
    xtream_id: 500 + id,
});

/** The acceptance's films: three French, one English, all four hidden. */
const films = (dramaHidden = true): XtreamCategoryFromDb[] => [
    category(11, 'FR| Action', true),
    category(12, 'FR| Comédie', true),
    category(13, 'FR| Drame', dramaHidden),
    category(14, 'EN| Action', true),
    category(15, 'Nouveautés', false),
];
const idsDesTroisFr = [11, 12, 13];

describe('ContextFrenchHiddenNoticeComponent (3R-CATEGORIES-FR-CACHEES C)', () => {
    let fixture: ComponentFixture<ContextFrenchHiddenNoticeComponent>;
    let stored: Record<string, XtreamCategoryFromDb[]>;
    let getAllCategories: jest.MockedFunction<
        IXtreamDataSource['getAllCategories']
    >;
    let updateCategoryVisibility: jest.MockedFunction<
        DatabaseService['updateCategoryVisibility']
    >;
    let reloadCategories: jest.MockedFunction<Store['reloadCategories']>;
    let storeList: WritableSignal<
        ReturnType<Store['getCategoriesBySelectedType']>
    >;
    let loading: WritableSignal<boolean>;
    let frenchOnly: WritableSignal<boolean>;
    let undo$: Subject<void>;
    let open: jest.Mock<
        MatSnackBarRef<TextOnlySnackBar>,
        Parameters<MatSnackBar['open']>
    >;
    let get: jest.Mock<Observable<string>, [string, object?]>;

    const notice = (): HTMLElement | null =>
        fixture.nativeElement.querySelector(
            '[data-test-id="context-french-hidden-notice"]'
        );
    const showButton = (): HTMLButtonElement =>
        fixture.nativeElement.querySelector(
            '[data-test-id="context-french-hidden-show"]'
        );
    /** The parameters the notice's words were last translated with. */
    const translateArgs = (): object | undefined => {
        const calls = get.mock.calls.filter(([key]) => key.startsWith(NOTICE));
        return calls.length ? calls[calls.length - 1][1] : undefined;
    };
    const translatedKeys = (): string[] => get.mock.calls.map(([key]) => key);

    /** Effects, the deferred read, its promise, then the template. */
    async function settle(): Promise<void> {
        for (let i = 0; i < 4; i++) {
            fixture.detectChanges();
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
        fixture.detectChanges();
    }

    async function setup(
        options: {
            readonly section?: string;
            readonly provider?: string;
            readonly sqlite?: boolean;
            readonly rows?: XtreamCategoryFromDb[];
            /** What a phone keeps, or its PC lends it. */
            readonly lists?: PcLists;
        } = {}
    ): Promise<void> {
        stored = { p1: options.rows ?? films() };
        getAllCategories = jest.fn<
            Promise<XtreamCategoryFromDb[]>,
            Parameters<IXtreamDataSource['getAllCategories']>
        >(async (playlistId) =>
            (stored[playlistId] ?? []).map((row) => ({ ...row }))
        );
        updateCategoryVisibility = jest.fn<
            Promise<boolean>,
            Parameters<DatabaseService['updateCategoryVisibility']>
        >(async () => true);
        reloadCategories = jest.fn(async () => undefined);
        storeList = signal<ReturnType<Store['getCategoriesBySelectedType']>>(
            []
        );
        loading = signal(false);
        frenchOnly = signal(true);
        undo$ = new Subject<void>();
        open = jest.fn<
            MatSnackBarRef<TextOnlySnackBar>,
            Parameters<MatSnackBar['open']>
        >(
            () =>
                ({
                    onAction: () => undo$.asObservable(),
                }) as unknown as MatSnackBarRef<TextOnlySnackBar>
        );
        get = jest.fn<Observable<string>, [string, object?]>((key, params) =>
            of(params ? `${key}:${JSON.stringify(params)}` : key)
        );
        const store: Pick<
            Store,
            | 'getCategoriesBySelectedType'
            | 'isLoadingCategories'
            | 'reloadCategories'
        > = {
            getCategoriesBySelectedType: storeList,
            isLoadingCategories: loading,
            reloadCategories,
        };
        const { lists } = options;
        const dataSource: Pick<
            IXtreamDataSource,
            'getAllCategories' | 'pcCategoryLists'
        > = {
            getAllCategories,
            ...(lists ? { pcCategoryLists: async () => lists } : {}),
        };
        const db: Pick<DatabaseService, 'updateCategoryVisibility'> = {
            updateCategoryVisibility,
        };
        const runtime: Pick<
            RuntimeCapabilitiesService,
            'supportsXtreamSqliteDataSource'
        > = { supportsXtreamSqliteDataSource: options.sqlite ?? true };
        const settings: Pick<Settings, 'showFrenchContentOnly'> = {
            showFrenchContentOnly: frenchOnly,
        };
        const snackBar: Pick<MatSnackBar, 'open'> = { open };

        await TestBed.configureTestingModule({
            imports: [ContextFrenchHiddenNoticeComponent],
            providers: [
                { provide: XtreamStore, useValue: store },
                { provide: XTREAM_DATA_SOURCE, useValue: dataSource },
                { provide: DatabaseService, useValue: db },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                { provide: SettingsStore, useValue: settings },
                { provide: MatSnackBar, useValue: snackBar },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string, params?: { count?: number }) =>
                            params?.count === undefined
                                ? key
                                : `${key}:${params.count}`,
                        get,
                        stream: (key: string) => of(key),
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        currentLang: 'fr',
                        defaultLang: 'fr',
                    },
                },
            ],
        }).compileComponents();

        openPage(options);
        await settle();
    }

    function openPage({
        provider = 'xtreams',
        section = 'vod',
    }: { readonly provider?: string; readonly section?: string } = {}): void {
        fixture = TestBed.createComponent(ContextFrenchHiddenNoticeComponent);
        fixture.componentRef.setInput('provider', provider);
        fixture.componentRef.setInput('playlistId', 'p1');
        fixture.componentRef.setInput('section', section);
    }

    afterEach(() => TestBed.resetTestingModule());

    // ── The acceptance (C406 C), as written ───────────────────────────────

    it('1. says it with "French only" on, with the number of French categories', async () => {
        await setup();
        expect(notice()).not.toBeNull();
        expect(translateArgs()).toEqual({ count: 3 });
        expect(translatedKeys()).toContain(`${NOTICE}_MANY`);
        expect(translatedKeys()).toContain(
            'WORKSPACE.CONTEXT.FRENCH_HIDDEN.SHOW_MANY'
        );
        expect(getAllCategories).toHaveBeenCalledWith('p1', 'movies');
    });

    it('3. says nothing with "French only" off', async () => {
        await setup();
        frenchOnly.set(false);
        await settle();
        expect(notice()).toBeNull();
    });

    it('4. says nothing in the Direct', async () => {
        await setup({ section: 'live' });
        expect(notice()).toBeNull();
        expect(getAllCategories).not.toHaveBeenCalled();
    });

    it('5. « Les montrer » writes once, the three French ones shown, then reloads', async () => {
        await setup();
        showButton().click();
        await settle();
        expect(updateCategoryVisibility).toHaveBeenCalledTimes(1);
        expect(updateCategoryVisibility).toHaveBeenCalledWith(
            idsDesTroisFr,
            false,
            true
        );
        expect(reloadCategories).toHaveBeenCalledTimes(1);
        // Done: the word leaves at once, the message says how many.
        expect(notice()).toBeNull();
        expect(open).toHaveBeenCalledWith(
            'WORKSPACE.CONTEXT.FRENCH_HIDDEN.SHOWN_MANY:3',
            'WORKSPACE.CONTEXT.FRENCH_HIDDEN.UNDO',
            expect.objectContaining({ duration: expect.any(Number) })
        );
    });

    it('6. « Annuler » hides the same three again', async () => {
        await setup();
        showButton().click();
        await settle();
        stored['p1'] = films(false).map((row) =>
            idsDesTroisFr.includes(row.id) ? { ...row, hidden: false } : row
        );
        undo$.next();
        await settle();
        expect(updateCategoryVisibility).toHaveBeenLastCalledWith(
            idsDesTroisFr,
            true,
            true
        );
        expect(updateCategoryVisibility).toHaveBeenCalledTimes(2);
        expect(reloadCategories).toHaveBeenCalledTimes(2);
        // Hidden again: the word is back.
        expect(notice()).not.toBeNull();
    });

    it('7. a failed write leaves the word, and reloads nothing', async () => {
        await setup();
        updateCategoryVisibility.mockResolvedValueOnce(false);
        showButton().click();
        await settle();
        expect(notice()).not.toBeNull();
        expect(reloadCategories).not.toHaveBeenCalled();
        expect(open).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith(
            'WORKSPACE.CONTEXT.FRENCH_HIDDEN.FAILED',
            'CLOSE',
            { duration: 3000 }
        );
    });

    // ── The other cases ───────────────────────────────────────────────────

    it('a rejected write is a failure too', async () => {
        await setup();
        updateCategoryVisibility.mockRejectedValueOnce(new Error('ipc'));
        showButton().click();
        await settle();
        expect(notice()).not.toBeNull();
        expect(reloadCategories).not.toHaveBeenCalled();
        expect(showButton().disabled).toBe(false);
    });

    it('two quick clicks write once, the button off meanwhile', async () => {
        await setup();
        let release: (saved: boolean) => void = () => undefined;
        updateCategoryVisibility.mockImplementationOnce(
            () =>
                new Promise<boolean>((resolve) => {
                    release = resolve;
                })
        );
        showButton().click();
        showButton().click();
        fixture.detectChanges();
        expect(showButton().disabled).toBe(true);
        showButton().click();
        release(true);
        await settle();
        expect(updateCategoryVisibility).toHaveBeenCalledTimes(1);
        expect(reloadCategories).toHaveBeenCalledTimes(1);
    });

    it('says it of Séries too, read as « series »', async () => {
        await setup({ section: 'series' });
        expect(getAllCategories).toHaveBeenCalledWith('p1', 'series');
        expect(notice()).not.toBeNull();
    });

    it('speaks in the singular for one French category', async () => {
        await setup({
            rows: [
                category(21, 'FR| Action', true),
                category(22, 'Nouveautés', false),
            ],
        });
        expect(notice()).not.toBeNull();
        expect(translateArgs()).toEqual({ count: 1 });
        expect(translatedKeys()).toContain(`${NOTICE}_ONE`);
        expect(translatedKeys()).toContain(
            'WORKSPACE.CONTEXT.FRENCH_HIDDEN.SHOW_ONE'
        );
    });

    it('says nothing without a French category', async () => {
        await setup({
            rows: [
                category(31, 'EN| Action', true),
                category(32, 'Nouveautés', true),
            ],
        });
        expect(notice()).toBeNull();
    });

    it('says nothing for a Stalker account', async () => {
        await setup({ provider: 'stalker' });
        expect(notice()).toBeNull();
        expect(getAllCategories).not.toHaveBeenCalled();
    });

    it('says nothing with neither a base nor a phone’s lists', async () => {
        await setup({ sqlite: false });
        expect(notice()).toBeNull();
        expect(getAllCategories).not.toHaveBeenCalled();
    });

    // The mobile app, 4.64: a phone has no base; the lists it keeps, or its
    // PC's, say which ones he hid (4.5), by the provider's own numbers.
    describe('on a phone', () => {
        let list: XtreamPcCategory[] | null;
        let save: jest.Mock<Promise<boolean>, Parameters<PcLists['save']>>;

        beforeEach(() => {
            list = [
                { xtreamId: 511, name: 'FR| Action', hidden: true },
                { xtreamId: 512, name: 'FR| Comédie', hidden: true },
                { xtreamId: 514, name: 'EN| Action', hidden: true },
                { xtreamId: 515, name: 'Nouveautés', hidden: false },
            ];
            save = jest.fn<Promise<boolean>, Parameters<PcLists['save']>>(
                async () => true
            );
        });

        const onPhone = () =>
            setup({ sqlite: false, lists: { read: async () => list, save } });

        it('says it from its own lists, never from the base; nothing without them', async () => {
            await onPhone();
            expect(notice()).not.toBeNull();
            expect(translateArgs()).toEqual({ count: 2 });
            expect(getAllCategories).not.toHaveBeenCalled();

            list = null;
            storeList.set([]);
            await settle();
            expect(notice()).toBeNull();
        });

        it('« Les montrer » shows the two there, « Annuler » hides the same two', async () => {
            await onPhone();
            showButton().click();
            await settle();
            // Not a word on the foreign ones shown by hand: they stay.
            expect(save.mock.calls).toEqual([
                ['p1', 'movies', { hide: [], show: [511, 512] }],
            ]);
            expect(updateCategoryVisibility).not.toHaveBeenCalled();
            expect(notice()).toBeNull();
            expect(reloadCategories).toHaveBeenCalledTimes(1);

            undo$.next();
            await settle();
            expect(save.mock.calls.slice(1)).toEqual([
                ['p1', 'movies', { hide: [511, 512], show: [] }],
            ]);
            expect(notice()).not.toBeNull();
        });

        it('not saved — its PC away —, nothing moves, and it is said', async () => {
            await onPhone();
            save.mockResolvedValueOnce(false);
            showButton().click();
            await settle();
            expect(notice()).not.toBeNull();
            expect(reloadCategories).not.toHaveBeenCalled();
            expect(open.mock.calls.map(([message]) => message)).toEqual([
                'WORKSPACE.CONTEXT.FRENCH_HIDDEN.FAILED',
            ]);
        });

        it('leaves the number of « Catégories (N) » what the others read', async () => {
            await onPhone();
            const every = TestBed.inject(EveryXtreamCategoryService);
            expect(every.known('p1\nmovies')).toBeNull();
            expect(every.known('p1\nmovies\nphone')?.categories).toHaveLength(
                4
            );
        });

        it('on Films’ page, takes no place once it has nothing to say', async () => {
            await onPhone();
            fixture.componentRef.setInput('page', true);
            fixture.detectChanges();
            const { classList } = fixture.nativeElement as HTMLElement;
            expect([...classList]).toEqual(['is-on-page']);

            showButton().click();
            await settle();
            expect([...classList]).toEqual(['is-on-page', 'is-silent']);
        });
    });

    it('2. says nothing once « FR| Drame » is shown nor while the categories load, then reads them', async () => {
        await setup({ rows: films(false) });
        expect(notice()).toBeNull();
        loading.set(true);
        stored['p1'] = films();
        storeList.set([]);
        await settle();
        expect(notice()).toBeNull();
        loading.set(false);
        await settle();
        expect(notice()).not.toBeNull();
    });

    it('works it out again when the store reloads its list', async () => {
        await setup();
        expect(notice()).not.toBeNull();
        // Another PC showed « FR| Drame »: the list is read again.
        stored['p1'] = films(false);
        storeList.set([]);
        await settle();
        expect(notice()).toBeNull();
    });

    // 5-CATEGORIES-LIGNE-AUTRE-LANGUE-TARD-F3: it came after the list.
    it('is there from the first image when the page opens again, then the base has the last word', async () => {
        await setup();
        stored['p1'] = films(false);
        fixture.destroy();
        openPage();
        fixture.detectChanges();
        expect(notice()).not.toBeNull();
        await settle();
        expect(notice()).toBeNull();
    });

    it('works it out again for another account, never showing the last one', async () => {
        await setup();
        stored['p2'] = [category(41, 'FR| Action', false, 'p2')];
        fixture.componentRef.setInput('playlistId', 'p2');
        fixture.detectChanges();
        expect(notice()).toBeNull();
        await settle();
        expect(getAllCategories).toHaveBeenLastCalledWith('p2', 'movies');
        expect(notice()).toBeNull();
    });

    it('another account during the write: the write is done, nothing reloaded', async () => {
        await setup();
        stored['p2'] = [category(41, 'FR| Action', false, 'p2')];
        let release: (saved: boolean) => void = () => undefined;
        updateCategoryVisibility.mockImplementationOnce(
            () =>
                new Promise<boolean>((resolve) => {
                    release = resolve;
                })
        );
        showButton().click();
        fixture.componentRef.setInput('playlistId', 'p2');
        fixture.detectChanges();
        release(true);
        await settle();
        expect(updateCategoryVisibility).toHaveBeenCalledWith(
            idsDesTroisFr,
            false,
            true
        );
        expect(reloadCategories).not.toHaveBeenCalled();

        // « Annuler » there hides the first account's three again, and
        // reloads nothing of the second.
        undo$.next();
        await settle();
        expect(updateCategoryVisibility).toHaveBeenLastCalledWith(
            idsDesTroisFr,
            true,
            true
        );
        expect(reloadCategories).not.toHaveBeenCalled();
    });

    it('Films to Séries of the same account during the write still reloads it', async () => {
        await setup();
        let release: (saved: boolean) => void = () => undefined;
        updateCategoryVisibility.mockImplementationOnce(
            () =>
                new Promise<boolean>((resolve) => {
                    release = resolve;
                })
        );
        showButton().click();
        fixture.componentRef.setInput('section', 'series');
        fixture.detectChanges();
        release(true);
        await settle();
        expect(reloadCategories).toHaveBeenCalledTimes(1);
    });

    it('gone before the write ends: the write is kept, nothing reloaded', async () => {
        await setup();
        let release: (saved: boolean) => void = () => undefined;
        updateCategoryVisibility.mockImplementationOnce(
            () =>
                new Promise<boolean>((resolve) => {
                    release = resolve;
                })
        );
        showButton().click();
        fixture.destroy();
        release(true);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(updateCategoryVisibility).toHaveBeenCalledTimes(1);
        expect(reloadCategories).not.toHaveBeenCalled();
    });
});
