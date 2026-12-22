import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    VideoPlayer,
    type PlaybackPositionData,
    type XtreamVodDetails,
} from '@iptvnator/shared/interfaces';
import {
    VOD_DISK_ACTION,
    VodDiskActionsService,
    type VodMoreMenuSection,
} from '@iptvnator/ui/components';
import {
    VOD_MENU_ACTION,
    VodDetailsMenuService,
} from './vod-details-menu.service';
import { VodDetailsMultiSourceUiService } from './vod-details-multi-source-ui.service';
import { VodDetailsPlaybackService } from './vod-details-playback.service';
import { VodMultiSourceHostService } from './vod-multi-source-host.service';

describe('VodDetailsMenuService', () => {
    const playbackStartPending = signal(false);
    const isExternalLaunchPending = signal(false);
    const hasPlaybackPosition = signal(true);
    const primaryPosition = signal<PlaybackPositionData | null>(null);
    const primaryTarget = signal<{
        playlistId: string;
        contentId: number;
    } | null>({ playlistId: 'playlist-1', contentId: 7 });
    const primaryIsPinnedCopy = signal(false);
    const forgetPinnedPosition = jest.fn();
    const clearPlaybackPositionOrThrow = jest.fn().mockResolvedValue(undefined);
    const discardPendingPositionLoads = jest.fn();
    const loadAllPositions = jest.fn().mockResolvedValue(undefined);
    const routePlaybackPosition = signal<PlaybackPositionData | null>(null);
    const vodPlaybackPosition = signal<PlaybackPositionData | null>(null);
    const pendingResets = signal<
        readonly { playlistId: string; contentId: number }[]
    >([]);
    const resetPending = computed(() => pendingResets().length > 0);
    const openExternal = jest.fn().mockResolvedValue(undefined);
    const categorySignal = signal<Record<string, unknown> | null>(null);
    const diskBind = jest.fn();
    const diskSection = signal<VodMoreMenuSection>({ items: [] });
    const diskRun = jest.fn(async (id: string) => id.startsWith('disk-'));
    let service: VodDetailsMenuService;

    beforeEach(() => {
        categorySignal.set(null);
        diskSection.set({ items: [] });
        playbackStartPending.set(false);
        isExternalLaunchPending.set(false);
        primaryPosition.set(null);
        primaryTarget.set({ playlistId: 'playlist-1', contentId: 7 });
        primaryIsPinnedCopy.set(false);
        routePlaybackPosition.set(null);
        vodPlaybackPosition.set(null);
        pendingResets.set([]);
        jest.clearAllMocks();
        TestBed.configureTestingModule({
            providers: [
                VodDetailsMenuService,
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ id: 'playlist-1' }),
                        loadAllPositions,
                    },
                },
                {
                    provide: VodDetailsPlaybackService,
                    useValue: {
                        routePlaybackPosition,
                        vodPlaybackPosition,
                        playbackStartPending,
                        isExternalLaunchPending,
                        pendingResets,
                        resetPending,
                        startBlocked: computed(
                            () => isExternalLaunchPending() || resetPending()
                        ),
                        isExternalStopAction: signal(false),
                        inlinePlayback: signal(null),
                        discardPendingPositionLoads,
                    },
                },
                {
                    provide: VodDetailsMultiSourceUiService,
                    useValue: {
                        hasPlaybackPosition,
                        primaryPosition,
                        primaryTarget,
                        primaryIsPinnedCopy,
                        forgetPinnedPosition,
                    },
                },
                {
                    provide: VodMultiSourceHostService,
                    useValue: {
                        hasAlternatives: signal(false),
                        alternativeCount: signal(0),
                    },
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: { clearPlaybackPositionOrThrow },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsManagedExternalPlayers: true },
                },
                {
                    provide: SettingsStore,
                    useValue: { player: signal(VideoPlayer.MPV) },
                },
                { provide: Router, useValue: { navigate: jest.fn() } },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
                {
                    provide: VodDiskActionsService,
                    useValue: {
                        bind: diskBind,
                        section: diskSection,
                        run: diskRun,
                    },
                },
            ],
        });
        service = TestBed.inject(VodDetailsMenuService);
        service.bind({
            item: signal({ info: { name: 'Movie' } } as XtreamVodDetails),
            vodId: signal(7),
            category: categorySignal as never,
            restart: jest.fn(),
            openExternal,
        });
    });

    describe('« Show in category »', () => {
        it('names the route category in the stored shape, `id` and `name`', async () => {
            // `selectedCategory` hands the row both data sources store; on the
            // desktop `id` is the row a film's `category_id` points to.
            categorySignal.set({ id: 7, name: 'FR - Films', xtream_id: 70 });

            expect(row(VOD_MENU_ACTION.ShowInCategory)?.hint).toBe(
                'FR - Films'
            );
            await service.run(VOD_MENU_ACTION.ShowInCategory);
            expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith([
                '/workspace/xtreams',
                'playlist-1',
                'vod',
                '7',
            ]);
        });

        it('still names a category in the provider shape, `category_id` and `category_name`', () => {
            categorySignal.set({
                category_id: '7',
                category_name: 'FR - Films',
            });

            expect(row(VOD_MENU_ACTION.ShowInCategory)?.hint).toBe(
                'FR - Films'
            );
        });

        it('is not offered without a category', () => {
            expect(row(VOD_MENU_ACTION.ShowInCategory)).toBeUndefined();
        });
    });

    function row(id: string) {
        return service
            .sections()
            .flatMap((section) => section.items)
            .find((item) => item.id === id);
    }

    describe('« Retélécharger » and « Supprimer du disque » (S2-15)', () => {
        it('binds the film of the route to the disk rows, not in the provider-only view', () => {
            const { target } = diskBind.mock.calls.at(-1)[0];
            expect(target()).toEqual({ vodId: 7, playlistId: 'playlist-1' });

            const providerOnly = signal(true);
            service.bind({
                item: signal({ info: { name: 'Movie' } } as XtreamVodDetails),
                vodId: signal(7),
                category: categorySignal as never,
                restart: jest.fn(),
                openExternal,
                providerOnly,
            });
            expect(diskBind.mock.calls.at(-1)[0].target()).toBeNull();
        });

        it('adds the disk rows as their own group, last', () => {
            diskSection.set({
                items: [
                    {
                        id: VOD_DISK_ACTION.Remove,
                        labelKey: 'PORTALS.DETAIL.DISK.REMOVE',
                    },
                ],
            });
            const sections = service.sections();
            expect(sections).toHaveLength(3);
            expect(sections[2].items.map((item) => item.id)).toEqual([
                VOD_DISK_ACTION.Remove,
            ]);
        });

        it('hands a disk row to them, and no other row', async () => {
            await service.run(VOD_DISK_ACTION.Redownload);
            expect(diskRun).toHaveBeenCalledWith(VOD_DISK_ACTION.Redownload);
            expect(openExternal).not.toHaveBeenCalled();

            await service.run(VOD_MENU_ACTION.ExternalPlayer);
            expect(openExternal).toHaveBeenCalledWith('mpv');
        });
    });

    it('never offers the external player, even with the manager available', () => {
        // 3R-LECTEURS-HTML5-SEUL-F5 (Hugo, 3 Dec 2026 at 14:18: « garde
        // HTML5 seul, par défaut, et supprime les autres »).
        expect(row(VOD_MENU_ACTION.ExternalPlayer)).toBeUndefined();
    });

    it('offers Start over while nothing starts', () => {
        expect(row(VOD_MENU_ACTION.StartOver)).toBeDefined();
        expect(row(VOD_MENU_ACTION.StartOver)?.disabled).toBe(false);
    });

    it('hands the external launch to the host with the configured player', async () => {
        // The host honours a pinned copy and its resume point; the menu
        // must not resolve the route copy on its own.
        await service.run(VOD_MENU_ACTION.ExternalPlayer);
        expect(openExternal).toHaveBeenCalledWith('mpv');
    });

    it('offers and performs the reset for the pinned copy the button acts on', async () => {
        // Only the pinned copy has progress: the hero shows it, so the menu
        // must offer to reset it, and clear THAT row rather than the route's.
        primaryIsPinnedCopy.set(true);
        primaryTarget.set({ playlistId: 'playlist-2', contentId: 991 });
        primaryPosition.set({
            playlistId: 'playlist-2',
            contentXtreamId: 991,
            contentType: 'vod',
            positionSeconds: 2538,
            durationSeconds: 7200,
        });
        expect(row(VOD_MENU_ACTION.ResetProgress)).toBeDefined();

        await service.run(VOD_MENU_ACTION.ResetProgress);

        expect(clearPlaybackPositionOrThrow).toHaveBeenCalledWith(
            'playlist-2',
            991,
            'vod'
        );
        expect(forgetPinnedPosition).toHaveBeenCalledTimes(1);
        expect(discardPendingPositionLoads).not.toHaveBeenCalled();
        expect(vodPlaybackPosition()).toBeNull();
    });

    it('handles a failed badge refresh after resetting persisted progress', async () => {
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        const refresh = Promise.reject(new Error('position read failed'));
        // Keep the RED test focused on the missing caller handler, with no
        // unhandled rejection escaping into the test runner.
        void refresh.catch(() => undefined);
        loadAllPositions.mockReturnValueOnce(refresh);
        await service.run(VOD_MENU_ACTION.ResetProgress);
        await Promise.resolve();
        expect(warn).toHaveBeenCalledWith(
            '[VodDetailsMenu]',
            'Failed to refresh playback positions',
            expect.anything()
        );
        expect(pendingResets()).toEqual([]);
        warn.mockRestore();
    });

    it('holds every start while the reset is still writing', async () => {
        primaryPosition.set({
            playlistId: 'playlist-1',
            contentXtreamId: 7,
            contentType: 'vod',
            positionSeconds: 2538,
            durationSeconds: 7200,
        });
        let finishClear: () => void = () => undefined;
        clearPlaybackPositionOrThrow.mockImplementationOnce(
            () => new Promise<void>((resolve) => (finishClear = resolve))
        );

        const reset = service.run(VOD_MENU_ACTION.ResetProgress);
        // A start made now would resume from the row being cleared.
        expect(pendingResets()).toEqual([
            { playlistId: 'playlist-1', contentId: 7 },
        ]);
        expect(row(VOD_MENU_ACTION.StartOver)?.disabled).toBe(true);
        expect(row(VOD_MENU_ACTION.ResetProgress)?.disabled).toBe(true);

        finishClear();
        await reset;
        expect(pendingResets()).toEqual([]);
        expect(row(VOD_MENU_ACTION.StartOver)?.disabled).toBe(false);
    });

    it('keeps an earlier reset pending while a later one finishes first', async () => {
        const clears: Array<() => void> = [];
        clearPlaybackPositionOrThrow.mockImplementation(
            () => new Promise<void>((resolve) => clears.push(resolve))
        );
        primaryPosition.set({
            playlistId: 'playlist-1',
            contentXtreamId: 7,
            contentType: 'vod',
            positionSeconds: 2538,
            durationSeconds: 7200,
        });

        // Movie A's reset, then the page moves on to B and resets it too.
        const resetA = service.run(VOD_MENU_ACTION.ResetProgress);
        primaryTarget.set({ playlistId: 'playlist-1', contentId: 8 });
        const resetB = service.run(VOD_MENU_ACTION.ResetProgress);
        expect(pendingResets()).toEqual([
            { playlistId: 'playlist-1', contentId: 7 },
            { playlistId: 'playlist-1', contentId: 8 },
        ]);

        // B's write lands first: A is still being cleared, so coming back
        // to A must still hold its starts.
        clears[1]();
        await resetB;
        expect(pendingResets()).toEqual([
            { playlistId: 'playlist-1', contentId: 7 },
        ]);

        clears[0]();
        await resetA;
        expect(pendingResets()).toEqual([]);
        clearPlaybackPositionOrThrow.mockResolvedValue(undefined);
    });

    it('hides the reset while the copy the button acts on has no row', () => {
        routePlaybackPosition.set({
            playlistId: 'playlist-1',
            contentXtreamId: 7,
            contentType: 'vod',
            positionSeconds: 100,
            durationSeconds: 7200,
        });
        // The route copy's row says nothing about an unwatched pinned copy.
        expect(row(VOD_MENU_ACTION.ResetProgress)).toBeUndefined();
    });

    it('holds Start over while a start resolves or a launch awaits the player', () => {
        // Another start would be refused while one is in flight: an enabled
        // row would close the menu and do nothing.
        playbackStartPending.set(true);
        expect(row(VOD_MENU_ACTION.StartOver)?.disabled).toBe(true);

        playbackStartPending.set(false);
        isExternalLaunchPending.set(true);
        expect(row(VOD_MENU_ACTION.StartOver)?.disabled).toBe(true);
    });
});
