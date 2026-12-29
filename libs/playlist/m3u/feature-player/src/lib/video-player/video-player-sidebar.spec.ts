import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AsyncPipe } from '@angular/common';
import { Component, NO_ERRORS_SCHEMA, output, signal } from '@angular/core';
import {
    ComponentFixture,
    DeferBlockState,
    TestBed,
} from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { Overlay } from '@angular/cdk/overlay';
import { Store } from '@ngrx/store';
import { StorageMap } from '@ngx-pwa/local-storage';
import { TranslatePipe } from '@ngx-translate/core';
import { OnTouchPipe } from '@iptvnator/pipes';
import { MockPipe } from 'ng-mocks';
import { BehaviorSubject, of } from 'rxjs';
import {
    ChannelActions,
    selectActive,
    selectActiveEpgProgram,
    selectActivePlaybackUrl,
    selectChannels,
    selectChannelsLoading,
    selectCurrentEpgProgram,
} from '@iptvnator/m3u-state';
import { EpgService } from '@iptvnator/epg/data-access';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    CATALOG_LIST_SEARCH,
    LiveLayoutSidebarStateService,
    liveSidebarStateStorageKey,
} from '@iptvnator/portal/shared/util';
import {
    DataService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
    TmdbEnrichmentService,
} from '@iptvnator/services';
import {
    Channel,
    EpgProgram,
    Settings,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import type { VideoPlayerComponent as VideoPlayerComponentInstance } from './video-player.component';
import { translateServiceProvider } from './video-player.spec-harness';
import {
    StubM3uLiveTilesComponent,
    StubSidebarComponent,
} from './video-player.spec-stubs';

@Component({
    selector: 'app-channel-list-hidden-state',
    standalone: true,
    template: '',
})
class StubChannelListHiddenStateComponent {
    readonly restore = output<void>();
}

/**
 * The collapsible channels rail of the M3U player. Separate from
 * `video-player.component.spec.ts` only because that file sits at the
 * max-lines test budget; the harness here is the minimal subset needed to
 * render the rail and the content-area empty states, plus the outputs the
 * rail forwards to the host.
 */
describe('VideoPlayerComponent — collapsible channels rail', () => {
    let VideoPlayerComponent: typeof import('./video-player.component').VideoPlayerComponent;
    let M3uEpgGuideSourceService: typeof import('../epg-guide/m3u-epg-guide-source.service').M3uEpgGuideSourceService;
    let fixture: ComponentFixture<VideoPlayerComponentInstance>;
    let component: VideoPlayerComponentInstance;
    let sidebarState: LiveLayoutSidebarStateService;

    const playlistId = signal('playlist-1');
    const activeChannel = signal<Channel | null>(null);
    const activePlaybackUrl = signal<string | null>(null);
    const channels = signal<Channel[]>([]);
    const channelsLoading = signal(false);
    const currentEpgProgram = signal<EpgProgram | null>(null);
    const activeEpgProgram = signal<EpgProgram | null>(null);
    const routeParams$ = new BehaviorSubject<Record<string, string>>({
        id: 'playlist-1',
        view: 'all',
    });
    /** What is typed in the bar, the address not written yet. */
    const typed = signal('');
    const channels$ = new BehaviorSubject<Channel[]>([]);
    const activeChannel$ = new BehaviorSubject<Channel | null>(null);
    const currentEpgProgram$ = new BehaviorSubject<EpgProgram | null>(null);
    const epgPrograms$ = new BehaviorSubject<EpgProgram[]>([]);

    const player = signal<VideoPlayer>(VideoPlayer.Html5Player);
    const showCaptions = signal(false);
    const stripCountryPrefix = signal(false);

    const storeMock = {
        dispatch: jest.fn(),
        selectSignal: jest.fn((selector: unknown) => {
            switch (selector) {
                case selectActive:
                    return activeChannel;
                case selectActivePlaybackUrl:
                    return activePlaybackUrl;
                case selectChannels:
                    return channels;
                case selectChannelsLoading:
                    return channelsLoading;
                case selectCurrentEpgProgram:
                    return currentEpgProgram;
                case selectActiveEpgProgram:
                    return activeEpgProgram;
                default:
                    return signal(null);
            }
        }),
        select: jest.fn((selector: unknown) => {
            switch (selector) {
                case selectChannels:
                    return channels$.asObservable();
                case selectActive:
                    return activeChannel$.asObservable();
                case selectCurrentEpgProgram:
                    return currentEpgProgram$.asObservable();
                default:
                    return of(null);
            }
        }),
    };

    function clearSidebarStorage(): void {
        localStorage.removeItem(liveSidebarStateStorageKey('m3u'));
        localStorage.removeItem(liveSidebarStateStorageKey('portal'));
        localStorage.removeItem(liveSidebarStateStorageKey('collection'));
    }

    function query(selector: string): Element | null {
        return fixture.nativeElement.querySelector(selector);
    }

    function hiddenState() {
        return fixture.debugElement.query(
            By.directive(StubChannelListHiddenStateComponent)
        );
    }

    beforeAll(async () => {
        ({ VideoPlayerComponent } = await import('./video-player.component'));
        ({ M3uEpgGuideSourceService } =
            await import('../epg-guide/m3u-epg-guide-source.service'));
    });

    beforeEach(async () => {
        clearSidebarStorage();
        activeChannel.set(null);
        activeChannel$.next(null);
        channels.set([]);
        channels$.next([]);
        channelsLoading.set(false);
        typed.set('');
        routeParams$.next({ id: playlistId(), view: 'all' });

        await TestBed.configureTestingModule({
            imports: [VideoPlayerComponent],
            providers: [
                {
                    provide: ActivatedRoute,
                    useValue: {
                        params: routeParams$.asObservable(),
                        queryParams: of({}),
                        snapshot: {
                            queryParams: {},
                        },
                    },
                },
                {
                    provide: Router,
                    useValue: {
                        url: '/workspace/playlists/playlist-1/all',
                        navigate: jest.fn(),
                        currentNavigation: jest.fn().mockReturnValue(null),
                    },
                },
                { provide: Store, useValue: storeMock },
                {
                    provide: CATALOG_LIST_SEARCH,
                    useValue: { query: typed, input: jest.fn() },
                },
                translateServiceProvider,
                {
                    provide: Overlay,
                    useValue: { position: jest.fn(), create: jest.fn() },
                },
                { provide: DataService, useValue: { sendIpcEvent: jest.fn() } },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsEpg: true,
                        isElectron: false,
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPlaylist: jest.fn(() =>
                            of({ playlist: { items: [] }, favorites: [] })
                        ),
                        getPlaylistWithGlobalFavorites: jest.fn(() =>
                            of({ playlist: { items: [] }, favorites: [] })
                        ),
                        addM3uRecentlyViewed: jest.fn(() =>
                            of({ recentlyViewed: [] })
                        ),
                    },
                },
                {
                    provide: EpgService,
                    useValue: {
                        currentEpgPrograms$: epgPrograms$.asObservable(),
                        currentEpgProgramsAwaited$: of(false),
                        getChannelMetadataForChannels: () => of(new Map()),
                        lastChannelLogos: () => new Map(),
                    },
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: { resolvedPlaylistId: playlistId },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        player,
                        showCaptions,
                        stripCountryPrefix,
                        m3uVodDetails: signal(true),
                        resolvedEpgViewMode: signal('timeline'),
                        resolvedEpgOffsetMinutes: signal(0),
                        epgUrl: signal<string[]>([]),
                    },
                },
                {
                    provide: StorageMap,
                    useValue: {
                        get: jest.fn(() =>
                            of({
                                player: player(),
                                showCaptions: showCaptions(),
                            } as Partial<Settings>)
                        ),
                    },
                },
                {
                    provide: TmdbEnrichmentService,
                    useValue: { isEnabled: () => true },
                },
            ],
        })
            // The rail and the content-area empty states are the subject;
            // everything else renders as inert unknown elements.
            .overrideComponent(VideoPlayerComponent, {
                set: {
                    imports: [
                        AsyncPipe,
                        StubChannelListHiddenStateComponent,
                        StubM3uLiveTilesComponent,
                        StubSidebarComponent,
                        OnTouchPipe,
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                    schemas: [NO_ERRORS_SCHEMA],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(VideoPlayerComponent);
        component = fixture.componentInstance;
        sidebarState = TestBed.inject(LiveLayoutSidebarStateService);
    });

    afterEach(() => {
        fixture?.destroy();
        clearSidebarStorage();
    });

    it('starts with the rail visible and the "select a channel" empty state', () => {
        fixture.detectChanges();

        expect(component.isSidebarCollapsed()).toBe(false);
        expect(query('.sidebar')?.classList.contains('sidebar-collapsed')).toBe(
            false
        );
        expect(query('.sidebar-restore')).toBeNull();
        expect(query('app-portal-empty-state')).not.toBeNull();
        expect(hiddenState()).toBeNull();
    });

    // Material's icon button has no padding here: its 24px icon would sit on
    // the text line, 3px too high in its 32px button.
    it('keeps the chevron in the middle of its button', () => {
        const rule = readFileSync(
            resolve(
                process.cwd(),
                'libs/playlist/m3u/feature-player/src/lib/video-player/video-player.component.scss'
            ),
            'utf8'
        ).match(/\.sidebar-collapse-toggle \{([^{}]*)/)?.[1];
        expect(rule).toContain('display: inline-flex;');
        expect(rule).toContain('align-items: center;');
    });

    it('hides the rail through the shared per-surface state and swaps the empty state for a full-size way back', () => {
        fixture.detectChanges();

        component.toggleSidebar();
        fixture.detectChanges();

        expect(component.isSidebarCollapsed()).toBe(true);
        expect(query('.sidebar')?.classList.contains('sidebar-collapsed')).toBe(
            true
        );
        expect(query('.sidebar-restore')).not.toBeNull();
        expect(query('app-portal-empty-state')).toBeNull();
        expect(hiddenState()).not.toBeNull();
        expect(localStorage.getItem(liveSidebarStateStorageKey('m3u'))).toBe(
            'collapsed'
        );

        hiddenState().componentInstance.restore.emit();
        fixture.detectChanges();

        expect(component.isSidebarCollapsed()).toBe(false);
        expect(query('.sidebar-restore')).toBeNull();
        expect(hiddenState()).toBeNull();
        expect(query('app-portal-empty-state')).not.toBeNull();
        expect(localStorage.getItem(liveSidebarStateStorageKey('m3u'))).toBe(
            'expanded'
        );
    });

    it('reflects a toggle made elsewhere for the M3U surface (the header) and ignores other surfaces', () => {
        fixture.detectChanges();

        sidebarState.setState('portal', 'collapsed');
        sidebarState.setState('collection', 'collapsed');
        fixture.detectChanges();

        expect(component.isSidebarCollapsed()).toBe(false);
        expect(query('.sidebar-restore')).toBeNull();

        sidebarState.toggle('m3u');
        fixture.detectChanges();

        expect(component.isSidebarCollapsed()).toBe(true);
        expect(query('.sidebar-restore')).not.toBeNull();
    });

    it('does not show the hidden-list state while a channel is playing', () => {
        const liveChannel = {
            id: 'channel-1',
            url: 'http://localhost/live.m3u8',
            name: 'Sample TV',
            epgParams: '',
            radio: 'false',
            tvg: { id: '', logo: '', name: 'Sample TV' },
        } as Channel;
        activeChannel.set(liveChannel);
        activeChannel$.next(liveChannel);
        channels.set([liveChannel]);
        channels$.next([liveChannel]);
        fixture.detectChanges();

        component.toggleSidebar();
        fixture.detectChanges();

        expect(component.isSidebarCollapsed()).toBe(true);
        expect(query('.sidebar-restore')).not.toBeNull();
        expect(hiddenState()).toBeNull();
        expect(query('.video-player')).not.toBeNull();
    });

    it('opens the guide on the group the sidebar rail is showing', async () => {
        // The user can browse to another group before pressing the guide
        // shortcut; the playing channel's group is only the fallback.
        const makeChannel = (id: string, group: string) =>
            ({
                id,
                url: `http://localhost/${id}.m3u8`,
                name: id,
                epgParams: '',
                radio: 'false',
                group: { title: group },
                tvg: { id: '', logo: '', name: id },
            }) as Channel;
        const newsChannel = makeChannel('news-1', 'News');
        const sportsChannel = makeChannel('sports-1', 'Sports');
        activeChannel.set(newsChannel);
        activeChannel$.next(newsChannel);
        channels.set([newsChannel, sportsChannel]);
        channels$.next([newsChannel, sportsChannel]);
        routeParams$.next({ id: playlistId(), view: 'groups' });
        fixture.detectChanges();
        // The rail sits behind an `@defer`; TestBed leaves such a block on its
        // placeholder until the test renders it.
        const [railBlock] = await fixture.getDeferBlocks();
        await railBlock.render(DeferBlockState.Complete);

        fixture.debugElement
            .query(By.directive(StubSidebarComponent))
            .componentInstance.selectedGroupChange.emit('Sports');
        fixture.detectChanges();
        component.openGuide();

        const guideSource = fixture.debugElement.injector.get(
            M3uEpgGuideSourceService
        );
        expect(component.guideOpen()).toBe(true);
        expect(guideSource.scopeId()).toBe('group:Sports');
    });

    // Hugo, 19 Dec 2026 at 01:12: « Poir tout les écrans que IPTVnator a soit
    // fait les supprimer, ou e les refaire ect ».
    describe('« Toutes les chaînes » while nothing plays', () => {
        const [first, second] = ['one', 'two'].map(
            (id) =>
                ({
                    id,
                    url: `http://localhost/${id}.m3u8`,
                    name: id,
                    epgParams: '',
                    radio: 'false',
                    tvg: { id: '', logo: '', name: id },
                }) as Channel
        );
        const tiles = (): StubM3uLiveTilesComponent | undefined =>
            fixture.debugElement.query(By.directive(StubM3uLiveTilesComponent))
                ?.componentInstance;
        const show = (playing: Channel | null): void => {
            activeChannel.set(playing);
            activeChannel$.next(playing);
            fixture.detectChanges();
        };

        beforeEach(() => {
            channels.set([first, second]);
            channels$.next([first, second]);
            storeMock.dispatch.mockClear();
        });

        it('shows the tiles on the whole page, no list and no way back to one', () => {
            sidebarState.setState('m3u', 'collapsed');
            fixture.detectChanges();

            expect(tiles()?.channels()).toEqual([first, second]);
            expect(query('.content-container')?.classList).toContain(
                'content-container--tiles'
            );
            expect(query('.sidebar')).toBeNull();
            expect(query('.sidebar-restore')).toBeNull();
            expect(query('app-portal-empty-state')).toBeNull();
            expect(hiddenState()).toBeNull();
        });

        it('plays the chosen tile beside the list, and shows the tiles again once it leaves', () => {
            fixture.detectChanges();
            tiles()?.channelActivated.emit(second);
            expect(storeMock.dispatch).toHaveBeenCalledWith(
                ChannelActions.setActiveChannel({
                    channel: second,
                    startPlayback: true,
                })
            );

            show(second);
            expect(tiles()).toBeUndefined();
            expect(query('.sidebar')).not.toBeNull();
            expect(query('.content-container')?.classList).not.toContain(
                'content-container--tiles'
            );

            show(null);
            expect(tiles()).toBeDefined();
            expect(query('.sidebar')).toBeNull();
        });

        it('takes « hide the list » and its shortcut away with the list', () => {
            const press = (repeat = false) =>
                document.dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key: 'b',
                        ctrlKey: true,
                        bubbles: true,
                        repeat,
                    })
                );
            const collapsed = sidebarState.isCollapsedFor('m3u');
            fixture.detectChanges();
            expect(sidebarState.withoutList()).toBe('m3u');
            press();
            expect(collapsed()).toBe(false);

            show(second);
            expect(sidebarState.withoutList()).toBeNull();
            press();
            expect(collapsed()).toBe(true);
            // Kept down, the keys toggle once (3R-TOUCHE-TENUE-DIRECT-F7).
            press(true);
            expect(collapsed()).toBe(true);

            show(null);
            expect(sidebarState.withoutList()).toBe('m3u');
            fixture.destroy();
            expect(sidebarState.withoutList()).toBeNull();
        });

        // The cause held here (5-M3U-CHAQUE-LETTRE-F8): the tiles read `q`,
        // which the shell writes 0.3 s after the last letter.
        it('hands the tiles the bar’s search, each letter as it is typed', () => {
            fixture.detectChanges();
            expect(tiles()?.searchTerm()).toBe('');

            typed.set('n');
            fixture.detectChanges();
            expect(tiles()?.searchTerm()).toBe('n');
            typed.set('news ');
            fixture.detectChanges();
            expect(tiles()?.searchTerm()).toBe('news');
        });

        it('waits with the tiles while the playlist is read', () => {
            channels.set([]);
            channelsLoading.set(true);
            fixture.detectChanges();
            expect(tiles()?.loading()).toBe(true);
            expect(query('.sidebar')).toBeNull();
        });

        describe('of « Groupes »', () => {
            const rail = (): StubSidebarComponent =>
                fixture.debugElement.query(By.directive(StubSidebarComponent))
                    .componentInstance;
            const open = async (): Promise<void> => {
                fixture.detectChanges();
                const [list] = await fixture.getDeferBlocks();
                await list.render(DeferBlockState.Complete);
                fixture.detectChanges();
            };

            beforeEach(() =>
                routeParams$.next({ id: playlistId(), view: 'groups' })
            );

            it('shows the selected group’s beside the groups alone', async () => {
                await open();
                expect(query('.sidebar')?.classList).toContain('sidebar--rail');
                expect(query('.content-container')?.classList).not.toContain(
                    'content-container--tiles'
                );
                expect(query('app-portal-empty-state')).toBeNull();
                expect(rail().railOnly()).toBe(true);
                // No group told yet: on their way, never « none ».
                expect(tiles()?.group()).toBeNull();
                expect(tiles()?.loading()).toBe(true);

                rail().selectedGroupChange.emit('Sports');
                fixture.detectChanges();
                expect(tiles()?.group()).toBe('Sports');
                expect(tiles()?.loading()).toBe(false);
            });

            it('brings the group’s list back beside the one that plays', async () => {
                await open();
                show(second);
                expect(tiles()).toBeUndefined();
                expect(rail().railOnly()).toBe(false);
                expect(query('.sidebar')?.classList).not.toContain(
                    'sidebar--rail'
                );

                // The width the column ends at, which its list takes at once
                // while the column slides (m3u-group-header.e2e.ts).
                rail().sidebarWidthRequested.emit(520);
                fixture.detectChanges();
                const { style } = query('.sidebar') as HTMLElement;
                expect(style.width).toBe('520px');
                expect(style.getPropertyValue('--resizable-width')).toBe(
                    '520px'
                );
            });

            it('can still hide the groups, with a way back over the tiles', () => {
                fixture.detectChanges();
                expect(sidebarState.withoutList()).toBeNull();
                component.toggleSidebar();
                fixture.detectChanges();
                expect(query('.sidebar-restore')).not.toBeNull();
                expect(hiddenState()).toBeNull();
                expect(tiles()?.besideRestore()).toBe(true);
            });
        });

        it('shows every channel outside « Groupes »', () => {
            fixture.detectChanges();
            expect(tiles()?.group()).toBeUndefined();
            expect(tiles()?.loading()).toBe(false);
        });

        it('keeps the list for a playlist without channels', () => {
            channels.set([]);
            fixture.detectChanges();
            expect(tiles()).toBeUndefined();
            expect(query('.sidebar')).not.toBeNull();
            expect(query('app-portal-empty-state')).not.toBeNull();
        });
    });
});
