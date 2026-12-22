import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_PLAYER,
} from '@iptvnator/portal/shared/util';
import {
    XTREAM_DATA_SOURCE,
    type XtreamPlaylistData,
    XtreamPositionsAhead,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    PlaybackPositionRuntimeBridgeService,
    RuntimeCapabilitiesService,
    TvCastService,
} from '@iptvnator/services';
import { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import type {
    PlaybackPositionData,
    PlayerContentInfo,
    XtreamVodDetails,
    XtreamVodInfo,
} from '@iptvnator/shared/interfaces';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
import { VodDetailsPlaybackService } from './vod-details-playback.service';
import { VodDetailsTvCastService } from './vod-details-tv-cast.service';

/**
 * Which external session this page owns.
 *
 * Multi-source can launch MPV/VLC for a movie in ANOTHER playlist, and the
 * session then carries that playlist's ids — so the matcher decides whether
 * the primary button can stop it or silently launches a second player.
 */
describe('VodDetailsPlaybackService — external session ownership', () => {
    const ROUTE_PLAYLIST = 'playlist-1';
    const ROUTE_VOD_ID = 650020;

    let service: VodDetailsPlaybackService;
    /** The bridge callback the service registers at construction. */
    let positionListener: ((data: PlaybackPositionData) => void) | undefined;
    const addRecentItem = jest.fn();
    const xtreamDataSource = {
        supportsPortableHistory: jest.fn().mockResolvedValue(false),
        getContentByXtreamId: jest.fn(),
        addRecentItem: jest.fn(),
    };
    const activeSession = signal<unknown>(null);
    const closeSession = jest.fn().mockResolvedValue(undefined);
    const openResolvedPlayback = jest.fn();
    const openExternalPlayback = jest.fn();
    const supersedePendingSwitch = jest.fn();
    const activeSource = signal<PlayerContentInfo | null>(null);
    const currentPlaylist = signal<
        Pick<XtreamPlaylistData, 'id' | 'userAgent' | 'referrer' | 'origin'>
    >({ id: ROUTE_PLAYLIST });
    const routeVodId = signal(ROUTE_VOD_ID);
    /** The catalog's positions (C145 d5): none read unless a test sets them. */
    const positionsPlaylistId = signal<string | null>(null);
    const positionsLoadState = signal<'idle' | 'loading' | 'ready' | 'error'>(
        'idle'
    );
    const playbackPositions = signal(new Map<string, PlaybackPositionData>());
    const getPlaybackPosition = jest.fn();
    /** « Compte plein »: `true` — this app reads from the account, no question. */
    const beforeStart = jest.fn();
    /** The TV (C228 d): off, as in the web page, unless a test turns it on. */
    const tvCast = { available: false, sendToTv: jest.fn() };

    function deferred<T>() {
        let resolve!: (value: T) => void;
        const promise = new Promise<T>((resolvePromise) => {
            resolve = resolvePromise;
        });

        return { promise, resolve };
    }

    function positionFor(
        playlistId: string,
        contentXtreamId: number,
        positionSeconds: number
    ): PlaybackPositionData {
        return {
            playlistId,
            contentXtreamId,
            contentType: 'vod',
            positionSeconds,
            durationSeconds: 7744,
        };
    }

    function sessionFor(playlistId: string, contentXtreamId: number) {
        return {
            player: 'mpv',
            status: 'playing',
            canClose: true,
            contentInfo: {
                playlistId,
                contentXtreamId,
                contentType: 'vod' as const,
            },
        };
    }

    beforeEach(() => {
        xtreamDataSource.supportsPortableHistory.mockResolvedValue(false);
        activeSession.set(null);
        activeSource.set(null);
        currentPlaylist.set({ id: ROUTE_PLAYLIST });
        routeVodId.set(ROUTE_VOD_ID);
        positionsPlaylistId.set(null);
        positionsLoadState.set('idle');
        playbackPositions.set(new Map());
        positionListener = undefined;
        addRecentItem.mockClear();
        xtreamDataSource.getContentByXtreamId
            .mockReset()
            .mockResolvedValue({ id: 77 });
        xtreamDataSource.addRecentItem.mockReset().mockResolvedValue(undefined);
        closeSession.mockReset().mockResolvedValue(undefined);
        openResolvedPlayback
            .mockReset()
            .mockResolvedValue(sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID));
        openExternalPlayback
            .mockReset()
            .mockResolvedValue(sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID));
        supersedePendingSwitch.mockClear();
        getPlaybackPosition.mockReset();
        getPlaybackPosition.mockResolvedValue(null);
        beforeStart.mockReset().mockReturnValue(true);
        tvCast.available = false;
        tvCast.sendToTv.mockReset();

        TestBed.configureTestingModule({
            providers: [
                VodDetailsPlaybackService,
                VodDetailsTvCastService,
                { provide: AccountFullCheckService, useValue: { beforeStart } },
                { provide: TvCastService, useValue: tvCast },
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist,
                        addRecentItem,
                        positionsPlaylistId,
                        positionsLoadState,
                        playbackPositions,
                        constructVodStreamUrl: jest
                            .fn()
                            .mockReturnValue('https://example.com/route.mkv'),
                    },
                },
                { provide: XTREAM_DATA_SOURCE, useValue: xtreamDataSource },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: { activeSession, closeSession },
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: {
                        getPlaybackPosition,
                        savePlaybackPosition: jest.fn(),
                    },
                },
                {
                    provide: PORTAL_PLAYER,
                    useValue: {
                        isEmbeddedPlayer: jest.fn().mockReturnValue(false),
                        openResolvedPlayback,
                        openExternalPlayback,
                    },
                },
                {
                    provide: PlaybackPositionRuntimeBridgeService,
                    useValue: {
                        onPlaybackPositionUpdate: (
                            listener: (data: PlaybackPositionData) => void
                        ) => {
                            positionListener = listener;
                            return () => undefined;
                        },
                    },
                },
            ],
        });

        service = TestBed.inject(VodDetailsPlaybackService);
        service.bind({
            vodId: routeVodId,
            vodInfo: signal(null),
            activeSource,
            supersedePendingSwitch,
        });
    });

    describe('ordinary movie playback headers', () => {
        const movie = {
            movie_data: {
                stream_id: ROUTE_VOD_ID,
                name: 'Synthetic movie',
                container_extension: 'mkv',
            },
        } as XtreamVodDetails;

        it.each([
            ['playVod', 'inline'],
            ['resumeVod', 'inline'],
            ['playVod', 'mpv'],
            ['resumeVod', 'mpv'],
            ['playVod', 'vlc'],
            ['resumeVod', 'vlc'],
        ] as const)(
            'carries playlist headers, and the resume point only on Resume, for %s through %s',
            async (action, target) => {
                currentPlaylist.set({
                    id: ROUTE_PLAYLIST,
                    userAgent: 'SyntheticPlayer/1.0',
                    referrer: 'https://portal.example/player',
                    origin: 'https://portal.example',
                });
                service.routePlaybackPosition.set(
                    positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 120)
                );
                const player = TestBed.inject(PORTAL_PLAYER);
                (player.isEmbeddedPlayer as jest.Mock).mockReturnValue(
                    target === 'inline'
                );

                await service[action](
                    movie,
                    target === 'inline' ? undefined : target
                );

                const expected = expect.objectContaining({
                    userAgent: 'SyntheticPlayer/1.0',
                    referer: 'https://portal.example/player',
                    origin: 'https://portal.example',
                    knownDurationSeconds: 7744,
                    ...(action === 'resumeVod' ? { startTime: 120 } : {}),
                    contentInfo: {
                        playlistId: ROUTE_PLAYLIST,
                        contentXtreamId: ROUTE_VOD_ID,
                        contentType: 'vod',
                    },
                });
                if (target === 'inline') {
                    expect(service.inlinePlayback()).toEqual(expected);
                } else {
                    expect(openExternalPlayback).toHaveBeenCalledWith(
                        expected,
                        target
                    );
                }
                // Play never sends the saved resume point; Resume always does.
                const [ext] = openExternalPlayback.mock.calls[0] ?? [];
                const sent = ext ?? service.inlinePlayback() ?? {};
                expect('startTime' in sent).toBe(action === 'resumeVod');
            }
        );

        it('does not reuse a previous playlist header override', () => {
            currentPlaylist.set({
                id: ROUTE_PLAYLIST,
                userAgent: 'SyntheticPlayer/1.0',
            });
            expect(service.buildVodPlayback(movie, false)?.userAgent).toBe(
                'SyntheticPlayer/1.0'
            );
            currentPlaylist.set({ id: 'synthetic-other' });
            const playback = service.buildVodPlayback(movie, false);
            expect(playback?.userAgent).toBeUndefined();
            expect(playback?.referer).toBeUndefined();
            expect(playback?.origin).toBeUndefined();
        });
    });

    it('records the view when the menu opens the movie in MPV or VLC', async () => {
        const movie = {
            info: {},
            movie_data: {
                stream_id: ROUTE_VOD_ID,
                name: 'Route movie',
                container_extension: 'mkv',
            },
        } as never;
        const launch = service.playVod(movie, 'vlc');
        expect(launch).not.toBeNull();
        await launch;

        expect(openExternalPlayback).toHaveBeenCalledWith(
            expect.objectContaining({
                streamUrl: 'https://example.com/route.mkv',
            }),
            'vlc'
        );
        expect(addRecentItem).not.toHaveBeenCalled();
        TestBed.inject(PlaybackHistoryGate).confirm({
            streamUrls: ['https://example.com/route.mkv'],
        });
        expect(addRecentItem).toHaveBeenCalledWith(
            expect.objectContaining({
                xtreamId: ROUTE_VOD_ID,
                contentType: 'movie',
            })
        );
    });

    // C228 d (Hugo, 30 Nov 2026 at 17:13: « on ouvre le film pour le mettre
    // direct sur la télé »; 18:28: « n'envoie pas auto des trucs a la tele »).
    describe('« Sur la télé »', () => {
        const movie = {
            info: {},
            movie_data: {
                stream_id: ROUTE_VOD_ID,
                name: 'Route movie',
                container_extension: 'mkv',
            },
        } as never;
        /** The moment the film leaves for the TV (`castStart`). */
        const leaves = jest.fn();
        /** The TV takes the film: the page made room first. */
        function tvTakes(): void {
            tvCast.available = true;
            tvCast.sendToTv.mockImplementation(
                async (
                    _queue: unknown,
                    options: { beforeStart?: () => unknown }
                ) => {
                    await options.beforeStart?.();
                    leaves();
                    return true;
                }
            );
        }

        it('sends nothing where the app cannot reach a TV', async () => {
            await expect(
                TestBed.inject(VodDetailsTvCastService).sendToTv(movie)
            ).resolves.toBe(false);
            expect(tvCast.sendToTv).not.toHaveBeenCalled();
            expect(beforeStart).not.toHaveBeenCalled();
        });

        it('sends the film from where it was left, with its saving place and headers', async () => {
            tvTakes();
            currentPlaylist.set({
                id: ROUTE_PLAYLIST,
                userAgent: 'SyntheticPlayer/1.0',
            });
            service.routePlaybackPosition.set(
                positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 120)
            );
            await expect(
                TestBed.inject(VodDetailsTvCastService).sendToTv(movie)
            ).resolves.toBe(true);
            expect(tvCast.sendToTv).toHaveBeenCalledWith(
                [
                    expect.objectContaining({
                        url: 'https://example.com/route.mkv',
                        title: 'Route movie',
                        startSeconds: 120,
                        userAgent: 'SyntheticPlayer/1.0',
                        contentInfo: {
                            playlistId: ROUTE_PLAYLIST,
                            contentXtreamId: ROUTE_VOD_ID,
                            contentType: 'vod',
                        },
                    }),
                ],
                expect.anything()
            );
        });

        it('the PC player gives its place to the TV, and the film enters « Récents » once the TV plays it', async () => {
            tvTakes();
            const player = TestBed.inject(PORTAL_PLAYER);
            (player.isEmbeddedPlayer as jest.Mock).mockReturnValue(true);
            await service.playVod(movie);
            expect(service.inlinePlayback()).not.toBeNull();
            TestBed.inject(PlaybackHistoryGate).confirm({
                streamUrls: ['https://example.com/route.mkv'],
            });
            addRecentItem.mockClear();

            await TestBed.inject(VodDetailsTvCastService).sendToTv(movie);
            expect(service.inlinePlayback()).toBeNull();
            expect(addRecentItem).not.toHaveBeenCalled();
            // What the TV's « playing » does (PlaybackHistoryGate).
            TestBed.inject(PlaybackHistoryGate).confirm({
                streamUrls: ['https://example.com/route.mkv'],
            });
            expect(addRecentItem).toHaveBeenCalledWith(
                expect.objectContaining({
                    xtreamId: ROUTE_VOD_ID,
                    contentType: 'movie',
                })
            );
        });

        it('writes where the PC player is, to the second, before the film leaves for the TV', async () => {
            jest.useFakeTimers();
            try {
                tvTakes();
                const save = TestBed.inject(PORTAL_PLAYBACK_POSITIONS)
                    .savePlaybackPosition as jest.Mock;
                service.inlinePlayback.set({
                    streamUrl: 'https://example.com/route.mkv',
                    title: 'Route movie',
                    contentInfo: {
                        playlistId: ROUTE_PLAYLIST,
                        contentXtreamId: ROUTE_VOD_ID,
                        contentType: 'vod',
                    },
                });
                // Played on: the 2nd waits for the 15 s throttle.
                service.handleInlineTimeUpdate({
                    currentTime: 1800,
                    duration: 7744,
                });
                jest.advanceTimersByTime(3000);
                service.handleInlineTimeUpdate({
                    currentTime: 1803.6,
                    duration: 7744,
                });
                save.mockClear();

                await TestBed.inject(VodDetailsTvCastService).sendToTv(movie);

                expect(save).toHaveBeenCalledWith(
                    ROUTE_PLAYLIST,
                    expect.objectContaining({
                        contentXtreamId: ROUTE_VOD_ID,
                        positionSeconds: 1803,
                    })
                );
                expect(save.mock.invocationCallOrder[0]).toBeLessThan(
                    tvCast.sendToTv.mock.invocationCallOrder[0]
                );
            } finally {
                jest.useRealTimers();
            }
        });

        it('closes MPV playing the film before the TV takes the account', async () => {
            tvTakes();
            const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);
            await service.startResolvedPlayback({
                streamUrl: 'https://example.com/route.mkv',
                title: 'Route movie',
                contentInfo: launched.contentInfo,
            });
            activeSession.set(launched);
            closeSession.mockClear();

            await TestBed.inject(VodDetailsTvCastService).sendToTv(movie);
            expect(closeSession).toHaveBeenCalledWith(launched);
            expect(closeSession.mock.invocationCallOrder[0]).toBeLessThan(
                leaves.mock.invocationCallOrder.at(-1) ?? 0
            );
        });

        it('« Compte plein » asks first; « Annuler » sends nothing and closes nothing', async () => {
            tvTakes();
            const player = TestBed.inject(PORTAL_PLAYER);
            (player.isEmbeddedPlayer as jest.Mock).mockReturnValue(true);
            await service.playVod(movie);
            beforeStart.mockResolvedValueOnce(false);

            await expect(
                TestBed.inject(VodDetailsTvCastService).sendToTv(movie)
            ).resolves.toBe(false);
            expect(tvCast.sendToTv).not.toHaveBeenCalled();
            expect(service.inlinePlayback()).not.toBeNull();
        });

        it('no TV answering leaves the PC player playing', async () => {
            tvCast.available = true;
            tvCast.sendToTv.mockResolvedValue(false);
            const player = TestBed.inject(PORTAL_PLAYER);
            (player.isEmbeddedPlayer as jest.Mock).mockReturnValue(true);
            await service.playVod(movie);

            await expect(
                TestBed.inject(VodDetailsTvCastService).sendToTv(movie)
            ).resolves.toBe(false);
            expect(service.inlinePlayback()).not.toBeNull();
        });
    });

    it('replaces a running external session when the menu relaunches the movie', async () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);
        await service.startResolvedPlayback({
            streamUrl: 'https://example.com/route.mkv',
            title: 'Route movie',
            contentInfo: launched.contentInfo,
        });
        activeSession.set(launched);
        closeSession.mockClear();
        openExternalPlayback.mockClear();

        await service.playVod(
            {
                info: {},
                movie_data: {
                    stream_id: ROUTE_VOD_ID,
                    name: 'Route movie',
                    container_extension: 'mkv',
                },
            } as never,
            'mpv'
        );

        // Replaced, never doubled: the running player closes first.
        expect(closeSession).toHaveBeenCalledWith(launched);
        expect(closeSession.mock.invocationCallOrder[0]).toBeLessThan(
            openExternalPlayback.mock.invocationCallOrder[0]
        );
        expect(openExternalPlayback).toHaveBeenCalledWith(
            expect.objectContaining({
                streamUrl: 'https://example.com/route.mkv',
            }),
            'mpv'
        );
    });

    // « Compte plein » (C97, Hugo, 20 Nov 2026 at 20:49: « les 3 taches sont
    // des regressions fait le »): a film's start waits for the sheet.
    it('asks « Compte plein » before a film starts; Annuler starts nothing', async () => {
        let answer!: (go: boolean) => void;
        beforeStart.mockReturnValueOnce(
            new Promise<boolean>((resolve) => (answer = resolve))
        );
        const streamUrl = 'https://example.com/route.mkv';
        const start = service.startResolvedPlayback({
            streamUrl,
            title: 'Route movie',
        });
        expect(beforeStart).toHaveBeenCalledWith(currentPlaylist(), streamUrl, {
            still: expect.any(Function),
        });
        expect(service.playbackStartPending()).toBe(true);
        answer(false);
        await expect(start).resolves.toBe(false);
        expect(openResolvedPlayback).not.toHaveBeenCalled();
        expect(service.playbackStartPending()).toBe(false);
    });

    // 3R-ROND-ATTENTE-MOT-QUITTE: the wait for the provider is told the
    // film's start is dropped exactly when it would be — a newer start, or
    // the start's owner gone (the page left).
    it('tells the wait a film’s start is dropped by a newer start or when it is no longer current', async () => {
        beforeStart.mockReturnValueOnce(new Promise<boolean>(() => undefined));
        let current = true;
        void service.startResolvedPlayback(
            { streamUrl: 'https://example.com/route.mkv', title: 'Route' },
            () => current
        );
        const first = beforeStart.mock.calls[0][2] as { still: () => boolean };
        expect(first.still()).toBe(true);
        current = false;
        expect(first.still()).toBe(false);
        current = true;
        expect(first.still()).toBe(true);
        beforeStart.mockReturnValueOnce(new Promise<boolean>(() => undefined));
        void service.startResolvedPlayback({
            streamUrl: 'https://example.com/other.mkv',
            title: 'Other',
        });
        expect(first.still()).toBe(false);
    });

    it('leaves what plays on Annuler, replaces it on « Lancer quand même »', async () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);
        await service.startResolvedPlayback({
            streamUrl: 'https://example.com/route.mkv',
            title: 'Route movie',
            contentInfo: launched.contentInfo,
        });
        activeSession.set(launched);
        closeSession.mockClear();
        openExternalPlayback.mockClear();
        const movie = {
            info: {},
            movie_data: {
                stream_id: ROUTE_VOD_ID,
                name: 'Route movie',
                container_extension: 'mkv',
            },
        } as never;

        beforeStart.mockReturnValueOnce(Promise.resolve(false));
        await expect(service.playVod(movie, 'mpv')).resolves.toBe(false);
        expect(closeSession).not.toHaveBeenCalled();
        expect(openExternalPlayback).not.toHaveBeenCalled();

        beforeStart.mockReturnValueOnce(Promise.resolve(true));
        await service.playVod(movie, 'mpv');
        expect(closeSession).toHaveBeenCalledWith(launched);
        expect(openExternalPlayback).toHaveBeenCalledTimes(1);
    });

    it('records the movie as recently viewed only once its stream played', async () => {
        await service.startResolvedPlayback({
            streamUrl: 'https://example.com/broken.mkv',
            title: 'Broken source',
        });
        await service.startResolvedPlayback({
            streamUrl: 'https://example.com/route.mkv',
            title: 'Working source',
        });
        expect(addRecentItem).not.toHaveBeenCalled();

        TestBed.inject(PlaybackHistoryGate).confirm({
            streamUrls: ['https://example.com/route.mkv'],
        });

        expect(addRecentItem).toHaveBeenCalledTimes(1);
        const [recentItem] = addRecentItem.mock.calls[0];
        expect(recentItem).toEqual(
            expect.objectContaining({
                xtreamId: ROUTE_VOD_ID,
                contentType: 'movie',
            })
        );
        expect(recentItem.playlist()).toEqual({ id: ROUTE_PLAYLIST });
    });

    it('saves a confirmation that arrives after a playlist switch without touching the store', async () => {
        // Only a slow MPV/VLC launch can confirm after the page is gone; the
        // store's recent list belongs to the other playlist by then.
        const detail = {
            name: 'Played replacement',
            tmdb_id: 200,
            releasedate: '2026-01-01',
        } as XtreamVodInfo;
        service.bind({
            vodId: routeVodId,
            vodInfo: signal(detail),
            activeSource,
            supersedePendingSwitch,
        });
        await service.startResolvedPlayback({
            streamUrl: 'https://example.com/route.mkv',
            title: 'Slow external launch',
        });
        currentPlaylist.set({ id: 'playlist-switched-meanwhile' });
        detail.name = 'Later detail';
        detail.tmdb_id = 999;

        TestBed.inject(PlaybackHistoryGate).confirm({
            streamUrls: ['https://example.com/route.mkv'],
        });
        await Promise.resolve();

        expect(addRecentItem).not.toHaveBeenCalled();
        expect(xtreamDataSource.getContentByXtreamId).toHaveBeenCalledWith(
            ROUTE_VOD_ID,
            ROUTE_PLAYLIST,
            'movie'
        );
        expect(xtreamDataSource.addRecentItem).toHaveBeenCalledWith(
            { id: 77, type: 'movie', providerId: ROUTE_VOD_ID },
            ROUTE_PLAYLIST,
            undefined,
            expect.objectContaining({
                title: 'Played replacement',
                tmdbId: 200,
                releaseYear: 2026,
            })
        );
    });

    it.each([
        ['the API-only data source', false, 1, false],
        ['the SQLite data source', true, 0, false],
        ['verified portable native history', true, 1, true],
    ])(
        'keys a late, uncached write by Xtream id only for %s',
        async (_label, sqlite: boolean, saves: number, portable: boolean) => {
            xtreamDataSource.supportsPortableHistory.mockResolvedValue(
                portable
            );
            // A partial Electron bridge still selects the API-only source.
            jest.spyOn(
                TestBed.inject(RuntimeCapabilitiesService),
                'supportsXtreamSqliteDataSource',
                'get'
            ).mockReturnValue(sqlite);
            xtreamDataSource.getContentByXtreamId.mockResolvedValue(null);
            await service.startResolvedPlayback({
                streamUrl: 'https://example.com/route.mkv',
                title: 'Slow external launch',
            });
            currentPlaylist.set({ id: 'playlist-switched-meanwhile' });

            TestBed.inject(PlaybackHistoryGate).confirm({
                streamUrls: ['https://example.com/route.mkv'],
            });
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(xtreamDataSource.addRecentItem).toHaveBeenCalledTimes(saves);
            if (saves) {
                expect(xtreamDataSource.addRecentItem).toHaveBeenCalledWith(
                    {
                        id: ROUTE_VOD_ID,
                        type: 'movie',
                        providerId: ROUTE_VOD_ID,
                    },
                    ROUTE_PLAYLIST,
                    undefined,
                    expect.objectContaining({ title: 'Slow external launch' })
                );
            }
        }
    );

    it('owns a session launched for the route’s own stream', () => {
        activeSession.set(sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID));

        expect(service.matchedExternalPlayback()).not.toBeNull();
        expect(service.isExternalStopAction()).toBe(true);
    });

    it('owns a session launched for the alternative it switched to', () => {
        // Same movie, other playlist, other stream id. Before this the page
        // disowned its own session: the button never became Stop, stopping
        // found nothing to stop, and another click opened a second player.
        activeSource.set({
            playlistId: 'playlist-2',
            contentXtreamId: 991,
            contentType: 'vod',
        });
        activeSession.set(sessionFor('playlist-2', 991));

        expect(service.matchedExternalPlayback()).not.toBeNull();
        expect(service.isExternalStopAction()).toBe(true);
    });

    it('disowns a session belonging to some other movie entirely', () => {
        activeSource.set({
            playlistId: 'playlist-2',
            contentXtreamId: 991,
            contentType: 'vod',
        });
        activeSession.set(sessionFor('playlist-3', 12345));

        expect(service.matchedExternalPlayback()).toBeNull();
        expect(service.isExternalStopAction()).toBe(false);
    });

    it('disowns an alternative session once playback moved back', () => {
        activeSession.set(sessionFor('playlist-2', 991));

        // No active alternative: the switch was undone, so that session is
        // no longer this page's to stop.
        expect(service.matchedExternalPlayback()).toBeNull();
    });

    it('disowns its previous external launch when the routed movie changes', async () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);
        await service.startResolvedPlayback({
            streamUrl: 'https://example.com/route.mkv',
            title: 'First movie',
            contentInfo: launched.contentInfo,
        });
        activeSession.set(launched);

        routeVodId.set(ROUTE_VOD_ID + 1);

        expect(service.matchedExternalPlayback()).toBeNull();
        expect(service.isExternalStopAction()).toBe(false);
    });

    it('closes the previous route launch before playing the new movie', async () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);
        await service.startResolvedPlayback({
            streamUrl: 'https://example.com/first.mkv',
            title: 'First movie',
            contentInfo: launched.contentInfo,
        });
        activeSession.set(launched);
        routeVodId.set(ROUTE_VOD_ID + 1);
        closeSession.mockClear();
        openResolvedPlayback.mockClear();

        service.playVod({
            movie_data: {
                stream_id: ROUTE_VOD_ID + 1,
                name: 'Second movie',
                container_extension: 'mkv',
            },
        } as never);
        for (let attempt = 0; attempt < 10; attempt += 1) {
            if (openResolvedPlayback.mock.calls.length > 0) break;
            await Promise.resolve();
        }

        expect(closeSession).toHaveBeenCalledWith(launched);
        expect(closeSession.mock.invocationCallOrder[0]).toBeLessThan(
            openResolvedPlayback.mock.invocationCallOrder[0]
        );
    });

    it('closes a diagnostic fallback before playing the next routed movie', async () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);
        const launch = Promise.resolve(launched);
        const trackLaunch = jest.fn();
        openExternalPlayback.mockImplementationOnce(() => {
            activeSession.set(launched);
            expect(service.isExternalLaunchPending()).toBe(true);
            expect(service.matchedExternalPlayback()).toBe(launched);
            return launch;
        });

        service.handleExternalFallbackRequest({
            player: 'mpv',
            playback: {
                streamUrl: 'https://example.com/first.mkv',
                title: 'First movie',
                contentInfo: launched.contentInfo,
            },
            diagnostic: {},
            trackLaunch,
        } as never);
        expect(trackLaunch).toHaveBeenCalledWith(launch);
        await launch;
        await Promise.resolve();

        routeVodId.set(ROUTE_VOD_ID + 1);
        closeSession.mockClear();
        openResolvedPlayback.mockClear();
        service.playVod({
            movie_data: {
                stream_id: ROUTE_VOD_ID + 1,
                name: 'Second movie',
                container_extension: 'mkv',
            },
        } as never);
        for (let attempt = 0; attempt < 10; attempt += 1) {
            if (openResolvedPlayback.mock.calls.length > 0) break;
            await Promise.resolve();
        }

        expect(closeSession).toHaveBeenCalledWith(launched);
        expect(closeSession.mock.invocationCallOrder[0]).toBeLessThan(
            openResolvedPlayback.mock.invocationCallOrder[0]
        );
    });

    it('supersedes a pending source switch before starting a diagnostic fallback', () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);

        service.handleExternalFallbackRequest({
            player: 'mpv',
            playback: {
                streamUrl: 'https://example.com/first.mkv',
                title: 'First movie',
                contentInfo: launched.contentInfo,
            },
            diagnostic: {},
            trackLaunch: jest.fn(),
        } as never);

        expect(supersedePendingSwitch).toHaveBeenCalledTimes(1);
        expect(supersedePendingSwitch.mock.invocationCallOrder[0]).toBeLessThan(
            openExternalPlayback.mock.invocationCallOrder[0]
        );
    });

    it('closes a diagnostic fallback that resolves after its route changed', async () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);
        const pending = deferred<typeof launched>();
        const trackLaunch = jest.fn();
        openExternalPlayback.mockReturnValueOnce(pending.promise);

        service.handleExternalFallbackRequest({
            player: 'mpv',
            playback: {
                streamUrl: 'https://example.com/first.mkv',
                title: 'First movie',
                contentInfo: launched.contentInfo,
            },
            diagnostic: {},
            trackLaunch,
        } as never);
        routeVodId.set(ROUTE_VOD_ID + 1);
        pending.resolve(launched);
        await pending.promise;
        await Promise.resolve();

        expect(trackLaunch).toHaveBeenCalledWith(pending.promise);
        expect(closeSession).toHaveBeenCalledWith(launched);
    });

    it('records a source started through multi-source as recently viewed', async () => {
        // Playing an alternative from the picker, or letting a pin decide the
        // primary Play, is still watching the movie — it belongs in Recently
        // Viewed exactly as an ordinary Play does.
        //
        // Awaited: the handoff always yields once now, because replacing a
        // running external player is a round-trip even when there is none.
        await service.startResolvedPlayback({
            streamUrl: 'https://example.com/alt.mkv',
            title: 'Example Movie',
            contentInfo: {
                playlistId: 'playlist-2',
                contentXtreamId: 991,
                contentType: 'vod',
            },
        });
        TestBed.inject(PlaybackHistoryGate).confirm({
            streamUrls: ['https://example.com/alt.mkv'],
        });

        expect(addRecentItem).toHaveBeenCalled();
    });

    it('gives up on a resume point the source cannot reach', () => {
        // Carrying a two-hour position into a 90-minute cut: the engine can
        // never report that time, so latching on it would suppress every save
        // for the whole session and keep re-reporting the impossible start.
        service.inlinePlayback.set({
            streamUrl: 'https://example.com/short-cut.mkv',
            title: 'Example Movie',
            startTime: 7200,
            contentInfo: {
                playlistId: ROUTE_PLAYLIST,
                contentXtreamId: ROUTE_VOD_ID,
                contentType: 'vod',
            },
        });

        expect(
            service.handleInlineTimeUpdate({ currentTime: 12, duration: 5400 })
        ).toBe(true);
    });

    it('still waits for a resume point the source can reach', () => {
        service.inlinePlayback.set({
            streamUrl: 'https://example.com/full.mkv',
            title: 'Example Movie',
            startTime: 2538,
            contentInfo: {
                playlistId: ROUTE_PLAYLIST,
                contentXtreamId: ROUTE_VOD_ID,
                contentType: 'vod',
            },
        });

        expect(
            service.handleInlineTimeUpdate({ currentTime: 12, duration: 7744 })
        ).toBe(false);
    });

    // Hugo, 18 nov. 2026 : closing the player within the 15s throttle left
    // Home resuming from the previous write.
    it('closing the inline player writes where the viewer left off', () => {
        jest.useFakeTimers();
        try {
            const positions = TestBed.inject(PORTAL_PLAYBACK_POSITIONS);
            service.inlinePlayback.set({
                streamUrl: 'https://example.com/full.mkv',
                title: 'Example Movie',
                contentInfo: {
                    playlistId: ROUTE_PLAYLIST,
                    contentXtreamId: ROUTE_VOD_ID,
                    contentType: 'vod',
                },
            });
            service.handleInlineTimeUpdate({
                currentTime: 100,
                duration: 7744,
            });
            jest.advanceTimersByTime(3000);
            service.handleInlineTimeUpdate({
                currentTime: 103,
                duration: 7744,
            });

            service.closeInlinePlayer();

            expect(positions.savePlaybackPosition).toHaveBeenLastCalledWith(
                ROUTE_PLAYLIST,
                expect.objectContaining({ positionSeconds: 103 })
            );
        } finally {
            jest.useRealTimers();
        }
    });

    // 3R-POSITION-ARRET (Hugo, 30 Nov 2026 at 20:04: « au moment où je quitte
    // la série ou le film, ça doit bien enregistrer la dernière position »).
    it('the end of the film is written there and then, once', () => {
        jest.useFakeTimers();
        try {
            const positions = TestBed.inject(PORTAL_PLAYBACK_POSITIONS);
            const save = positions.savePlaybackPosition as jest.Mock;
            service.inlinePlayback.set({
                streamUrl: 'https://example.com/full.mkv',
                title: 'Example Movie',
                contentInfo: {
                    playlistId: ROUTE_PLAYLIST,
                    contentXtreamId: ROUTE_VOD_ID,
                    contentType: 'vod',
                },
            });
            // Played on, not a seek: the 2nd waits for the 15 s throttle.
            service.handleInlineTimeUpdate({
                currentTime: 7741,
                duration: 7744,
            });
            jest.advanceTimersByTime(3000);
            service.handleInlineTimeUpdate({
                currentTime: 7743.8,
                duration: 7744,
            });
            save.mockClear();

            service.flushInlinePosition();

            expect(save).toHaveBeenCalledTimes(1);
            expect(save).toHaveBeenLastCalledWith(
                ROUTE_PLAYLIST,
                expect.objectContaining({
                    contentXtreamId: ROUTE_VOD_ID,
                    positionSeconds: 7743,
                    durationSeconds: 7744,
                })
            );
            // Closing the player afterwards writes nothing new.
            service.closeInlinePlayer();
            expect(save).toHaveBeenCalledTimes(1);
        } finally {
            jest.useRealTimers();
        }
    });

    describe('position updates from the bridge', () => {
        function emit(playlistId: string, contentXtreamId: number, at: number) {
            positionListener?.({
                playlistId,
                contentXtreamId,
                contentType: 'vod',
                positionSeconds: at,
                durationSeconds: 7744,
            });
        }

        it('keeps the route’s own resume point when an alternative plays', () => {
            activeSource.set({
                playlistId: 'playlist-2',
                contentXtreamId: 991,
                contentType: 'vod',
            });

            // An alternative's position arrives under ITS ids. Letting it stand in
            // for the route copy's row would have Resume start the route stream at
            // a timecode nobody ever reached in it.
            emit('playlist-2', 991, 4200);

            expect(service.vodPlaybackPosition()?.positionSeconds).toBe(4200);
            expect(service.routePlaybackPosition()).toBeNull();
            expect(service.hasPlaybackPosition()).toBe(false);

            emit(ROUTE_PLAYLIST, ROUTE_VOD_ID, 60);
            expect(service.routePlaybackPosition()?.positionSeconds).toBe(60);
        });

        it('takes the route stream’s progress', () => {
            emit(ROUTE_PLAYLIST, ROUTE_VOD_ID, 120);

            expect(service.vodPlaybackPosition()?.positionSeconds).toBe(120);
        });

        it('takes the progress of the alternative it switched to', () => {
            activeSource.set({
                playlistId: 'playlist-2',
                contentXtreamId: 991,
                contentType: 'vod',
            });

            // An external player running an alternative reports under THAT
            // playlist's ids. Dropping these leaves the resume point where
            // playback started, and a later switch rewinds the whole session.
            emit('playlist-2', 991, 3600);

            expect(service.vodPlaybackPosition()?.positionSeconds).toBe(3600);
        });

        it('ignores progress for a movie this page is not showing', () => {
            emit('playlist-3', 12345, 900);

            expect(service.vodPlaybackPosition()).toBeNull();
        });
    });

    it('reports a start as pending until the previous player is closed', async () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);
        activeSession.set(launched);
        const closing = deferred<void>();
        closeSession.mockReturnValueOnce(closing.promise);

        const pending = service.startResolvedPlayback({
            streamUrl: 'https://example.com/second.mkv',
            title: 'Second movie',
            contentInfo: launched.contentInfo,
        });
        expect(service.playbackStartPending()).toBe(true);

        closing.resolve();
        await pending;

        expect(service.playbackStartPending()).toBe(false);
    });

    it('does not carry a pending start over to the next routed movie', async () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);
        activeSession.set(launched);
        const closing = deferred<void>();
        closeSession.mockReturnValueOnce(closing.promise);

        const pending = service.startResolvedPlayback({
            streamUrl: 'https://example.com/second.mkv',
            title: 'Second movie',
            contentInfo: launched.contentInfo,
        });
        expect(service.playbackStartPending()).toBe(true);

        routeVodId.set(ROUTE_VOD_ID + 1);
        expect(service.playbackStartPending()).toBe(false);

        closing.resolve();
        await pending;
        expect(service.playbackStartPending()).toBe(false);
    });

    describe('stored position loads', () => {
        it('drops a result after the route changes without starting another load', async () => {
            const oldLoad = deferred<PlaybackPositionData | null>();
            getPlaybackPosition.mockReturnValueOnce(oldLoad.promise);
            const pending = service.loadPosition(ROUTE_PLAYLIST, ROUTE_VOD_ID);

            routeVodId.set(ROUTE_VOD_ID + 1);
            oldLoad.resolve(positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 120));
            await pending;

            expect(service.vodPlaybackPosition()).toBeNull();
            expect(service.routePlaybackPosition()).toBeNull();
        });

        it('drops a result for the same VOD id after the playlist changes', async () => {
            const oldLoad = deferred<PlaybackPositionData | null>();
            getPlaybackPosition.mockReturnValueOnce(oldLoad.promise);
            const pending = service.loadPosition(ROUTE_PLAYLIST, ROUTE_VOD_ID);

            currentPlaylist.set({ id: 'playlist-2' });
            oldLoad.resolve(positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 120));
            await pending;

            expect(service.vodPlaybackPosition()).toBeNull();
            expect(service.routePlaybackPosition()).toBeNull();
        });

        it('keeps the newest valid result when an older load finishes last', async () => {
            const olderLoad = deferred<PlaybackPositionData | null>();
            const newerLoad = deferred<PlaybackPositionData | null>();
            getPlaybackPosition
                .mockReturnValueOnce(olderLoad.promise)
                .mockReturnValueOnce(newerLoad.promise);

            const olderPending = service.loadPosition(
                ROUTE_PLAYLIST,
                ROUTE_VOD_ID
            );
            const newerPending = service.loadPosition(
                ROUTE_PLAYLIST,
                ROUTE_VOD_ID
            );
            newerLoad.resolve(positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 300));
            await newerPending;
            olderLoad.resolve(positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 120));
            await olderPending;

            expect(service.vodPlaybackPosition()?.positionSeconds).toBe(300);
            expect(service.routePlaybackPosition()?.positionSeconds).toBe(300);
        });

        it('reports the row as loaded only once the read for the current route lands', async () => {
            const load = deferred<PlaybackPositionData | null>();
            getPlaybackPosition.mockReturnValueOnce(load.promise);
            expect(service.positionLoaded()).toBe(false);

            const pending = service.loadPosition(ROUTE_PLAYLIST, ROUTE_VOD_ID);
            expect(service.positionLoaded()).toBe(false);
            load.resolve(null);
            await pending;
            expect(service.positionLoaded()).toBe(true);

            // A stale answer for a route that moved on never flips it back on.
            const stale = deferred<PlaybackPositionData | null>();
            getPlaybackPosition.mockReturnValueOnce(stale.promise);
            const stalePending = service.loadPosition(
                ROUTE_PLAYLIST,
                ROUTE_VOD_ID
            );
            expect(service.positionLoaded()).toBe(false);
            routeVodId.set(ROUTE_VOD_ID + 1);
            stale.resolve(null);
            await stalePending;
            expect(service.positionLoaded()).toBe(false);
        });

        it('drops a pending result once a row was written since the read started', async () => {
            const oldLoad = deferred<PlaybackPositionData | null>();
            getPlaybackPosition.mockReturnValueOnce(oldLoad.promise);
            const pending = service.loadPosition(ROUTE_PLAYLIST, ROUTE_VOD_ID);

            // The manual watched toggle writes and applies a row meanwhile.
            service.discardPendingPositionLoads();
            const watched = positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 5400);
            service.routePlaybackPosition.set(watched);
            service.vodPlaybackPosition.set(watched);

            oldLoad.resolve(null);
            await pending;

            expect(service.routePlaybackPosition()).toEqual(watched);
            expect(service.vodPlaybackPosition()).toEqual(watched);
        });

        it('does not publish a pending result after destruction', async () => {
            const oldLoad = deferred<PlaybackPositionData | null>();
            getPlaybackPosition.mockReturnValueOnce(oldLoad.promise);
            const pending = service.loadPosition(ROUTE_PLAYLIST, ROUTE_VOD_ID);

            TestBed.resetTestingModule();
            oldLoad.resolve(positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 120));
            await pending;

            expect(service.vodPlaybackPosition()).toBeNull();
            expect(service.routePlaybackPosition()).toBeNull();
        });

        // C145 d5 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur
        // possible ect »): a film already started showed « Reprendre » and its
        // bar a frame late, pushing its head up 26 px.
        describe('the row the catalog already holds (C145 d5)', () => {
            const started = positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 1200);

            function catalogHolds(
                state: 'idle' | 'loading' | 'ready' | 'error',
                owner: string | null = ROUTE_PLAYLIST,
                rows: PlaybackPositionData[] = [started]
            ) {
                positionsPlaylistId.set(owner);
                positionsLoadState.set(state);
                playbackPositions.set(
                    new Map(
                        rows.map((row) => [`vod_${row.contentXtreamId}`, row])
                    )
                );
            }

            it('is shown before the read lands, which keeps the last word', async () => {
                catalogHolds('ready');
                const load = deferred<PlaybackPositionData | null>();
                getPlaybackPosition.mockReturnValueOnce(load.promise);

                const pending = service.loadPosition(
                    ROUTE_PLAYLIST,
                    ROUTE_VOD_ID
                );
                expect(service.routePlaybackPosition()).toEqual(started);
                expect(service.hasPlaybackPosition()).toBe(true);
                expect(service.positionLoaded()).toBe(false);

                const later = positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 1500);
                load.resolve(later);
                await pending;
                expect(service.routePlaybackPosition()).toEqual(later);
                expect(service.positionLoaded()).toBe(true);
            });

            it('says « never started » at once when the full read holds no row', () => {
                catalogHolds('ready', ROUTE_PLAYLIST, []);
                service.routePlaybackPosition.set(
                    positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID + 1, 900)
                );
                getPlaybackPosition.mockReturnValueOnce(
                    deferred<PlaybackPositionData | null>().promise
                );

                void service.loadPosition(ROUTE_PLAYLIST, ROUTE_VOD_ID);
                expect(service.routePlaybackPosition()).toBeNull();
            });

            it.each([
                ['a read still under way', 'loading', ROUTE_PLAYLIST],
                ['a read that failed', 'error', ROUTE_PLAYLIST],
                ['another playlist’s rows', 'ready', 'playlist-2'],
            ] as const)(
                'waits for the read over %s',
                (_label, state, owner) => {
                    catalogHolds(state, owner);
                    getPlaybackPosition.mockReturnValueOnce(
                        deferred<PlaybackPositionData | null>().promise
                    );

                    void service.loadPosition(ROUTE_PLAYLIST, ROUTE_VOD_ID);
                    expect(service.routePlaybackPosition()).toBeNull();
                    expect(service.hasPlaybackPosition()).toBe(false);
                }
            );
        });

        // H26 4-R9 (window 1, 27 Nov 2026 at 11:47): opened from the home
        // page, the catalog's positions are not read for the playlist —
        // « Un bon avocat » drew without its bar, which came a frame later and
        // pushed its text column up 26 px.
        describe('the row its card’s hover read ahead (H26 4-R9)', () => {
            const started = positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 1200);
            const ahead = () => TestBed.inject(XtreamPositionsAhead);

            it('is shown before the read lands when the catalog has not read its positions; the read keeps the last word', async () => {
                ahead().keep(ROUTE_PLAYLIST, ROUTE_VOD_ID, started);
                const load = deferred<PlaybackPositionData | null>();
                getPlaybackPosition.mockReturnValueOnce(load.promise);

                const pending = service.loadPosition(
                    ROUTE_PLAYLIST,
                    ROUTE_VOD_ID
                );
                expect(service.routePlaybackPosition()).toEqual(started);
                expect(service.hasPlaybackPosition()).toBe(true);
                expect(service.positionLoaded()).toBe(false);

                const later = positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 1500);
                load.resolve(later);
                await pending;
                expect(service.routePlaybackPosition()).toEqual(later);
                expect(service.positionLoaded()).toBe(true);
            });

            it('says « never started » at once when the hover read no row', () => {
                ahead().keep(ROUTE_PLAYLIST, ROUTE_VOD_ID, null);
                service.routePlaybackPosition.set(
                    positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID + 1, 900)
                );
                getPlaybackPosition.mockReturnValueOnce(
                    deferred<PlaybackPositionData | null>().promise
                );

                void service.loadPosition(ROUTE_PLAYLIST, ROUTE_VOD_ID);
                expect(service.routePlaybackPosition()).toBeNull();
            });

            it('gives way to the catalog once its positions are read', () => {
                positionsPlaylistId.set(ROUTE_PLAYLIST);
                positionsLoadState.set('ready');
                playbackPositions.set(new Map());
                ahead().keep(ROUTE_PLAYLIST, ROUTE_VOD_ID, started);
                getPlaybackPosition.mockReturnValueOnce(
                    deferred<PlaybackPositionData | null>().promise
                );

                void service.loadPosition(ROUTE_PLAYLIST, ROUTE_VOD_ID);
                expect(service.routePlaybackPosition()).toBeNull();
            });

            it.each([
                ['another film', ROUTE_PLAYLIST, ROUTE_VOD_ID + 1, 0],
                ['another playlist', 'playlist-2', ROUTE_VOD_ID, 0],
                [
                    'a hover over a minute ago',
                    ROUTE_PLAYLIST,
                    ROUTE_VOD_ID,
                    60_001,
                ],
            ] as const)(
                'waits for the read over a row read for %s',
                (_label, playlistId, vodId, age) => {
                    ahead().keep(
                        playlistId,
                        vodId,
                        positionFor(playlistId, vodId, 1200),
                        Date.now() - age
                    );
                    getPlaybackPosition.mockReturnValueOnce(
                        deferred<PlaybackPositionData | null>().promise
                    );

                    void service.loadPosition(ROUTE_PLAYLIST, ROUTE_VOD_ID);
                    expect(service.routePlaybackPosition()).toBeNull();
                    expect(service.hasPlaybackPosition()).toBe(false);
                }
            );
        });
    });
});
