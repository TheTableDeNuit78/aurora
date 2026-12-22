import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, of } from 'rxjs';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { createPlaybackSessionKey } from '@iptvnator/playback/util';
import { LiveLayoutSidebarStateService } from '@iptvnator/portal/shared/util';
import {
    StalkerStore,
    type StalkerItvChannel,
} from '@iptvnator/portal/stalker/data-access';
import {
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { ElectronStreamHeadersService } from '@iptvnator/ui/playback';
import { StalkerLiveStreamLayoutComponent } from './stalker-live-stream-layout.component';

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, reject, resolve };
}

describe('StalkerLiveStreamLayoutComponent playback session ownership', () => {
    let fixture: ComponentFixture<StalkerLiveStreamLayoutComponent>;
    let component: StalkerLiveStreamLayoutComponent;
    const playlist = signal({ _id: 'playlist-one', title: 'Portal One' });
    const channels = [
        {
            id: 'channel-one',
            cmd: 'ffrt4://itv/channel-one',
            name: 'One',
            o_name: 'One',
            logo: 'one.png',
        },
        {
            id: 'channel-two',
            cmd: 'ffrt4://itv/channel-two',
            name: 'Two',
            o_name: 'Two',
            logo: 'two.png',
        },
    ];
    const itvChannels = signal(channels);
    const selectedItvId = signal<string | undefined>(channels[0].id);
    const selectedItem = signal<(typeof channels)[number] | null>(channels[0]);
    const selectedContentType = signal<'itv' | 'vod'>('itv');
    const resolveItvPlayback = jest.fn();
    const snackBar = { open: jest.fn() };
    const store = {
        getSelectedCategoryLabel: signal({ name: 'All', labelKey: null }),
        currentPlaylist: playlist,
        selectedContentType,
        selectedCategoryId: signal<string | null>('all'),
        selectedItvId,
        selectedItem,
        itvChannels,
        searchPhrase: signal(''),
        hasMoreChannels: signal(false),
        itvFullListActive: signal(false),
        itvSelectedCategoryFromCache: signal(false),
        itvFullListLoading: signal(false),
        itvFullListProgress: signal(null),
        itvFullChannelList: signal<StalkerItvChannel[]>([]),
        itvFullListUnsupported: signal(false),
        itvChannelsCategory: signal<string | null>(null),
        isPaginatedContentLoading: signal(false),
        selectedItvEpgPrograms: signal([]),
        bulkItvEpgByChannel: signal({}),
        isLoadingBulkItvEpg: signal(false),
        setItvChannels: jest.fn(),
        setPage: jest.fn(),
        setSearchPhrase: jest.fn(),
        setSelectedCategory: jest.fn(),
        preloadItvChannels: jest.fn(),
        applyMappedItvEpg: jest.fn(),
        clearBulkItvEpgCache: jest.fn(),
        ensureBulkItvEpg: jest.fn(),
        fetchChannelEpg: jest.fn(),
        resolveItvPlayback,
        addToFavorites: jest.fn(),
        removeFromFavorites: jest.fn(),
        setSelectedItem: jest.fn((item: (typeof channels)[number]) => {
            selectedItem.set(item);
            selectedItvId.set(String(item.id));
        }),
    };

    beforeEach(async () => {
        playlist.set({ _id: 'playlist-one', title: 'Portal One' });
        selectedContentType.set('itv');
        selectedItvId.set(channels[0].id);
        selectedItem.set(channels[0]);
        resolveItvPlayback.mockReset();
        snackBar.open.mockReset();
        store.setSelectedItem.mockClear();
        await TestBed.configureTestingModule({
            imports: [StalkerLiveStreamLayoutComponent],
            providers: [
                { provide: StalkerStore, useValue: store },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsProviderEpg: false,
                        isElectron: false,
                        supportsEpgMapping: false,
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: { getPortalFavorites: () => of([]) },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        resolvedEpgOffsetMinutes: signal(0),
                    },
                },
                {
                    provide: ElectronStreamHeadersService,
                    useValue: { apply: jest.fn(), clear: jest.fn() },
                },
                {
                    provide: LiveLayoutSidebarStateService,
                    useValue: {
                        isCollapsedFor: () => signal(false),
                        areCategoriesHiddenFor: () => signal(false),
                        channelsShowAloneFor: () => signal(false),
                        stateOf: () => signal('expanded'),
                        toggle: jest.fn(),
                        expand: jest.fn(),
                    },
                },
                { provide: EpgRuntimeBridgeService, useValue: {} },
                { provide: MatDialog, useValue: { open: jest.fn() } },
                { provide: MatSnackBar, useValue: snackBar },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        onLangChange: EMPTY,
                        onDefaultLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                    },
                },
            ],
        })
            .overrideComponent(StalkerLiveStreamLayoutComponent, {
                set: { template: '' },
            })
            .compileComponents();
        fixture = TestBed.createComponent(StalkerLiveStreamLayoutComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    afterEach(() => fixture.destroy());

    it('changes identity only when the current embedded playback commits', async () => {
        const firstPlayback = { streamUrl: 'https://one.example/live.m3u8' };
        resolveItvPlayback.mockResolvedValueOnce(firstPlayback);
        await component.playChannel(channels[0]);
        const firstKey = component.playbackSessionKey();
        const session = () => [
            component.activePlayback(),
            component.playbackSessionKey(),
        ];
        expect(session()).toEqual([firstPlayback, firstKey]);

        const failed = deferred<ResolvedPortalPlayback>();
        resolveItvPlayback.mockReturnValueOnce(failed.promise);
        const failedSelection = component.playChannel(channels[1]);
        expect(selectedItem()).toBe(channels[0]);
        expect(component.isSelectedChannel(channels[0])).toBe(true);
        failed.reject(new Error('resolution failed'));
        await failedSelection;
        expect(session()).toEqual([firstPlayback, firstKey]);
        expect(selectedItem()).toBe(channels[0]);
        expect(component.isSelectedChannel(channels[0])).toBe(true);

        const stale = deferred<ResolvedPortalPlayback>();
        const current = deferred<ResolvedPortalPlayback>();
        resolveItvPlayback
            .mockReturnValueOnce(stale.promise)
            .mockReturnValueOnce(current.promise);
        const staleSelection = component.playChannel(channels[0]);
        const currentSelection = component.playChannel(channels[1]);
        expect(selectedItem()).toBe(channels[0]);
        const currentPlayback = {
            streamUrl: 'https://two.example/live.m3u8',
            title: 'Channel two',
        };
        current.resolve(currentPlayback);
        stale.resolve({
            streamUrl: 'https://stale.example/live.m3u8',
            title: 'Channel one',
        });
        await Promise.all([staleSelection, currentSelection]);
        expect(selectedItem()).toBe(channels[1]);
        expect(component.isSelectedChannel(channels[1])).toBe(true);
        expect(session()).toEqual([
            currentPlayback,
            createPlaybackSessionKey({
                kind: 'live',
                sourceId: 'playlist-one',
                contentId: 'channel-two',
            }),
        ]);
    });

    it('does not dedupe the same channel id across playlist owners', async () => {
        const sourceA = deferred<ResolvedPortalPlayback>();
        const sourceB = deferred<ResolvedPortalPlayback>();
        resolveItvPlayback
            .mockReturnValueOnce(sourceA.promise)
            .mockReturnValueOnce(sourceB.promise);
        const shared = { ...channels[0], id: 'shared-channel' };
        playlist.set({ _id: 'playlist-a', title: 'Portal A' });
        const requestA = component.playChannel(shared);
        playlist.set({ _id: 'playlist-b', title: 'Portal B' });
        const requestB = component.playChannel(shared);
        const playbackB = {
            streamUrl: 'https://b.example/shared.m3u8',
            title: 'Shared channel (Portal B)',
        };

        sourceB.resolve(playbackB);
        sourceA.resolve({
            streamUrl: 'https://a.example/shared.m3u8',
            title: 'Shared channel (Portal A)',
        });
        await Promise.all([requestA, requestB]);

        expect(resolveItvPlayback).toHaveBeenCalledTimes(2);
        expect(component.activePlayback()).toBe(playbackB);
        expect(component.playbackSessionKey()).toBe(
            createPlaybackSessionKey({
                kind: 'live',
                sourceId: 'playlist-b',
                contentId: 'shared-channel',
            })
        );
    });

    it('preserves the committed pair when source or channel identity is absent', async () => {
        const valid = { streamUrl: 'https://valid.example/live.m3u8' };
        resolveItvPlayback.mockResolvedValueOnce(valid);
        await component.playChannel(channels[0]);
        const key = component.playbackSessionKey();

        playlist.set({ _id: '', title: 'Missing source' });
        resolveItvPlayback.mockResolvedValueOnce({
            streamUrl: 'https://invalid.example/source.m3u8',
        });
        await component.playChannel(channels[1]);
        expect([
            component.activePlayback(),
            component.playbackSessionKey(),
        ]).toEqual([valid, key]);

        playlist.set({ _id: 'playlist-one', title: 'Portal One' });
        resolveItvPlayback.mockResolvedValueOnce({
            streamUrl: 'https://invalid.example/channel.m3u8',
        });
        await component.playChannel({ ...channels[1], id: '' });
        expect([
            component.activePlayback(),
            component.playbackSessionKey(),
        ]).toEqual([valid, key]);
    });

    it('does not commit a pending ITV request after the mode changes to VOD with the same channel id', async () => {
        const pending = deferred<ResolvedPortalPlayback>();
        resolveItvPlayback.mockReturnValue(pending.promise);
        const request = component.playChannel(channels[0]);

        selectedContentType.set('vod');
        pending.resolve({
            streamUrl: 'https://stale.example/itv.m3u8',
            title: 'Channel one',
        });
        await request;

        expect(component.activePlayback()).toBeNull();
        expect(component.playbackSessionKey()).toBe('');
    });

    it('suppresses a stale rejection after playlist, mode, and channel ownership change', async () => {
        const pending = deferred<ResolvedPortalPlayback>();
        resolveItvPlayback.mockReturnValue(pending.promise);
        const request = component.playChannel(channels[0]);

        playlist.set({ _id: 'playlist-two', title: 'Portal Two' });
        selectedContentType.set('vod');
        selectedItvId.set(channels[1].id);
        pending.reject(new Error('stale owner failure'));
        await request;

        expect(snackBar.open).not.toHaveBeenCalled();
    });

    it('still reports an error for the current full owner', async () => {
        resolveItvPlayback.mockRejectedValueOnce(new Error('current failure'));

        await component.playChannel(channels[0]);

        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.PLAYBACK_ERROR',
            undefined,
            { duration: 3000 }
        );
    });

    it('does not overwrite a selection changed outside the pending playback request', async () => {
        const pending = deferred<ResolvedPortalPlayback>();
        resolveItvPlayback.mockReturnValueOnce(pending.promise);
        const request = component.playChannel(channels[0]);
        store.setSelectedItem(channels[1]);
        pending.resolve({
            streamUrl: 'https://stale.example/live.m3u8',
            title: 'Channel one',
        });
        await request;
        expect(selectedItem()).toBe(channels[1]);
        expect(component.activePlayback()).toBeNull();
    });

    // Nothing reads the layout's auto-open: creating it IS the feature. Dropped
    // as an unused member, no other spec fails and a card opens a silent page.
    it('plays the channel a card handed over on arrival', async () => {
        const playback = { streamUrl: 'https://two.example/live.m3u8' };
        resolveItvPlayback.mockResolvedValueOnce(playback);
        store.itvFullChannelList.set([{ ...channels[1], tv_genre_id: '7' }]);
        store.itvFullListActive.set(true);
        store.itvChannelsCategory.set('7');
        window.history.replaceState(
            {
                openStalkerLiveItemId: 'channel-two',
                openStalkerLivePlaylistId: 'playlist-one',
            },
            ''
        );

        const arrival = TestBed.createComponent(
            StalkerLiveStreamLayoutComponent
        );
        try {
            arrival.detectChanges();
            await arrival.whenStable();

            expect(store.setSelectedCategory).toHaveBeenCalledWith('7');
            expect(selectedItem()?.id).toBe('channel-two');
            expect(arrival.componentInstance.activePlayback()).toBe(playback);
            expect(window.history.state).toEqual({});
        } finally {
            arrival.destroy();
            store.itvFullChannelList.set([]);
            store.itvFullListActive.set(false);
            store.itvChannelsCategory.set(null);
            window.history.replaceState({}, '');
        }
    });
});
