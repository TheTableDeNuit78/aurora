import { SourceActivityService } from '@iptvnator/services';
import { MatDialog } from '@angular/material/dialog';
import { PlaylistRefreshActionService } from '@iptvnator/playlist/shared/ui';
import {
    Component,
    input,
    output,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import {
    M3uPlaylistsShownService,
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { SourceStatusService } from '@iptvnator/portal/shared/data-access';
import { PwaXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import { SourceRemovalService } from '@iptvnator/playlist/shared/ui';
import { SourcesViewStateService } from '@iptvnator/playlist/shared/util';
import {
    DatabaseService,
    DataService,
    RuntimeCapabilitiesService,
    SortBy,
    SortOrder,
    SortService,
} from '@iptvnator/services';
import {
    CONNECTIVITY_GUARD_RESET,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import {
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
} from '@iptvnator/ui/components';
import { WORKSPACE_SHELL_ACTIONS } from '@iptvnator/workspace/shell/util';
import { By } from '@angular/platform-browser';
import { PlaylistInfoComponent } from '@iptvnator/playlist/shared/ui';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { CATALOG_LIST_SEARCH } from '@iptvnator/portal/shared/util';
import { AccountFactsService } from './account-facts.service';
import { WorkspaceSourcesComponent } from './workspace-sources.component';
import { provideHttpClient } from '@angular/common/http';
import {
    HttpTestingController,
    provideHttpClientTesting,
    type TestRequest,
} from '@angular/common/http/testing';
import {
    CONNECTION_KEY,
    prepareSourceConnection,
} from '@iptvnator/services/source-sync/connection';

@Component({
    selector: 'app-recent-playlists',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockRecentPlaylistsComponent {
    readonly searchQueryInput = input('');
    readonly addPlaylistClicked = output<void>();
}

@Component({
    selector: 'app-account-poster',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockAccountPosterComponent {
    readonly account = input<PlaylistMeta>();
    readonly others = input<readonly PlaylistMeta[]>([]);
    readonly canPrepare = input(false);
    readonly canTakeOver = input(false);
    readonly busy = input(false);
    readonly catalogue = input<unknown>(null);
    readonly deleteStep = input('');
    readonly deleteProgress = input<number | null>(null);
    readonly canStopDelete = input(false);
    readonly cleanCount = input(0);
    readonly choose = output<PlaylistMeta>();
    readonly prepare = output<PlaylistMeta>();
    readonly edit = output<PlaylistMeta>();
    readonly remove = output<PlaylistMeta>();
    readonly stopDelete = output<PlaylistMeta>();
    readonly add = output<void>();
    readonly takeOver = output<readonly PlaylistMeta[]>();
    readonly clean = output<void>();
}

@Component({
    selector: 'app-server-health',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockServerHealthComponent {
    readonly accounts = input<readonly PlaylistMeta[]>([]);
    readonly openId = input<string | null>(null);
}

/** What the shell's field holds, letter by letter. */
const typed = signal('');

/** Sources whose delete waits for its « Annuler ». */
const pendingIds = signal<ReadonlySet<string>>(new Set());

/** Deletes under way, by id, as `SourceDeleteProgressService` reports them. */
const deleting = signal<
    ReadonlyMap<
        string,
        { step: string; share: number | null; stoppable: boolean }
    >
>(new Map());

const PLAYLISTS = [
    { _id: 'playlist-1', title: 'Playlist 1', url: 'https://a.example/1.m3u' },
    {
        _id: 'playlist-2',
        title: 'Playlist 2',
        serverUrl: 'http://x.example',
        username: 'u',
        password: 'p',
    },
] as PlaylistMeta[];

// IPTVnator's header (title, count, sort, Clean up) is only for a library
// without accounts since S2-6: with one, « Comptes » is its poster alone. The
// second playlist keeps the id the status mock calls « bad ».
const M3U_ONLY = [
    PLAYLISTS[0],
    { _id: 'playlist-2', title: 'Playlist 2', url: 'https://a.example/2.m3u' },
] as PlaylistMeta[];

describe('WorkspaceSourcesComponent', () => {
    // « Playlists M3U » (#3309): shown here unless a test hides it.
    const m3uShown = signal(true);
    beforeEach(() => m3uShown.set(true));
    let fixture: ComponentFixture<WorkspaceSourcesComponent>;
    let setSortOptions: jest.Mock;
    let factsRead: jest.Mock;
    let countContent: jest.Mock;
    let ensureChecked: jest.Mock;
    let activePlaylistId: ReturnType<typeof signal<string | null>>;
    let allPlaylistsLoaded: ReturnType<typeof signal<boolean>>;

    beforeEach(async () => {
        localStorage.clear();
        setSortOptions = jest.fn();
        ensureChecked = jest.fn();
        factsRead = jest.fn().mockResolvedValue(undefined);
        countContent = jest
            .fn()
            .mockResolvedValue({ live: 3, movie: 5, series: 2 });
        activePlaylistId = signal<string | null>(null);
        allPlaylistsLoaded = signal(true);
        deleting.set(new Map());
        typed.set('');
        await TestBed.configureTestingModule({
            imports: [WorkspaceSourcesComponent, NoopAnimationsModule],
            providers: [
                {
                    provide: MatDialog,
                    useValue: { getDialogById: jest.fn(), open: jest.fn() },
                },
                {
                    provide: PlaylistRefreshActionService,
                    useValue: {
                        isSourceBusy: jest.fn((id) => id === 'busy'),
                        canRefresh: jest.fn(() => true),
                        refresh: jest.fn(),
                    },
                },
                {
                    provide: AccountFactsService,
                    useValue: { read: factsRead },
                },
                {
                    provide: DatabaseService,
                    useValue: { countContent },
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        activePlaylistId,
                        allPlaylistsLoaded,
                        activatePlaylist: jest.fn(),
                        selectPlaylist: jest.fn(),
                    },
                },
                provideMockStore({
                    selectors: [
                        { selector: selectAllPlaylistsMeta, value: PLAYLISTS },
                        { selector: selectPlaylistsLoadingFlag, value: true },
                    ],
                }),
                // T-TEL-COMPTES-CATALOGUE: the phone asks the PC's server.
                provideHttpClient(),
                provideHttpClientTesting(),
                {
                    provide: PwaXtreamDataSource,
                    useValue: {
                        countKeptLists: async () => ({
                            live: 3,
                            movie: 7,
                            series: 2,
                        }),
                        prepareKeptLists: jest.fn(),
                    },
                },
                {
                    provide: DataService,
                    useValue: { sendIpcEvent: jest.fn() },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsSourceHealth: true,
                        supportsXtreamSqliteDataSource: true,
                    },
                },
                {
                    provide: SourceStatusService,
                    useValue: {
                        supportsStatusFilter: true,
                        statusOf: (p: PlaylistMeta) => ({
                            reachability: p._id === 'playlist-2' ? 'bad' : 'ok',
                        }),
                        tracks: () => true,
                        ensureChecked,
                    },
                },
                {
                    provide: SourceRemovalService,
                    useValue: {
                        pendingIds,
                        isPending: () => false,
                        canTakeOver: () => true,
                        remove: jest.fn(),
                        progress: {
                            message: (id: string) =>
                                deleting().get(id)?.step ?? '',
                            progress: (id: string) =>
                                deleting().get(id)?.share ?? null,
                            canCancel: (id: string) =>
                                !!deleting().get(id)?.stoppable,
                            cancel: jest.fn().mockResolvedValue(undefined),
                        },
                    },
                },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        queryParamMap: of(convertToParamMap({})),
                    },
                },
                {
                    provide: CATALOG_LIST_SEARCH,
                    useValue: { query: typed, input: jest.fn() },
                },
                {
                    provide: M3uPlaylistsShownService,
                    useValue: { shown: m3uShown },
                },
                {
                    provide: SortService,
                    useValue: {
                        getSortOptions: () =>
                            of({
                                by: SortBy.DATE_ADDED,
                                order: SortOrder.DESC,
                            }),
                        setSortOptions: (options: unknown) =>
                            setSortOptions(options),
                    },
                },
                {
                    provide: WORKSPACE_SHELL_ACTIONS,
                    useValue: {
                        openAddPlaylistDialog: jest.fn(),
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) =>
                            key === 'HOME.SORT_OPTIONS.NEWEST'
                                ? 'Date added (Newest first)'
                                : key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        })
            .overrideComponent(WorkspaceSourcesComponent, {
                set: {
                    imports: [
                        MatButtonModule,
                        MatDividerModule,
                        MatIconModule,
                        MatMenuModule,
                        MenuItemRadioCheckDirective,
                        MenuItemRadioDirective,
                        MockAccountPosterComponent,
                        MockServerHealthComponent,
                        MockRecentPlaylistsComponent,
                        TranslatePipe,
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(WorkspaceSourcesComponent);
    });

    function useM3uOnly(): void {
        const store = TestBed.inject(MockStore);
        store.overrideSelector(selectAllPlaylistsMeta, M3U_ONLY);
        store.refreshState();
    }

    it('protects startup auto-refresh sources across the whole library', () => {
        const release = TestBed.inject(SourceActivityService).begin([
            'startup',
        ]);
        fixture.componentInstance.openCleanup();
        const context = (TestBed.inject(MatDialog).open as jest.Mock).mock
            .calls[0][1].data;
        expect(context.protected('startup')).toBe(true);
        release();
        expect(context.protected('startup')).toBe(false);
    });

    it('protects a source refreshing through the persistent header', () => {
        fixture.componentInstance.openCleanup();
        const open = TestBed.inject(MatDialog).open as jest.Mock;
        const context = open.mock.calls[0][1].data;
        expect(context.protected('busy')).toBe(true);
        expect(context.protected('other')).toBe(false);
    });

    // The cause held here (5-COMPTES-CHAQUE-LETTRE-F3): the cards read `q`,
    // which the shell writes 0.3 s after the last letter.
    it('filters the cards at each letter, before the address has it', () => {
        useM3uOnly();
        fixture.detectChanges();
        const cards = fixture.debugElement.query(
            By.directive(MockRecentPlaylistsComponent)
        ).componentInstance as MockRecentPlaylistsComponent;
        expect(cards.searchQueryInput()).toBe('');

        typed.set('list 2');
        fixture.detectChanges();
        expect(cards.searchQueryInput()).toBe('list 2');

        typed.set('');
        fixture.detectChanges();
        expect(cards.searchQueryInput()).toBe('');
    });

    // C577 B (Hugo, 19 Dec 2026 at 01:13: « Écran de source, faut le
    // supprimer. »): IPTVnator's « Sources » — every source counted, with its
    // filters — showed on « Comptes » without an account.
    it('shows « Playlists M3U » on « Comptes » while there is no account', async () => {
        useM3uOnly();
        fixture.detectChanges();
        await fixture.whenStable();

        const element = fixture.nativeElement as HTMLElement;
        expect(element.querySelector('.sources-page--m3u')).not.toBeNull();
        expect(
            element.querySelector('.sources-header h2')?.textContent?.trim()
        ).toBe('WORKSPACE.SHELL.BAR.M3U');
        expect(element.querySelector('.sort-trigger')).not.toBeNull();
        expect(
            element.querySelector('[data-test-id="m3u-add-card"]')
        ).not.toBeNull();
        // The header stays; the list below it scrolls.
        const scroller = element.querySelector('.sources-content');
        expect(scroller?.classList).toContain('app-scrollbar');
        expect(
            scroller?.contains(element.querySelector('.sources-header'))
        ).toBe(false);
    });

    it('titles « Playlists M3U » alone, as the old Aurora (T18)', async () => {
        TestBed.inject(SourcesViewStateService).setType('m3u');
        fixture.detectChanges();
        await fixture.whenStable();

        const element = fixture.nativeElement as HTMLElement;
        expect(element.querySelector('.sources-page--m3u')).not.toBeNull();
        expect(
            element.querySelector('.sources-title')?.textContent?.trim()
        ).toBe('WORKSPACE.SHELL.BAR.M3U');
        // Its sort and Clean up stay.
        expect(element.querySelector('.sort-trigger')).not.toBeNull();
        expect(element.querySelector('.cleanup-trigger')).not.toBeNull();
    });

    // #3309: « Playlists M3U » kept from before, M3U hidden since — no tab
    // leads there any more.
    it('opens on « Comptes » when M3U is hidden, once the library is read', () => {
        const store = TestBed.inject(MockStore);
        store.overrideSelector(selectPlaylistsLoadingFlag, false);
        store.refreshState();
        const viewState = TestBed.inject(SourcesViewStateService);
        viewState.setType('m3u');
        m3uShown.set(false);
        fixture.detectChanges();
        expect(viewState.type()).toBe('m3u');

        store.overrideSelector(selectPlaylistsLoadingFlag, true);
        store.refreshState();
        fixture.detectChanges();
        expect(viewState.type()).toBe('all');
    });

    it('keeps the « Playlists M3U » title over its empty screen (T18)', async () => {
        const store = TestBed.inject(MockStore);
        store.overrideSelector(selectAllPlaylistsMeta, []);
        store.refreshState();
        TestBed.inject(SourcesViewStateService).setType('m3u');
        fixture.detectChanges();
        await fixture.whenStable();

        const element = fixture.nativeElement as HTMLElement;
        expect(
            element.querySelector('.sources-title')?.textContent?.trim()
        ).toBe('WORKSPACE.SHELL.BAR.M3U');
        // Nothing to sort or clean.
        expect(element.querySelector('.sources-header__actions')).toBeNull();

        // « Comptes » with nothing keeps the welcome, without a header.
        TestBed.inject(SourcesViewStateService).setType('all');
        fixture.detectChanges();
        expect(element.querySelector('.sources-header')).toBeNull();
        expect(element.querySelector('.sources-page--m3u')).toBeNull();
    });

    it('hides sort and Clean up on « Playlists M3U » with an Xtream account only (T18)', async () => {
        const store = TestBed.inject(MockStore);
        store.overrideSelector(selectAllPlaylistsMeta, [PLAYLISTS[1]]);
        store.refreshState();
        TestBed.inject(SourcesViewStateService).setType('m3u');
        fixture.detectChanges();
        await fixture.whenStable();

        const element = fixture.nativeElement as HTMLElement;
        expect(
            element.querySelector('.sources-title')?.textContent?.trim()
        ).toBe('WORKSPACE.SHELL.BAR.M3U');
        expect(element.querySelector('.sources-header__actions')).toBeNull();

        // S2-6 (C167 b): the account's « Comptes » is its poster alone — no
        // header, sort or Clean up there either.
        TestBed.inject(SourcesViewStateService).setType('all');
        fixture.detectChanges();
        expect(element.querySelector('app-account-poster')).not.toBeNull();
        expect(element.querySelector('.sources-header')).toBeNull();
    });

    // C91 B (Hugo, 20 Nov 2026 at 03:33): the old « Playlists M3U » always
    // ended on its « Ajouter une playlist » form (`notes/ecrans-ancien/
    // playlists.md` §1, item 6); Aurora keeps its place and title as one card
    // whose button opens IPTVnator's Add dialog on M3U — one import only.
    describe('the « Ajouter une playlist » card (C91 B)', () => {
        const card = () =>
            (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
                '[data-test-id="m3u-add-card"]'
            );

        it.each([
            ['with playlists', PLAYLISTS],
            ['empty', []],
        ])(
            'ends « Playlists M3U » %s, its button opening the M3U Add dialog',
            async (_, playlists) => {
                const store = TestBed.inject(MockStore);
                store.overrideSelector(selectAllPlaylistsMeta, playlists);
                store.refreshState();
                TestBed.inject(SourcesViewStateService).setType('m3u');
                fixture.detectChanges();
                await fixture.whenStable();

                const content = (
                    fixture.nativeElement as HTMLElement
                ).querySelector('.sources-content');
                expect(card()).not.toBeNull();
                // Below the list (and below the empty screen), the last block.
                expect(content?.lastElementChild).toBe(card());
                expect(card()?.querySelector('h2')?.textContent?.trim()).toBe(
                    'WORKSPACE.SOURCES.ADD_CARD_TITLE'
                );
                const buttons = card()?.querySelectorAll('button') ?? [];
                expect(buttons).toHaveLength(1);
                expect(buttons[0].textContent?.trim()).toBe(
                    'WORKSPACE.SOURCES.ADD_CARD_IMPORT'
                );

                buttons[0].click();
                const actions = TestBed.inject(WORKSPACE_SHELL_ACTIONS);
                expect(actions.openAddPlaylistDialog).toHaveBeenCalledTimes(1);
                expect(actions.openAddPlaylistDialog).toHaveBeenCalledWith(
                    'url'
                );
            }
        );

        it('is not on the account’s poster', async () => {
            fixture.detectChanges();
            await fixture.whenStable();

            expect(card()).toBeNull();
        });
    });

    it('counts sources that do not respond on Clean up', async () => {
        useM3uOnly();
        fixture.detectChanges();
        await fixture.whenStable();

        const pill = (fixture.nativeElement as HTMLElement).querySelector(
            '.cleanup-trigger .sources-action__count'
        );
        expect(pill?.textContent?.trim()).toBe('1');
    });

    it('offers the source sorts as radio rows with the active one checked', async () => {
        useM3uOnly();
        fixture.detectChanges();
        await fixture.whenStable();

        (
            fixture.nativeElement.querySelector(
                '.sort-trigger'
            ) as HTMLButtonElement
        ).click();
        fixture.detectChanges();

        const rows = Array.from(
            document.querySelectorAll<HTMLElement>(
                '.cdk-overlay-container [mat-menu-item]'
            )
        );
        expect(rows.map((row) => row.getAttribute('role'))).toEqual([
            ...Array(7).fill('menuitemradio'),
            'menuitemcheckbox',
        ]);
        // The radio group is named by its section, as every menu group is.
        expect(
            rows[0].closest('[role="group"]')?.getAttribute('aria-label')
        ).toBe('WORKSPACE.REFINE_SORT_SECTION');
        expect(rows.map((row) => row.getAttribute('aria-checked'))).toEqual([
            'true',
            ...Array(7).fill('false'),
        ]);
        for (const row of rows.slice(0, 7)) {
            expect(row.firstElementChild?.classList).toContain(
                'app-menu-item-radio-check'
            );
        }

        rows[7].click();
        expect(setSortOptions).toHaveBeenCalledWith({
            by: SortBy.DATE_ADDED,
            order: SortOrder.DESC,
            failingFirst: true,
        });
    });

    // T19 « Comptes » (maquette comptes.html, validated by Hugo on 17 Nov
    // 2026 at 13:22): the account's poster first, IPTVnator's list after.
    describe('the account poster (T19)', () => {
        const STALKER = {
            _id: 'stalker-1',
            title: 'Chalet',
            portalUrl: 'http://portal.example/c/',
            macAddress: '00:1A:79:00:00:01',
        } as PlaylistMeta;

        function setPlaylists(playlists: PlaylistMeta[]): void {
            const store = TestBed.inject(MockStore);
            store.overrideSelector(selectAllPlaylistsMeta, playlists);
            store.refreshState();
        }

        function poster(): MockAccountPosterComponent | undefined {
            return fixture.debugElement.query(
                By.directive(MockAccountPosterComponent)
            )?.componentInstance;
        }

        // S2-6 (C167 b, Hugo, 28 Nov 2026 at 21:26: « c'était iptvnator ça
        // je le veux pas, je veux vraiment comme la maquette »): the mock-up
        // has no « Sources » block, so nothing of IPTVnator's follows the
        // poster — its own cards open, prepare, edit and remove the accounts.
        it('opens « Comptes » on the account alone, without the header or the list', async () => {
            fixture.detectChanges();
            await fixture.whenStable();

            const element = fixture.nativeElement as HTMLElement;
            const page = element.querySelector('.sources-page');
            expect(page?.classList).toContain('sources-page--poster');
            expect(poster()?.account()?._id).toBe('playlist-2');
            expect(poster()?.others()).toEqual([]);
            expect(poster()?.canPrepare()).toBe(true);
            expect(poster()?.canTakeOver()).toBe(true);
            expect(poster()?.busy()).toBe(false);
            for (const selector of [
                '.sources-header',
                '.sort-trigger',
                '.cleanup-trigger',
                'app-recent-playlists',
            ]) {
                expect({
                    selector,
                    found: element.querySelector(selector) !== null,
                }).toEqual({ selector, found: false });
            }
            // Each account read once; the M3U playlist never.
            expect(factsRead).toHaveBeenCalledWith([PLAYLISTS[1]]);
        });

        it('leaves « Playlists M3U » and a library without accounts as they were', async () => {
            TestBed.inject(SourcesViewStateService).setType('m3u');
            fixture.detectChanges();
            await fixture.whenStable();
            const element = fixture.nativeElement as HTMLElement;
            expect(poster()).toBeUndefined();
            expect(
                element.querySelector('.sources-page')?.classList
            ).not.toContain('sources-page--poster');
            expect(element.querySelector('.sources-header')).not.toBeNull();
            expect(
                element.querySelector('app-recent-playlists')
            ).not.toBeNull();

            TestBed.inject(SourcesViewStateService).setType('all');
            setPlaylists([PLAYLISTS[0]]);
            fixture.detectChanges();
            await fixture.whenStable();
            expect(poster()).toBeUndefined();
            expect(element.querySelector('.sources-header')).not.toBeNull();
            expect(
                element.querySelector('app-recent-playlists')
            ).not.toBeNull();
            expect(factsRead).not.toHaveBeenCalled();
        });

        // The page stayed empty for the 4 s of « Annuler »: the poster's page,
        // with no account left to open.
        it('shows the rest at once when the only account is deleted, its poster on « Annuler »', async () => {
            fixture.detectChanges();
            await fixture.whenStable();
            const element = fixture.nativeElement as HTMLElement;
            expect(poster()?.account()?._id).toBe('playlist-2');

            pendingIds.set(new Set(['playlist-2']));
            fixture.detectChanges();
            expect(poster()).toBeUndefined();
            expect(
                element.querySelector('app-recent-playlists')
            ).not.toBeNull();

            pendingIds.set(new Set());
            fixture.detectChanges();
            expect(poster()?.account()?._id).toBe('playlist-2');
        });

        // 4-19: the open account and the others, never the M3U playlists.
        it('gives « Santé des serveurs » every account, and which one is open', async () => {
            setPlaylists([...PLAYLISTS, STALKER]);
            activePlaylistId.set('stalker-1');
            fixture.detectChanges();
            await fixture.whenStable();
            const health = fixture.debugElement.query(
                By.directive(MockServerHealthComponent)
            ).componentInstance as MockServerHealthComponent;

            expect(
                health
                    .accounts()
                    .map(({ _id }) => _id)
                    .sort()
            ).toEqual(['playlist-2', 'stalker-1']);
            expect(health.openId()).toBe('stalker-1');
        });

        it('opens the active account, then the card clicked', async () => {
            setPlaylists([...PLAYLISTS, STALKER]);
            activePlaylistId.set('stalker-1');
            fixture.detectChanges();
            await fixture.whenStable();
            expect(poster()?.account()?._id).toBe('stalker-1');
            expect(
                poster()
                    ?.others()
                    .map((p) => p._id)
            ).toEqual(['playlist-2']);
            // A Stalker account is not re-imported by IPTVnator.
            expect(poster()?.canPrepare()).toBe(false);
            expect(poster()?.canTakeOver()).toBe(false);

            poster()?.choose.emit(PLAYLISTS[1]);
            fixture.detectChanges();
            expect(poster()?.account()?._id).toBe('playlist-2');
            expect(poster()?.canPrepare()).toBe(true);
        });

        // C206 a (Hugo, 29 Nov 2026 at 20:15): the account switcher leaves
        // the « ⋯ »; a card here is how the account changes now.
        it('makes the card clicked the active account, unless something holds it', async () => {
            setPlaylists([...PLAYLISTS, STALKER]);
            activePlaylistId.set('stalker-1');
            fixture.detectChanges();
            await fixture.whenStable();
            const select = TestBed.inject(PlaylistContextFacade)
                .selectPlaylist as jest.Mock;

            poster()?.choose.emit(PLAYLISTS[1]);
            expect(select).toHaveBeenCalledTimes(1);
            expect(select).toHaveBeenCalledWith(PLAYLISTS[1]);

            // An import or a delete holds it: shown, never made active —
            // the switcher's rule, opening it would race the refresh.
            const release = TestBed.inject(SourceActivityService).begin([
                'stalker-1',
            ]);
            poster()?.choose.emit(STALKER);
            fixture.detectChanges();
            expect(poster()?.account()?._id).toBe('stalker-1');
            expect(select).toHaveBeenCalledTimes(1);
            release();

            // A refresh being prepared holds it too.
            poster()?.choose.emit({ ...PLAYLISTS[1], _id: 'busy' });
            expect(select).toHaveBeenCalledTimes(1);

            // Another account's refresh does not.
            poster()?.choose.emit(STALKER);
            expect(select).toHaveBeenCalledTimes(2);
            expect(select).toHaveBeenLastCalledWith(STALKER);
        });

        // R3-compte: with the switcher gone, a lone account had no way left
        // to become active again — after the active one was deleted (the
        // store clears it), or once an M3U playlist was opened. The poster's
        // account is then the bar's; an active account stays until a card
        // changes it.
        it("makes the poster's account active when no account is", async () => {
            const activate = TestBed.inject(PlaylistContextFacade)
                .activatePlaylist as jest.Mock;

            // An M3U playlist opened last.
            activePlaylistId.set('playlist-1');
            fixture.detectChanges();
            await fixture.whenStable();
            expect(poster()?.account()?._id).toBe('playlist-2');
            expect(activate).toHaveBeenCalledTimes(1);
            expect(activate).toHaveBeenCalledWith('playlist-2');

            // Another account active: it stays.
            activate.mockClear();
            setPlaylists([...PLAYLISTS, STALKER]);
            activePlaylistId.set('stalker-1');
            fixture.detectChanges();
            await fixture.whenStable();
            expect(poster()?.account()?._id).toBe('stalker-1');
            expect(activate).not.toHaveBeenCalled();

            // That one deleted: the store clears the active id.
            setPlaylists([...PLAYLISTS]);
            activePlaylistId.set(null);
            fixture.detectChanges();
            await fixture.whenStable();
            expect(activate).toHaveBeenCalledTimes(1);
            expect(activate).toHaveBeenLastCalledWith('playlist-2');

            // Held by an import or a delete: it waits, as a card does.
            activate.mockClear();
            const release = TestBed.inject(SourceActivityService).begin([
                'playlist-2',
            ]);
            activePlaylistId.set('playlist-1');
            fixture.detectChanges();
            await fixture.whenStable();
            expect(activate).not.toHaveBeenCalled();
            release();
            fixture.detectChanges();
            await fixture.whenStable();
            expect(activate).toHaveBeenCalledWith('playlist-2');

            // The library still loading: the facade brings the stored one
            // back first, and nothing here races it.
            activate.mockClear();
            allPlaylistsLoaded.set(false);
            activePlaylistId.set(null);
            fixture.detectChanges();
            await fixture.whenStable();
            expect(activate).not.toHaveBeenCalled();
            allPlaylistsLoaded.set(true);
            fixture.detectChanges();
            await fixture.whenStable();
            expect(activate).toHaveBeenCalledWith('playlist-2');
        });

        it("prepares, edits and deletes with IPTVnator's own actions", async () => {
            setPlaylists([...PLAYLISTS, STALKER]);
            fixture.detectChanges();
            await fixture.whenStable();
            const account = PLAYLISTS[1];

            poster()?.prepare.emit(account);
            expect(
                TestBed.inject(PlaylistRefreshActionService).refresh
            ).toHaveBeenCalledWith(account);

            poster()?.edit.emit(account);
            expect(TestBed.inject(MatDialog).open).toHaveBeenCalledWith(
                PlaylistInfoComponent,
                expect.objectContaining({ data: account })
            );

            poster()?.remove.emit(account);
            const remove = TestBed.inject(SourceRemovalService)
                .remove as jest.Mock;
            expect(remove).toHaveBeenCalledTimes(1);
            expect(remove.mock.calls[0][0]).toBe(account);
            // The other account takes over if the deleted one was active.
            expect(remove.mock.calls[0][1]?._id).toBe('stalker-1');

            // « Ajouter un compte » opens on the Xtream form (#29, 21 Nov
            // 2026), as the old app's Comptes did; M3U has its own card.
            poster()?.add.emit();
            expect(
                TestBed.inject(WORKSPACE_SHELL_ACTIONS).openAddPlaylistDialog
            ).toHaveBeenCalledWith('xtream');
        });

        // C184 a: what the list row showed of a long delete stays on the poster.
        it('hands the open account’s delete under way to the poster, and its Stop to IPTVnator', async () => {
            fixture.detectChanges();
            await fixture.whenStable();
            expect(poster()?.account()?._id).toBe('playlist-2');
            expect(poster()?.deleteStep()).toBe('');
            expect(poster()?.deleteProgress()).toBeNull();
            expect(poster()?.canStopDelete()).toBe(false);

            deleting.set(
                new Map([
                    [
                        'playlist-2',
                        {
                            step: 'Deleting content…',
                            share: 42,
                            stoppable: true,
                        },
                    ],
                ])
            );
            fixture.detectChanges();
            expect(poster()?.deleteStep()).toBe('Deleting content…');
            expect(poster()?.deleteProgress()).toBe(42);
            expect(poster()?.canStopDelete()).toBe(true);

            poster()?.stopDelete.emit(PLAYLISTS[1]);
            expect(
                TestBed.inject(SourceRemovalService).progress.cancel
            ).toHaveBeenCalledWith('playlist-2');
        });

        it('opens the box that takes over from another account, never while an import holds the open one (idea 159)', async () => {
            fixture.detectChanges();
            await fixture.whenStable();
            const page = fixture.componentInstance;
            const open = TestBed.inject(MatDialog).open as jest.Mock;
            const from = [PLAYLISTS[0]];

            await page.takeOver(from);
            expect(open).toHaveBeenCalledTimes(1);
            expect(open.mock.calls[0][1]).toMatchObject({
                id: 'account-takeover',
                data: { to: page.openAccount(), from },
            });
            expect(open.mock.calls[0][1].data.phone).toBeUndefined();

            jest.spyOn(page, 'openAccountBusy').mockReturnValue(true);
            await page.takeOver(from);
            expect(open).toHaveBeenCalledTimes(1);
        });

        // C188 b (Hugo, 29 Nov 2026 at 02:04): the poster takes the clean
        // up that the list's header held, and only when there is one to do.
        it('hands the poster the sources that do not respond, and its click opens IPTVnator’s cleanup', async () => {
            fixture.detectChanges();
            await fixture.whenStable();
            // playlist-2, the open account, does not respond.
            expect(poster()?.cleanCount()).toBe(1);

            poster()?.clean.emit();
            const open = TestBed.inject(MatDialog).open as jest.Mock;
            expect(open).toHaveBeenCalledTimes(1);
            expect(open.mock.calls[0][1].id).toBe('source-cleanup');
            expect(
                open.mock.calls[0][1].data.playlists.map(
                    (p: PlaylistMeta) => p._id
                )
            ).toEqual(PLAYLISTS.map((p) => p._id));

            // Every account answering: nothing to clean, no link.
            setPlaylists([STALKER]);
            fixture.detectChanges();
            await fixture.whenStable();
            expect(poster()?.account()?._id).toBe('stalker-1');
            expect(poster()?.cleanCount()).toBe(0);
        });

        // C188 b: that count is what the sources' checks found, and the
        // checks were started by IPTVnator's list (`keepSourcesChecked`),
        // which S2-6 took off the poster — so nothing checked them there.
        it('keeps every source checked on the poster, as the list did, and leaves it to the list elsewhere', async () => {
            fixture.detectChanges();
            await fixture.whenStable();
            expect(
                ensureChecked.mock.calls.map(([p]) => (p as PlaylistMeta)._id)
            ).toEqual(PLAYLISTS.map((p) => p._id));

            // « Playlists M3U » shows the list: it checks its own sources,
            // and the page stops its checks (the list's mock checks nothing).
            ensureChecked.mockClear();
            useM3uOnly();
            fixture.detectChanges();
            await fixture.whenStable();
            expect(poster()).toBeUndefined();
            expect(ensureChecked).not.toHaveBeenCalled();
        });

        it('holds Préparer and the bin while something holds the account', async () => {
            const refresh = TestBed.inject(PlaylistRefreshActionService);
            (refresh.canRefresh as jest.Mock).mockReturnValue(false);
            fixture.detectChanges();
            await fixture.whenStable();
            expect(poster()?.busy()).toBe(true);

            poster()?.remove.emit(PLAYLISTS[1]);
            expect(
                TestBed.inject(SourceRemovalService).remove
            ).not.toHaveBeenCalled();
        });

        // T19d: the « Catalogue » box, counted in the app's database.
        it('counts the open account’s catalogue, again once a Préparer lets it go, and shows the last count at once on the next visit', async () => {
            const activity = TestBed.inject(SourceActivityService);
            const release = activity.begin(['playlist-2']);
            fixture.detectChanges();
            await fixture.whenStable();
            // Held: no count yet, « … ».
            expect(countContent).not.toHaveBeenCalled();
            expect(poster()?.catalogue()).toBeNull();

            release();
            fixture.detectChanges();
            await fixture.whenStable();
            fixture.detectChanges();
            expect(countContent).toHaveBeenCalledTimes(1);
            expect(countContent).toHaveBeenCalledWith('playlist-2');
            expect(poster()?.catalogue()).toEqual({
                movies: 5,
                series: 2,
                live: 3,
            });

            // A refresh comes and goes: counted again, the new figures shown.
            countContent.mockResolvedValue({ live: 4, movie: 6, series: 2 });
            const again = activity.begin(['playlist-2']);
            fixture.detectChanges();
            again();
            fixture.detectChanges();
            await fixture.whenStable();
            fixture.detectChanges();
            expect(countContent).toHaveBeenCalledTimes(2);
            const last = { movies: 6, series: 2, live: 4 };
            expect(poster()?.catalogue()).toEqual(last);

            // Comptes opened again: no « … », it counts behind.
            let answer: (counts: unknown) => void = () => undefined;
            countContent.mockReturnValue(
                new Promise((resolve) => (answer = resolve))
            );
            fixture.destroy();
            fixture = TestBed.createComponent(WorkspaceSourcesComponent);
            fixture.detectChanges();
            await fixture.whenStable();
            expect(countContent).toHaveBeenCalledTimes(3);
            expect(poster()?.catalogue()).toEqual(last);
            answer({ live: 4, movie: 7, series: 2 });
            await fixture.whenStable();
            fixture.detectChanges();
            expect(poster()?.catalogue()).toEqual({ ...last, movies: 7 });
        });

        it('says « — » where nothing is stored to count, and drops an answer for an account left', async () => {
            const BUREAU = {
                _id: 'xtream-3',
                title: 'Bureau',
                serverUrl: 'http://y.example',
                username: 'u',
                password: 'p',
            } as PlaylistMeta;
            let answerFirst: (counts: unknown) => void = () => undefined;
            countContent.mockImplementation((id: string) =>
                id === 'playlist-2'
                    ? new Promise((resolve) => (answerFirst = resolve))
                    : Promise.resolve({ live: 0, movie: 0, series: 0 })
            );
            setPlaylists([...PLAYLISTS, BUREAU, STALKER]);
            activePlaylistId.set('playlist-2');
            fixture.detectChanges();
            await fixture.whenStable();
            expect(poster()?.catalogue()).toBeNull();

            // Bureau opened before playlist-2's answer comes back.
            poster()?.choose.emit(BUREAU);
            fixture.detectChanges();
            await fixture.whenStable();
            answerFirst({ live: 9, movie: 9, series: 9 });
            await fixture.whenStable();
            fixture.detectChanges();
            expect(poster()?.account()?._id).toBe('xtream-3');
            expect(poster()?.catalogue()).toEqual({
                movies: 0,
                series: 0,
                live: 0,
            });

            // A Stalker portal: IPTVnator reads it on demand, nothing to count.
            poster()?.choose.emit(STALKER);
            fixture.detectChanges();
            await fixture.whenStable();
            expect(poster()?.catalogue()).toBe('unknown');
            expect(countContent).not.toHaveBeenCalledWith('stalker-1');

            // The web has no database: « — » too.
            countContent.mockResolvedValue(null);
            for (const account of [BUREAU, PLAYLISTS[1]]) {
                poster()?.choose.emit(account);
                fixture.detectChanges();
                await fixture.whenStable();
                fixture.detectChanges();
                expect(poster()?.catalogue()).toBe('unknown');
            }
            // Not counted any more: Bureau's first figures are forgotten.
            countContent.mockReturnValue(new Promise(() => undefined));
            poster()?.choose.emit(BUREAU);
            fixture.detectChanges();
            expect(poster()?.catalogue()).toBeNull();
        });

        describe('on the phone served by the PC (T-TEL-COMPTES-CATALOGUE)', () => {
            const PC_API = 'http://pc.test:4334/api';
            const countsUrl = (id: string) =>
                `${PC_API}/v1/aurora/catalog/${encodeURIComponent(id)}`;
            const BUREAU = {
                _id: 'xtream-3',
                title: 'Bureau',
                serverUrl: 'http://y.example',
                username: 'u',
                password: 'p',
            } as PlaylistMeta;

            /** The request the page sends once its effect ran. */
            async function nextRequest(url: string): Promise<TestRequest> {
                const http = TestBed.inject(HttpTestingController);
                for (let turn = 0; turn < 20; turn++) {
                    const [found] = http.match(url);
                    if (found) return found;
                    fixture.detectChanges();
                    await new Promise((resolve) => setTimeout(resolve, 0));
                }
                return http.expectOne(url);
            }
            /** The answer's promise chain run to its end, then the view. */
            async function answered(): Promise<void> {
                await new Promise((resolve) => setTimeout(resolve, 0));
                await fixture.whenStable();
                fixture.detectChanges();
            }

            beforeEach(async () => {
                Object.assign(TestBed.inject(RuntimeCapabilitiesService), {
                    supportsXtreamSqliteDataSource: false,
                });
                localStorage.setItem(
                    CONNECTION_KEY,
                    JSON.stringify({
                        apiUrl: PC_API,
                        instanceId: 'synthetic-instance',
                    })
                );
                await prepareSourceConnection();
            });

            afterEach(async () => {
                TestBed.inject(HttpTestingController).verify();
                localStorage.removeItem(CONNECTION_KEY);
                await prepareSourceConnection();
            });

            it('shows the counts of the PC’s server, « — » when it fails, nothing asked for a Stalker portal', async () => {
                const page = fixture.componentInstance;
                setPlaylists([...PLAYLISTS, BUREAU, STALKER]);
                activePlaylistId.set('playlist-2');
                fixture.detectChanges();
                const first = await nextRequest(countsUrl('playlist-2'));
                // « … » while the PC answers.
                expect(page.openCatalogue()).toBeNull();
                first.flush({ live: 2, movie: 5, series: 1 });
                await answered();
                expect(page.openCatalogue()).toEqual({
                    movies: 5,
                    series: 1,
                    live: 2,
                });
                expect(poster()?.catalogue()).toEqual({
                    movies: 5,
                    series: 1,
                    live: 2,
                });

                // Another account: the PC does not answer it → « — ».
                poster()?.choose.emit(BUREAU);
                fixture.detectChanges();
                const failed = await nextRequest(countsUrl('xtream-3'));
                expect(page.openCatalogue()).toBeNull();
                failed.flush(
                    { code: 'no_catalog' },
                    { status: 404, statusText: 'Not Found' }
                );
                await answered();
                expect(page.openCatalogue()).toBe('unknown');

                // A Stalker portal: no catalog on the PC, nothing asked.
                poster()?.choose.emit(STALKER);
                fixture.detectChanges();
                await fixture.whenStable();
                expect(page.openCatalogue()).toBe('unknown');
                TestBed.inject(HttpTestingController).expectNone(() => true);
                // The phone has no database to count in.
                expect(countContent).not.toHaveBeenCalled();
            });

            it('an error of the PC’s server: « — », never « … » for good', async () => {
                const page = fixture.componentInstance;
                activePlaylistId.set('playlist-2');
                fixture.detectChanges();
                (await nextRequest(countsUrl('playlist-2'))).error(
                    new ProgressEvent('error')
                );
                await answered();
                expect(page.openCatalogue()).toBe('unknown');
            });

            it('in the phone app, without the PC: « … », then its own figures, never « — » (3.54)', async () => {
                localStorage.removeItem(CONNECTION_KEY);
                await prepareSourceConnection();
                const phone = globalThis as { AuroraPhone?: unknown };
                phone.AuroraPhone = { tell: jest.fn() };
                try {
                    activePlaylistId.set('playlist-2');
                    fixture.detectChanges();
                    expect(poster()?.catalogue()).toBeNull();
                    await answered();
                    expect(poster()?.catalogue()).toEqual({
                        movies: 7,
                        series: 2,
                        live: 3,
                    });
                } finally {
                    delete phone.AuroraPhone;
                }
            });

            describe('« Préparer » in the phone app (4.15)', () => {
                const phone = globalThis as { AuroraPhone?: unknown };
                const ACCOUNT = PLAYLISTS[1];
                let prepareKeptLists: jest.Mock;
                let snackBarOpen: jest.SpyInstance;
                let navigate: jest.SpyInstance;
                let view: Subject<void>;

                /** « Comptes » opened, with or without the PC's server. */
                async function openPage(withPc = false): Promise<void> {
                    if (!withPc) {
                        localStorage.removeItem(CONNECTION_KEY);
                        await prepareSourceConnection();
                    }
                    activePlaylistId.set(ACCOUNT._id);
                    fixture.detectChanges();
                    if (withPc)
                        (await nextRequest(countsUrl(ACCOUNT._id))).flush({
                            live: 2,
                            movie: 5,
                            series: 1,
                        });
                    await answered();
                }
                /** The last words of each message, without their keys' path. */
                const said = () =>
                    snackBarOpen.mock.calls.map(([text]) =>
                        String(text).split('.').pop()
                    );

                beforeEach(() => {
                    phone.AuroraPhone = { tell: jest.fn() };
                    prepareKeptLists = TestBed.inject(PwaXtreamDataSource)
                        .prepareKeptLists as unknown as jest.Mock;
                    view = new Subject<void>();
                    snackBarOpen = jest
                        .spyOn(TestBed.inject(MatSnackBar), 'open')
                        .mockReturnValue({ onAction: () => view } as never);
                    navigate = jest
                        .spyOn(TestBed.inject(Router), 'navigateByUrl')
                        .mockResolvedValue(true);
                });

                afterEach(() => {
                    delete phone.AuroraPhone;
                });

                it('asks the provider itself, the button held meanwhile; says what is new, « Voir » opens it; counts again', async () => {
                    await openPage();
                    expect(poster()?.canPrepare()).toBe(true);
                    // His things are on this phone: the box asks it (4.69).
                    expect(poster()?.canTakeOver()).toBe(true);
                    const open = TestBed.inject(MatDialog).open as jest.Mock;
                    await fixture.componentInstance.takeOver([PLAYLISTS[0]]);
                    expect(open.mock.calls[0][1].data.phone).toBe(
                        TestBed.inject(PwaXtreamDataSource)
                    );
                    expect(poster()?.busy()).toBe(false);

                    let came: (lists: unknown) => void = () => undefined;
                    const reset = TestBed.inject(DataService)
                        .sendIpcEvent as unknown as jest.Mock;
                    prepareKeptLists.mockImplementation(() => {
                        // The provider's guard is forgotten first, as on the PC.
                        expect(reset.mock.calls).toEqual([
                            [
                                CONNECTIVITY_GUARD_RESET,
                                { url: ACCOUNT.serverUrl },
                            ],
                        ]);
                        return new Promise((resolve) => (came = resolve));
                    });
                    const count = jest
                        .spyOn(
                            TestBed.inject(PwaXtreamDataSource),
                            'countKeptLists'
                        )
                        .mockResolvedValue({ live: 3, movie: 9, series: 2 });
                    poster()?.prepare.emit(ACCOUNT);
                    poster()?.prepare.emit(ACCOUNT);
                    await answered();
                    expect(poster()?.busy()).toBe(true);
                    expect(prepareKeptLists.mock.calls).toEqual([
                        [ACCOUNT._id, ['movie', 'live', 'series']],
                    ]);
                    expect(said()).toEqual(['UPDATING']);
                    expect(
                        TestBed.inject(PlaylistRefreshActionService).refresh
                    ).not.toHaveBeenCalled();

                    count.mockClear();
                    came({ whole: true, movies: 2, series: 1 });
                    await answered();
                    await answered();
                    expect(poster()?.busy()).toBe(false);
                    expect(count).toHaveBeenCalledTimes(1);
                    expect(poster()?.catalogue()).toEqual({
                        movies: 9,
                        series: 2,
                        live: 3,
                    });
                    expect(said()).toEqual(['UPDATING', 'UPDATED_NEW']);
                    expect(navigate).not.toHaveBeenCalled();
                    // Their own page, as on the PC (4.68).
                    view.next();
                    expect(navigate.mock.calls).toEqual([
                        ['/workspace/new-titles'],
                    ]);
                });

                it('says a list not read, nothing new, only series, nothing ticked', async () => {
                    await openPage();
                    const press = async (lists: unknown, account = ACCOUNT) => {
                        snackBarOpen.mockClear();
                        prepareKeptLists.mockResolvedValue(lists);
                        poster()?.prepare.emit(account);
                        await answered();
                        return said();
                    };
                    const lists = { whole: true, movies: 0, series: 0 };
                    expect(await press(lists)).toEqual(['UPDATING', 'UPDATED']);
                    // « Gardé tel quel » only when no list came (#3070).
                    const none = { ...lists, whole: false };
                    for (const [missing, words] of [
                        [
                            { ...none, partly: true, movies: 3 },
                            'NOT_READ_PARTLY',
                        ],
                        [none, 'NOT_READ'],
                        [null, 'NOT_READ'],
                    ] as const)
                        expect(await press(missing)).toEqual([
                            'UPDATING',
                            words,
                        ]);
                    // Much shorter than his: the words of the PC.
                    expect(
                        await press({ ...lists, whole: false, shorter: true })
                    ).toEqual(['UPDATING', 'SHRUNK']);
                    expect(await press({ ...lists, series: 1 })).toEqual([
                        'UPDATING',
                        'UPDATED_NEW',
                    ]);
                    prepareKeptLists.mockClear();
                    expect(
                        await press(lists, {
                            ...ACCOUNT,
                            xtreamContentTypes: [],
                        })
                    ).toEqual(['NOTHING_SELECTED']);
                    expect(prepareKeptLists).not.toHaveBeenCalled();
                });

                it('is not offered with the PC’s server, nor in a web page, nor for a Stalker portal', async () => {
                    await openPage(true);
                    expect(poster()?.canPrepare()).toBe(false);
                    expect(poster()?.canTakeOver()).toBe(false);

                    fixture.destroy();
                    fixture = TestBed.createComponent(
                        WorkspaceSourcesComponent
                    );
                    delete phone.AuroraPhone;
                    await openPage();
                    expect(poster()?.canPrepare()).toBe(false);

                    fixture.destroy();
                    fixture = TestBed.createComponent(
                        WorkspaceSourcesComponent
                    );
                    phone.AuroraPhone = { tell: jest.fn() };
                    setPlaylists([STALKER]);
                    await openPage();
                    expect(poster()?.canPrepare()).toBe(false);
                });
            });

            it('on the PC, counts in its base and never asks the route', async () => {
                Object.assign(TestBed.inject(RuntimeCapabilitiesService), {
                    supportsXtreamSqliteDataSource: true,
                });
                activePlaylistId.set('playlist-2');
                fixture.detectChanges();
                await fixture.whenStable();
                fixture.detectChanges();
                expect(countContent).toHaveBeenCalledWith('playlist-2');
                TestBed.inject(HttpTestingController).expectNone(() => true);
            });
        });
    });
});
