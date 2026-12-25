import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    convertToParamMap,
    ActivatedRoute,
    NavigationEnd,
    Router,
} from '@angular/router';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { Store } from '@ngrx/store';
import { BehaviorSubject, firstValueFrom, of, Subject } from 'rxjs';
import { EpgService } from '@iptvnator/epg/data-access';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { ChannelActions, PlaylistActions } from '@iptvnator/m3u-state';
import { CATALOG_LIST_SEARCH } from '@iptvnator/portal/shared/util';
import {
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    Channel,
    EpgProgram,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { ChannelListContainerComponent } from './channel-list-container.component';

function createChannel(id: string, url: string): Channel {
    return {
        id,
        url,
        name: id,
        group: { title: 'Group' },
        tvg: {
            id,
            name: id,
            url: '',
            logo: '',
            rec: '',
        },
        http: {
            referrer: '',
            'user-agent': '',
            origin: '',
        },
        radio: 'false',
    };
}

function createTrackedUrlChannel(
    id: string,
    url: string,
    onUrlRead: () => void
): Channel {
    const channel = createChannel(id, url);

    Object.defineProperty(channel, 'url', {
        configurable: true,
        enumerable: true,
        get: () => {
            onUrlRead();
            return url;
        },
    });

    return channel;
}

describe('ChannelListContainerComponent', () => {
    let fixture: ComponentFixture<ChannelListContainerComponent>;
    let dispatch: jest.Mock;
    let activePlaylistSignal: ReturnType<typeof signal<PlaylistMeta | null>>;
    let epgService: {
        epgAvailable$: BehaviorSubject<boolean>;
        getChannelMetadataForChannels: jest.Mock;
        getCurrentProgramsForChannels: jest.Mock;
    };
    let favoriteChannelIds$: BehaviorSubject<string[]>;
    let runtimeCapabilities: { supportsEpg: boolean };
    let globalEpgUrls: WritableSignal<string[]>;
    let frenchContentOnly: WritableSignal<boolean>;
    /** What is typed in the bar, the address not written yet. */
    let typed: WritableSignal<string>;

    beforeEach(async () => {
        const routerEvents$ = new Subject<NavigationEnd>();
        dispatch = jest.fn();
        favoriteChannelIds$ = new BehaviorSubject<string[]>([]);
        runtimeCapabilities = { supportsEpg: true };
        globalEpgUrls = signal([]);
        frenchContentOnly = signal(true);
        typed = signal('');
        epgService = {
            epgAvailable$: new BehaviorSubject<boolean>(false),
            getChannelMetadataForChannels: jest
                .fn()
                .mockReturnValue(of(new Map())),
            getCurrentProgramsForChannels: jest
                .fn()
                .mockReturnValue(of(new Map())),
        };
        activePlaylistSignal = signal<PlaylistMeta | null>({
            _id: 'playlist-1',
            title: 'Playlist One',
            count: 0,
            importDate: '2026-04-11T00:00:00.000Z',
            hiddenGroupTitles: ['News'],
        } as PlaylistMeta);

        const route = {
            snapshot: {
                paramMap: convertToParamMap({}),
                queryParamMap: convertToParamMap({}),
                params: {},
                queryParams: {},
            },
            pathFromRoot: [
                {
                    snapshot: {
                        paramMap: convertToParamMap({}),
                        params: {},
                    },
                    paramMap: of(convertToParamMap({})),
                },
            ],
            paramMap: of(convertToParamMap({})),
            queryParamMap: of(convertToParamMap({})),
        } as unknown as ActivatedRoute;

        await TestBed.configureTestingModule({
            imports: [ChannelListContainerComponent],
            providers: [
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                {
                    provide: CATALOG_LIST_SEARCH,
                    useValue: { query: typed, input: jest.fn() },
                },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
                {
                    provide: EpgService,
                    useValue: epgService,
                },
                {
                    provide: PlaylistsService,
                    useValue: {},
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        epgUrl: globalEpgUrls,
                        resolvedEpgOffsetMinutes: signal(0),
                        showFrenchContentOnly: frenchContentOnly,
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: runtimeCapabilities,
                },
                {
                    provide: Store,
                    useValue: {
                        dispatch,
                        select: jest
                            .fn()
                            .mockReturnValue(
                                favoriteChannelIds$.asObservable()
                            ),
                        selectSignal: jest.fn(() => signal(undefined)),
                    },
                },
                {
                    provide: Router,
                    useValue: {
                        url: '/workspace/playlists/demo/all',
                        events: routerEvents$.asObservable(),
                    },
                },
                {
                    provide: ActivatedRoute,
                    useValue: route,
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        activePlaylist: activePlaylistSignal,
                        resolvedPlaylistId: signal(null),
                    },
                },
            ],
        })
            .overrideComponent(ChannelListContainerComponent, {
                set: {
                    template: '',
                    imports: [],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(ChannelListContainerComponent);
    });

    // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): no group is
    // withheld, so an empty groups view shows the generic empty state, and no
    // group lock toggle is handled any more.
    it('shows the generic empty state in the groups view without channels', () => {
        fixture.componentRef.setInput('activeView', 'groups');
        fixture.detectChanges();
        const component = fixture.componentInstance;

        expect(component.showChannelViews()).toBe(false);
        expect('withheldGroupCount' in component).toBe(false);
        expect('onGroupLockToggled' in component).toBe(false);
    });

    // Hugo, 17 Nov 2026 at 03:51: « Français seul, coché d'office ».
    it('shows only the channels of French or unknown language while French-only content is on', () => {
        const channel = (name: string, group: string) => ({
            ...createChannel(name, `http://synthetic.invalid/${name}`),
            group: { title: group },
        });
        fixture.componentInstance.channelList = [
            channel('Synthetic One', 'FR | Info'),
            channel('Synthetic Two', 'DE | Sport'),
            channel('IT - Synthetic Three', 'Info'),
            channel('Synthetic Four', 'Météo'),
        ];
        fixture.detectChanges();
        const component = fixture.componentInstance;
        const names = () =>
            component.displayedChannels().map((item) => item.name);

        expect(names()).toEqual(['Synthetic One', 'Synthetic Four']);
        // The group management dialog still lists every group.
        expect(
            component
                .managementGroups()
                .map((group) => group.key)
                .sort()
        ).toEqual(['DE | Sport', 'FR | Info', 'Info', 'Météo']);

        frenchContentOnly.set(false);
        expect(names()).toEqual([
            'Synthetic One',
            'Synthetic Two',
            'IT - Synthetic Three',
            'Synthetic Four',
        ]);
    });

    it('does not clear the shared channel list on destroy', () => {
        fixture.detectChanges();

        fixture.destroy();

        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(dispatch).toHaveBeenCalledWith(
            ChannelActions.resetActiveChannel()
        );
    });

    it('leaves the channel that plays for the tiles', () => {
        fixture.detectChanges();
        expect(dispatch).not.toHaveBeenCalledWith(
            ChannelActions.resetActiveChannel()
        );

        fixture.componentInstance.leaveChannel();

        expect(dispatch).toHaveBeenCalledWith(
            ChannelActions.resetActiveChannel()
        );
    });

    it('keeps the active channel on destroy when the host opts out (fullscreen panel copy)', () => {
        fixture.componentRef.setInput('resetActiveChannelOnDestroy', false);
        fixture.detectChanges();

        fixture.destroy();

        expect(dispatch).not.toHaveBeenCalledWith(
            ChannelActions.resetActiveChannel()
        );
    });

    // The cause held here (5-M3U-CHAQUE-LETTRE-F8): the list read `q`, which
    // the shell writes 0.3 s after the last letter.
    it('follows the bar at each letter, a host-supplied search term first', () => {
        const term = () => fixture.componentInstance.workspaceSearchTerm();
        typed.set('S');
        fixture.componentRef.setInput('searchTerm', '  News ');
        fixture.detectChanges();
        expect(term()).toBe('news');

        fixture.componentRef.setInput('searchTerm', null);
        fixture.detectChanges();
        expect(term()).toBe('s');
        typed.set('Sport ');
        expect(term()).toBe('sport');
        typed.set('');
        expect(term()).toBe('');
    });

    it('does not enable EPG rows when runtime EPG support is unavailable', () => {
        runtimeCapabilities.supportsEpg = false;
        globalEpgUrls.set(['https://example.test/epg.xml']);

        fixture.detectChanges();

        expect(fixture.componentInstance.shouldShowEpg()).toBe(false);
        expect(fixture.componentInstance.itemSize()).toBe(52);
    });

    it('enables EPG rows when a global guide becomes available in settings', () => {
        fixture.detectChanges();
        expect(fixture.componentInstance.shouldShowEpg()).toBe(false);

        globalEpgUrls.set(['https://example.test/epg.xml']);
        expect(fixture.componentInstance.shouldShowEpg()).toBe(true);
        expect(fixture.componentInstance.itemSize()).toBe(68);
    });

    it('enables EPG rows and scopes lookups when the active M3U playlist has detected EPG URLs', () => {
        runtimeCapabilities.supportsEpg = true;
        activePlaylistSignal.set({
            _id: 'playlist-1',
            title: 'Playlist One',
            count: 1,
            importDate: '2026-04-11T00:00:00.000Z',
            epgUrls: ['https://playlist.example.com/guide.xml'],
        } as PlaylistMeta);

        fixture.detectChanges();
        fixture.componentInstance.channelList = [
            createChannel('guide-news', 'https://example.com/news.m3u8'),
        ];

        expect(fixture.componentInstance.shouldShowEpg()).toBe(true);
        expect(epgService.getCurrentProgramsForChannels).toHaveBeenCalledWith(
            ['guide-news'],
            { sourceUrls: ['https://playlist.example.com/guide.xml'] }
        );
        expect(epgService.getChannelMetadataForChannels).toHaveBeenCalledWith(
            ['guide-news'],
            { sourceUrls: ['https://playlist.example.com/guide.xml'] }
        );
    });

    it('drops a superseded EPG refresh that completes after the newer one', () => {
        runtimeCapabilities.supportsEpg = true;
        globalEpgUrls.set(['https://example.test/epg.xml']);
        const first = new Subject<Map<string, EpgProgram | null>>();
        const program = (title: string): EpgProgram => ({
            start: '2026-04-11T10:00:00.000Z',
            stop: '2026-04-11T11:00:00.000Z',
            channel: 'guide-news',
            title,
            desc: null,
            category: null,
        });
        epgService.getCurrentProgramsForChannels
            .mockReturnValueOnce(first.asObservable())
            .mockReturnValueOnce(
                of(new Map([['guide-news', program('Fresh')]]))
            );

        fixture.detectChanges();
        const channels = [
            createChannel('guide-news', 'https://example.com/news.m3u8'),
        ];
        fixture.componentInstance.channelList = channels;
        // A second fetch (e.g. the display offset changed) supersedes the first.
        fixture.componentInstance.channelList = channels;
        expect(
            fixture.componentInstance.channelEpgMap().get('guide-news')?.title
        ).toBe('Fresh');

        // The stale first fetch lands last and must not overwrite the map.
        first.next(new Map([['guide-news', program('Stale')]]));
        first.complete();

        expect(
            fixture.componentInstance.channelEpgMap().get('guide-news')?.title
        ).toBe('Fresh');
    });

    it('refreshes visible channel EPG when playlist EPG URLs arrive after channels', () => {
        runtimeCapabilities.supportsEpg = true;

        fixture.detectChanges();
        fixture.componentInstance.channelList = [
            createChannel('guide-news', 'https://example.com/news.m3u8'),
        ];
        expect(epgService.getCurrentProgramsForChannels).toHaveBeenCalledWith(
            ['guide-news'],
            undefined
        );
        epgService.getCurrentProgramsForChannels.mockClear();
        epgService.getChannelMetadataForChannels.mockClear();

        activePlaylistSignal.set({
            _id: 'playlist-1',
            title: 'Playlist One',
            count: 1,
            importDate: '2026-04-11T00:00:00.000Z',
            epgUrls: ['https://playlist.example.com/guide.xml'],
        } as PlaylistMeta);
        fixture.detectChanges();

        expect(epgService.getCurrentProgramsForChannels).toHaveBeenCalledWith(
            ['guide-news'],
            { sourceUrls: ['https://playlist.example.com/guide.xml'] }
        );
        expect(epgService.getChannelMetadataForChannels).toHaveBeenCalledWith(
            ['guide-news'],
            { sourceUrls: ['https://playlist.example.com/guide.xml'] }
        );
    });

    it('debounces visible channel EPG row refreshes after EPG imports complete', () => {
        jest.useFakeTimers();
        try {
            runtimeCapabilities.supportsEpg = true;
            activePlaylistSignal.set({
                _id: 'playlist-1',
                title: 'Playlist One',
                count: 1,
                importDate: '2026-04-11T00:00:00.000Z',
                epgUrls: ['https://playlist.example.com/guide.xml'],
            } as PlaylistMeta);

            fixture.detectChanges();
            fixture.componentInstance.channelList = [
                createChannel('guide-news', 'https://example.com/news.m3u8'),
            ];
            epgService.getCurrentProgramsForChannels.mockClear();

            epgService.epgAvailable$.next(true);
            epgService.epgAvailable$.next(true);
            jest.advanceTimersByTime(1999);

            expect(
                epgService.getCurrentProgramsForChannels
            ).not.toHaveBeenCalled();

            jest.advanceTimersByTime(1);

            expect(
                epgService.getCurrentProgramsForChannels
            ).toHaveBeenCalledTimes(1);
            expect(
                epgService.getCurrentProgramsForChannels
            ).toHaveBeenCalledWith(['guide-news'], {
                sourceUrls: ['https://playlist.example.com/guide.xml'],
            });
        } finally {
            fixture.destroy();
            jest.useRealTimers();
        }
    });

    it('dispatches playlist meta updates when hidden group titles change', () => {
        fixture.componentInstance.onHiddenGroupTitlesChanged([
            'Movies',
            'Sports',
        ]);

        expect(dispatch).toHaveBeenCalledWith(
            PlaylistActions.updatePlaylistMeta({
                playlist: {
                    _id: 'playlist-1',
                    hiddenGroupTitles: ['Movies', 'Sports'],
                } as PlaylistMeta,
            })
        );
    });

    it('maps favorite URLs with one channel lookup pass while preserving order and first duplicate match', async () => {
        let urlReadCount = 0;
        const firstDuplicate = createTrackedUrlChannel(
            'first-duplicate',
            'duplicate-url',
            () => {
                urlReadCount += 1;
            }
        );
        const sports = createTrackedUrlChannel('sports', 'sports-url', () => {
            urlReadCount += 1;
        });
        const secondDuplicate = createTrackedUrlChannel(
            'second-duplicate',
            'duplicate-url',
            () => {
                urlReadCount += 1;
            }
        );

        fixture.componentInstance.channelList = [
            firstDuplicate,
            sports,
            secondDuplicate,
        ];
        favoriteChannelIds$.next([
            'sports-url',
            'missing-url',
            'duplicate-url',
        ]);
        urlReadCount = 0;

        const favorites = await firstValueFrom(
            fixture.componentInstance.favorites$
        );

        expect(favorites).toHaveLength(2);
        expect(favorites[0]).toBe(sports);
        expect(favorites[1]).toBe(firstDuplicate);
        expect(urlReadCount).toBe(3);
    });
});
