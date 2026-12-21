import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter, Router } from '@angular/router';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { TranslateModule } from '@ngx-translate/core';
import { BehaviorSubject } from 'rxjs';
import {
    PlaylistActions,
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { SourceStatusService } from '@iptvnator/portal/shared/data-access';
import {
    PlaylistContextFacade,
    SourcesViewStateService,
} from '@iptvnator/playlist/shared/util';
import {
    DataService,
    RuntimeCapabilitiesService,
    SettingsStore,
    SortBy,
    SortOptions,
    SortOrder,
    SortService,
    SourceActivityService,
} from '@iptvnator/services';
import { PlaylistMeta, SourceStatus } from '@iptvnator/shared/interfaces';
import { PlaylistRefreshActionService } from '../playlist-refresh-action.service';
import { SourceRemovalService } from '../source-removal/source-removal.service';
import { SourceRowComponent } from '../source-row/source-row.component';
import { RecentPlaylistsComponent } from './recent-playlists.component';
import { SourceListRefreshService } from './source-list-refresh.service';

const source = (
    id: string,
    fields: Partial<PlaylistMeta> = {}
): PlaylistMeta => ({
    _id: id,
    title: id,
    count: 0,
    importDate: '2026-01-01T00:00:00.000Z',
    autoRefresh: false,
    ...fields,
});

const M3U = source('m3u', { url: 'https://cdn.example/list.m3u', position: 0 });
const XTREAM = source('xtream', {
    serverUrl: 'http://x.example',
    username: 'u',
    password: 'p',
    position: 1,
});
const FILE = source('file', { position: 2 });

describe('RecentPlaylistsComponent', () => {
    let fixture: ComponentFixture<RecentPlaylistsComponent>;
    let component: RecentPlaylistsComponent;
    let store: MockStore;
    let sort: BehaviorSubject<SortOptions>;
    let statuses: Map<string, SourceStatus>;
    let pending: ReturnType<typeof signal<ReadonlySet<string>>>;
    let removal: {
        pendingIds: typeof pending;
        remove: jest.Mock;
        isPending: jest.Mock;
        canTakeOver: jest.Mock;
        progress: object;
    };
    let viewState: SourcesViewStateService;
    let elsewhereRefreshing: ReturnType<typeof signal<string | null>>;

    beforeEach(() => {
        localStorage.clear();
        sort = new BehaviorSubject<SortOptions>({
            by: SortBy.CUSTOM,
            order: SortOrder.ASC,
        });
        statuses = new Map([
            ['m3u', { reachability: 'ok' }],
            ['xtream', { reachability: 'bad' }],
        ]);
        pending = signal<ReadonlySet<string>>(new Set());
        elsewhereRefreshing = signal<string | null>(null);
        removal = {
            pendingIds: pending,
            remove: jest.fn(),
            isPending: jest.fn((id: string) => pending().has(id)),
            canTakeOver: jest.fn(
                (id: string) =>
                    !(
                        removal.progress as {
                            isDeleting: (id: string) => boolean;
                        }
                    ).isDeleting(id) &&
                    !TestBed.inject(SourceActivityService).isBusy(id)
            ),
            progress: {
                isDeleting: () => false,
                message: () => '',
                progress: () => null,
                canCancel: () => false,
            },
        };
        TestBed.configureTestingModule({
            imports: [RecentPlaylistsComponent, TranslateModule.forRoot()],
            providers: [
                provideMockStore({
                    selectors: [
                        { selector: selectPlaylistsLoadingFlag, value: true },
                        {
                            selector: selectAllPlaylistsMeta,
                            value: [M3U, XTREAM, FILE],
                        },
                    ],
                }),
                {
                    provide: SortService,
                    useValue: {
                        getSortOptions: () => sort.asObservable(),
                        sortPlaylists: new SortService().sortPlaylists,
                    },
                },
                {
                    provide: SourceStatusService,
                    useValue: {
                        supportsStatusFilter: true,
                        statusOf: (p: PlaylistMeta) =>
                            statuses.get(p._id) ?? null,
                        tracks: (p: PlaylistMeta) => statuses.has(p._id),
                        ensureChecked: jest.fn(),
                        recheck: jest.fn(),
                    },
                },
                { provide: SourceRemovalService, useValue: removal },
                {
                    provide: PlaylistContextFacade,
                    useValue: { resolvedPlaylistId: signal('xtream') },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        isElectron: true,
                        supportsPlaylistRefresh: true,
                        supportsXtreamSqliteDataSource: true,
                    },
                },
                {
                    provide: PlaylistRefreshActionService,
                    useValue: {
                        isSourceBusy: (id: string) =>
                            elsewhereRefreshing() === id,
                    },
                },
                { provide: MatDialog, useValue: { open: jest.fn() } },
                // The first screen's welcome (3B-BIENVENUE-MAQUETTE).
                {
                    provide: DataService,
                    useValue: {
                        sendIpcEvent: jest.fn(),
                        probePlaylistUrl: jest.fn(),
                        fetchPlaylistDefinition: jest.fn(),
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        showFrenchContentOnly: signal(true),
                        updateSettings: jest.fn(),
                        getSettings: () => ({}),
                    },
                },
                // A real router: the first screen's backup link is a
                // RouterLink, which needs one (ActivatedRoute, url tree).
                provideRouter([]),
            ],
        });
        TestBed.overrideComponent(RecentPlaylistsComponent, {
            set: {
                providers: [
                    {
                        provide: SourceListRefreshService,
                        useValue: {
                            isRefreshing: () => false,
                            canRefresh: () => true,
                            message: () => '',
                            progress: () => null,
                            canCancel: () => false,
                        },
                    },
                ],
            },
        });
        jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
        fixture = TestBed.createComponent(RecentPlaylistsComponent);
        component = fixture.componentInstance;
        store = TestBed.inject(MockStore);
        viewState = TestBed.inject(SourcesViewStateService);
        jest.spyOn(store, 'dispatch');
        fixture.detectChanges();
    });

    const ids = () => component.visiblePlaylists().map((p) => p._id);

    it.each<{
        types: PlaylistMeta['xtreamContentTypes'];
        section: string | null;
    }>([
        { types: ['movie'], section: 'vod' },
        { types: ['live'], section: 'live' },
        { types: ['series'], section: 'series' },
        { types: ['live', 'movie'], section: 'vod' },
        { types: ['series', 'movie'], section: 'vod' },
        { types: ['series', 'live'], section: 'live' },
        { types: ['series', 'live', 'movie'], section: 'vod' },
        { types: [], section: null },
        { types: undefined, section: 'vod' },
    ])(
        'opens an enabled section when reopening $types',
        ({ types, section }) => {
            component.open({ ...XTREAM, xtreamContentTypes: types });
            expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith([
                '/workspace',
                'xtreams',
                XTREAM._id,
                ...(section ? [section] : []),
            ]);
        }
    );

    it('preserves browser navigation without applying desktop catalog selections', () => {
        Object.assign(TestBed.inject(RuntimeCapabilitiesService), {
            supportsXtreamSqliteDataSource: false,
        });
        component.open({ ...XTREAM, xtreamContentTypes: ['live'] });
        expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            XTREAM._id,
        ]);
    });

    it('lists every source in the chosen order', () => {
        expect(ids()).toEqual(['m3u', 'xtream', 'file']);
        expect(
            (fixture.nativeElement as HTMLElement).querySelectorAll(
                'app-source-row'
            ).length
        ).toBe(3);
    });

    // « Clean up » counts the accounts that do not respond from here too.
    it('checks the accounts « Playlists M3U » leaves out', () => {
        fixture.destroy();
        viewState.setType('m3u');
        statuses.set('xtream', { reachability: 'unknown' });
        const ensureChecked = TestBed.inject(SourceStatusService)
            .ensureChecked as jest.Mock;
        ensureChecked.mockClear();

        const restarted = TestBed.createComponent(RecentPlaylistsComponent);
        restarted.detectChanges();
        TestBed.tick();

        expect(
            restarted.componentInstance.visiblePlaylists().map((p) => p._id)
        ).toEqual(['m3u', 'file']);
        expect(ensureChecked.mock.calls.map(([p]) => p._id)).toContain(
            'xtream'
        );
        restarted.destroy();
    });

    it('sorts by the name it shows: the host for a URL-named source', () => {
        store.overrideSelector(selectAllPlaylistsMeta, [
            M3U,
            XTREAM,
            FILE,
            source('url', {
                title: 'get.php?username=a&password=b',
                url: 'http://zzz.example/get.php?username=a&password=b',
            }),
        ]);
        store.refreshState();
        sort.next({ by: SortBy.NAME, order: SortOrder.ASC });
        fixture.detectChanges();
        expect(ids()).toEqual(['file', 'm3u', 'xtream', 'url']);
    });

    it('hands over past a source whose delete is still running', () => {
        (
            removal.progress as { isDeleting: (id: string) => boolean }
        ).isDeleting = (id) => id === 'xtream';
        component.remove(M3U);
        expect(removal.remove).toHaveBeenCalledWith(M3U, FILE);
    });

    it('hands over past a source a refresh holds', () => {
        const release = TestBed.inject(SourceActivityService).begin(['xtream']);
        component.remove(M3U);
        expect(removal.remove).toHaveBeenCalledWith(M3U, FILE);
        release();
    });

    it('keeps a running delete on screen whatever the filters', () => {
        (
            removal.progress as { isDeleting: (id: string) => boolean }
        ).isDeleting = (id) => id === 'xtream';
        viewState.setType('m3u');
        fixture.detectChanges();
        expect(ids()).toEqual(['m3u', 'xtream', 'file']);
    });

    it('puts failing sources first on request', () => {
        sort.next({
            by: SortBy.NAME,
            order: SortOrder.ASC,
            failingFirst: true,
        });
        expect(ids()).toEqual(['xtream', 'file', 'm3u']);
    });

    it('keeps a source busy while a refresh from elsewhere holds it', () => {
        elsewhereRefreshing.set('xtream');
        fixture.detectChanges();
        const rows = Array.from(
            (fixture.nativeElement as HTMLElement).querySelectorAll(
                'app-source-row'
            )
        );
        expect(
            rows.map((row) =>
                row
                    .querySelector('.source-row')
                    ?.classList.contains('source-row--busy')
            )
        ).toEqual([false, true, false]);
        // Its menu, and Remove with it, waits for the refresh to settle.
        expect(
            rows[1].querySelector<HTMLButtonElement>('.source-row__more')
                ?.disabled
        ).toBe(true);
    });

    it('offers no Refresh while something else holds a source', () => {
        const canRefresh = () =>
            fixture.debugElement
                .queryAll(By.directive(SourceRowComponent))
                .map((row) =>
                    (row.componentInstance as SourceRowComponent).canRefresh()
                );
        expect(canRefresh()).toEqual([true, true, true]);
        // The startup auto-refresh or an import: refresh() would refuse.
        const release = TestBed.inject(SourceActivityService).begin(['m3u']);
        fixture.detectChanges();
        expect(canRefresh()).toEqual([false, true, true]);
        release();
        fixture.detectChanges();
        expect(canRefresh()).toEqual([true, true, true]);
    });

    it('offers no Remove while something else holds a source', () => {
        const removable = () =>
            fixture.debugElement
                .queryAll(By.directive(SourceRowComponent))
                .map((row) =>
                    (row.componentInstance as SourceRowComponent).removable()
                );
        expect(removable()).toEqual([true, true, true]);
        // The startup auto-refresh, or a refresh from another page.
        const release = TestBed.inject(SourceActivityService).begin(['m3u']);
        fixture.detectChanges();
        expect(removable()).toEqual([false, true, true]);
        release();
    });

    it('hides sources whose delete is pending', () => {
        pending.set(new Set(['m3u']));
        expect(ids()).toEqual(['xtream', 'file']);
    });

    it('hands the active source over to the next row on delete', () => {
        component.remove(XTREAM);
        expect(removal.remove).toHaveBeenCalledWith(XTREAM, FILE);
        component.remove(FILE);
        expect(removal.remove).toHaveBeenLastCalledWith(FILE, XTREAM);
    });

    it('reorders the shown rows without moving the hidden ones', () => {
        viewState.setType('m3u');
        component.drop({ previousIndex: 1, currentIndex: 0 } as never);
        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.updatePlaylistPositions({
                positionUpdates: [
                    { id: 'file', changes: { position: 0 } },
                    { id: 'xtream', changes: { position: 1 } },
                    { id: 'm3u', changes: { position: 2 } },
                ],
            })
        );
    });

    describe('« Playlists M3U » as the old Aurora drew it (T18)', () => {
        const element = () => fixture.nativeElement as HTMLElement;
        const cards = () =>
            element().querySelectorAll('.sources-list .source-row').length;

        it('lays the playlists out as cards, whatever the tab', () => {
            expect(cards()).toBe(3);

            viewState.setType('m3u');
            fixture.detectChanges();
            expect(ids()).toEqual(['m3u', 'file']);
            expect(cards()).toBe(2);
            expect(element().querySelector('app-m3u-empty')).toBeNull();
        });

        it('says « Aucune playlist M3U » with no M3U, and its gestures add one', () => {
            store.overrideSelector(selectAllPlaylistsMeta, [XTREAM]);
            store.refreshState();
            viewState.setType('m3u');
            fixture.detectChanges();
            expect(element().querySelector('app-m3u-empty')).not.toBeNull();
            expect(element().querySelector('.no-results-state')).toBeNull();

            const added: unknown[] = [];
            component.addPlaylistClicked.subscribe((type) => added.push(type));
            element()
                .querySelector<HTMLButtonElement>(
                    '[data-test-id="m3u-empty-paste"]'
                )
                ?.click();
            element()
                .querySelector<HTMLButtonElement>(
                    '[data-test-id="m3u-empty-file"]'
                )
                ?.click();
            expect(added).toEqual(['url', 'file']);
        });

        it('keeps the welcome with nothing at all, and says when a search finds nothing', () => {
            store.overrideSelector(selectAllPlaylistsMeta, []);
            store.refreshState();
            fixture.detectChanges();
            expect(element().querySelector('app-empty-state')).not.toBeNull();
            expect(element().querySelector('app-m3u-empty')).toBeNull();

            store.overrideSelector(selectAllPlaylistsMeta, [M3U, XTREAM]);
            store.refreshState();
            viewState.setType('m3u');
            fixture.componentRef.setInput(
                'searchQueryInput',
                'nothing-like-it'
            );
            fixture.detectChanges();
            expect(
                element()
                    .querySelector('.no-results-state')
                    ?.textContent?.trim()
            ).toBe('WORKSPACE.SOURCES.NO_MATCHES');
            // The search is undone in its own field: « Réinitialiser les
            // filtres » here led to « Comptes », away from the playlists.
            expect(
                element().querySelector('.no-results-state button')
            ).toBeNull();
            expect(element().querySelector('app-m3u-empty')).toBeNull();
        });
    });
});
