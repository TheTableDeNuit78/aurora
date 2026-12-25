import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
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
import { PC_CATALOG_FRENCH } from '@iptvnator/shared/interfaces';
import { ContextForeignHiddenChipComponent } from './context-foreign-hidden-chip.component';

type Store = InstanceType<typeof XtreamStore>;
type Settings = InstanceType<typeof SettingsStore>;
type PcLists = Awaited<
    ReturnType<NonNullable<IXtreamDataSource['pcCategoryLists']>>
>;

const CHIP = 'WORKSPACE.CONTEXT.FOREIGN_HIDDEN.CHIP';
const EXCEPTIONS_KEY = 'xtream-category-language-exceptions:p1';

const row = (
    xtreamId: number,
    name: string,
    hidden = false
): XtreamCategoryFromDb => ({
    id: xtreamId - 100,
    name,
    hidden,
    playlist_id: 'p1',
    type: 'live',
    xtream_id: xtreamId,
});

/** FR, three of another language (IT shown by hand), one hidden by hand. */
const base = (): XtreamCategoryFromDb[] => [
    row(201, 'FR | Info'),
    row(202, 'DE | Sport'),
    row(203, 'IT | Cinema'),
    row(204, 'PL | Kino', true),
    row(205, 'EN | Action'),
];

const shownByHand = (
    ...rows: { categoryType: string; xtreamId: number }[]
): string => JSON.stringify({ version: 1, categories: rows });

// 4-3 (C119 4; Hugo, 24 Nov 2026: « oui »): under « Tout », the column says
// how many categories "Show French content only" keeps off it, and a click
// opens « Catégories à afficher ».
describe('ContextForeignHiddenChipComponent (4-3)', () => {
    let fixture: ComponentFixture<ContextForeignHiddenChipComponent>;
    let stored: XtreamCategoryFromDb[];
    let getAllCategories: jest.MockedFunction<
        IXtreamDataSource['getAllCategories']
    >;
    let getAppState: jest.Mock<Promise<string | null>, [string]>;
    let pcRead: jest.Mock<
        Promise<readonly XtreamPcCategory[] | null>,
        [string, string]
    >;
    let storeList: WritableSignal<
        ReturnType<Store['getCategoriesBySelectedType']>
    >;
    let loading: WritableSignal<boolean>;
    let frenchOnly: WritableSignal<boolean>;
    let get: jest.Mock<Observable<string>, [string, object?]>;

    const chip = (): HTMLButtonElement | null =>
        fixture.nativeElement.querySelector(
            '[data-test-id="context-foreign-hidden-chip"]'
        );
    /** The words of the chip, as the fake translation writes them. */
    const chipText = (): string => chip()?.textContent?.trim() ?? '';

    /** Effects, the deferred read, its promises, then the template. */
    async function settle(): Promise<void> {
        for (let i = 0; i < 5; i++) {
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
            readonly saved?: string | null;
            readonly pcList?: readonly XtreamPcCategory[] | null;
            readonly loading?: boolean;
        } = {}
    ): Promise<void> {
        stored = base();
        getAllCategories = jest.fn<
            Promise<XtreamCategoryFromDb[]>,
            Parameters<IXtreamDataSource['getAllCategories']>
        >(async () => stored.map((category) => ({ ...category })));
        getAppState = jest.fn<Promise<string | null>, [string]>(async () =>
            options.saved === undefined
                ? shownByHand({ categoryType: 'live', xtreamId: 203 })
                : options.saved
        );
        pcRead = jest.fn<
            Promise<readonly XtreamPcCategory[] | null>,
            [string, string]
        >(async () => options.pcList ?? null);
        storeList = signal<ReturnType<Store['getCategoriesBySelectedType']>>(
            []
        );
        loading = signal(options.loading ?? false);
        frenchOnly = signal(true);
        get = jest.fn<Observable<string>, [string, object?]>((key, params) =>
            of(params ? `${key}:${JSON.stringify(params)}` : key)
        );
        const store: Pick<
            Store,
            'getCategoriesBySelectedType' | 'isLoadingCategories'
        > = {
            getCategoriesBySelectedType: storeList,
            isLoadingCategories: loading,
        };
        const pcLists = { read: pcRead } as unknown as PcLists;
        const dataSource: Pick<
            IXtreamDataSource,
            'getAllCategories' | 'pcCategoryLists'
        > = {
            getAllCategories,
            pcCategoryLists: async () => pcLists,
        };
        const db: Pick<DatabaseService, 'getAppState'> = { getAppState };
        const runtime: Pick<
            RuntimeCapabilitiesService,
            'supportsXtreamSqliteDataSource'
        > = { supportsXtreamSqliteDataSource: options.sqlite ?? true };
        const settings: Pick<Settings, 'showFrenchContentOnly'> = {
            showFrenchContentOnly: frenchOnly,
        };

        await TestBed.configureTestingModule({
            imports: [ContextForeignHiddenChipComponent],
            providers: [
                { provide: XtreamStore, useValue: store },
                { provide: XTREAM_DATA_SOURCE, useValue: dataSource },
                { provide: DatabaseService, useValue: db },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                { provide: SettingsStore, useValue: settings },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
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

        fixture = TestBed.createComponent(ContextForeignHiddenChipComponent);
        fixture.componentRef.setInput(
            'provider',
            options.provider ?? 'xtreams'
        );
        fixture.componentRef.setInput('playlistId', 'p1');
        fixture.componentRef.setInput('section', options.section ?? 'live');
        await settle();
    }

    afterEach(() => TestBed.resetTestingModule());

    it('says how many of another language the option keeps off the Direct', async () => {
        await setup();
        // DE and EN: IT is shown by hand, PL hidden by hand.
        expect(chipText()).toBe(`${CHIP}:{"count":2}`);
        expect(chip()?.querySelector('mat-icon')).not.toBeNull();
        expect(getAllCategories).toHaveBeenCalledWith('p1', 'live');
        expect(getAppState).toHaveBeenCalledWith(EXCEPTIONS_KEY);
    });

    it('reads the shown-by-hand list of its own type only', async () => {
        await setup({
            saved: shownByHand(
                { categoryType: 'movies', xtreamId: 202 },
                { categoryType: 'live', xtreamId: 205 }
            ),
        });
        // DE (shown by hand in Films only) and IT.
        expect(chipText()).toBe(`${CHIP}:{"count":2}`);
    });

    it('counts all three while none is shown by hand', async () => {
        await setup({ saved: null });
        expect(chipText()).toBe(`${CHIP}:{"count":3}`);
    });

    it('reads Films and Séries under their own type', async () => {
        await setup({ section: 'vod' });
        expect(getAllCategories).toHaveBeenCalledWith('p1', 'movies');
        TestBed.resetTestingModule();
        await setup({ section: 'series' });
        expect(getAllCategories).toHaveBeenCalledWith('p1', 'series');
    });

    it('says nothing when none is kept off', async () => {
        await setup({
            saved: shownByHand(
                { categoryType: 'live', xtreamId: 202 },
                { categoryType: 'live', xtreamId: 203 },
                { categoryType: 'live', xtreamId: 205 }
            ),
        });
        expect(chip()).toBeNull();
    });

    it('goes when "Show French content only" is turned off', async () => {
        await setup();
        expect(chip()).not.toBeNull();
        frenchOnly.set(false);
        await settle();
        expect(chip()).toBeNull();
    });

    it('reads nothing outside an Xtream list', async () => {
        await setup({ provider: 'stalker' });
        expect(chip()).toBeNull();
        TestBed.resetTestingModule();
        await setup({ section: 'favorites' });
        expect(chip()).toBeNull();
        expect(getAllCategories).not.toHaveBeenCalled();
    });

    it('waits for the store to load, then reads', async () => {
        await setup({ loading: true });
        expect(getAllCategories).not.toHaveBeenCalled();
        loading.set(false);
        await settle();
        expect(chipText()).toBe(`${CHIP}:{"count":2}`);
    });

    it('reads again once the store reloads its list (the dialog saved)', async () => {
        await setup();
        expect(chipText()).toBe(`${CHIP}:{"count":2}`);
        stored = stored.map((category) =>
            category.xtream_id === 202
                ? { ...category, hidden: true }
                : category
        );
        storeList.set([]);
        await settle();
        expect(chipText()).toBe(`${CHIP}:{"count":1}`);
    });

    it('opens « Catégories à afficher » on a click', async () => {
        await setup();
        const chosen = jest.fn();
        fixture.componentInstance.choose.subscribe(chosen);
        chip()?.click();
        expect(chosen).toHaveBeenCalledTimes(1);
    });

    describe('on a phone its PC feeds', () => {
        const pcList: XtreamPcCategory[] = [
            { xtreamId: 201, name: 'FR | Info', hidden: false },
            {
                xtreamId: 202,
                name: 'DE | Sport',
                hidden: false,
                fr: PC_CATALOG_FRENCH.hidden,
            },
            {
                xtreamId: 203,
                name: 'IT | Cinema',
                hidden: false,
                fr: PC_CATALOG_FRENCH.kept,
            },
            { xtreamId: 204, name: 'PL | Kino', hidden: true },
        ];

        it('counts from the PC’s list, never its own base', async () => {
            await setup({ sqlite: false, pcList });
            expect(chipText()).toBe(`${CHIP}:{"count":1}`);
            expect(pcRead).toHaveBeenCalledWith('p1', 'live');
            expect(getAllCategories).not.toHaveBeenCalled();
            expect(getAppState).not.toHaveBeenCalled();
        });

        it('says nothing fed by the provider alone (no PC list)', async () => {
            await setup({ sqlite: false, pcList: null });
            expect(pcRead).toHaveBeenCalled();
            expect(chip()).toBeNull();
        });
    });
});
