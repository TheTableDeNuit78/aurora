import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { DownloadsService } from '@iptvnator/services';
import { PcFilmsService } from '@iptvnator/services/pc-films';
import { XtreamVodDetails } from '@iptvnator/shared/interfaces';
import { PLAYER_COMING_FILM, PLAYER_DOWNLOAD } from '@iptvnator/ui/playback';
import { PlaybackDownloadPauseService } from '../account-full/playback-download-pause.service';
import { VodDetailsPlaybackService } from './vod-details-playback.service';
import { VodDetailsRouteComponent } from './vod-details-route.component';
import {
    configureVodDetailsRouteTestBed,
    createVodDetailsRouteStubs,
    resetVodDetailsRouteStubs,
    silenceRouteLogging,
} from './vod-details-route.harness';

/**
 * What the primary button and the resume point do, as opposed to what the
 * page renders. Split from the rendering spec to keep both inside the
 * repository's file-size rule.
 */
describe('VodDetailsRouteComponent — playback actions', () => {
    let fixture: ComponentFixture<VodDetailsRouteComponent>;
    let restoreLogging: (() => void) | undefined;
    const stubs = createVodDetailsRouteStubs();
    const {
        currentPlaylist,
        activeSession,
        closeSession,
        downloadsAvailable,
        getDownloadedFilePath,
        constructVodStreamUrl,
        getPlaybackPosition,
        isDownloaded,
        isDownloading,
        openDownloadHere,
        playDownload,
        routeParams,
        selectedItem,
    } = stubs;

    beforeEach(async () => {
        restoreLogging = silenceRouteLogging();
        resetVodDetailsRouteStubs(stubs);
        await configureVodDetailsRouteTestBed(stubs);

        fixture = TestBed.createComponent(VodDetailsRouteComponent);
    });

    afterEach(() => {
        restoreLogging?.();
    });

    /**
     * Stand in for a discovered source list.
     *
     * The real one comes from a worker-backed discovery the route spec cannot
     * reach, and every test here only needs "this row is the active one".
     */
    function withActiveSource(playlistId: string, contentId: number): void {
        Object.defineProperty(
            fixture.componentInstance.multiSource,
            'sources',
            {
                configurable: true,
                value: () => [
                    {
                        id: `${playlistId}:xtream:${contentId}`,
                        playlistId,
                        playlistName: 'Portal One',
                        portalType: 'xtream',
                        contentId,
                        rawTitle: 'Example',
                        matchConfidence: 'exact',
                        year: null,
                        isActive: true,
                        isPinned: false,
                        isTried: true,
                        probe: { status: 'idle' },
                    },
                ],
            }
        );
    }

    // « Sur la télé » (EN PAUSE) still reads the session matched to the film.
    it('matches an MPV session of a copy in its own playlist, for « Sur la télé »', () => {
        currentPlaylist.set({ id: 'playlist-1' });
        const playback = fixture.debugElement.injector.get(
            VodDetailsPlaybackService
        );

        // A pinned copy can now live in the route's OWN playlist. Comparing
        // playlists alone would call this "the route source", and the page
        // would disown the session matched to it.
        withActiveSource('playlist-1', 4242);
        activeSession.set({
            player: 'mpv',
            status: 'playing',
            contentInfo: {
                playlistId: 'playlist-1',
                contentXtreamId: 4242,
                contentType: 'vod',
            },
        });

        expect(playback.matchedExternalPlayback()).not.toBeNull();
    });

    it('drops the carried position when Restart starts from the beginning', async () => {
        currentPlaylist.set({ id: 'playlist-1' });
        const component = fixture.componentInstance;
        const reported = jest.spyOn(component.multiSource, 'reportPosition');

        await component.playVod({
            movie_data: {
                stream_id: 650020,
                name: 'Example',
                container_extension: 'mkv',
            },
        } as never);

        // The controller still holds whatever this page was seeded with, and
        // a failure before the first timeupdate would resolve the next source
        // back at it instead of honouring the restart.
        expect(reported).toHaveBeenCalledWith(0);
    });

    // 3R-LECTEURS-HTML5-SEUL-F5 (Hugo, 3 Dec 2026 at 14:18: « garde HTML5
    // seul, par défaut, et supprime les autres »): an MPV session left
    // running (from before the update) is neither closed nor waited for.
    it('plays the film in the app beside an MPV session, which it leaves alone', async () => {
        currentPlaylist.set({ id: 'playlist-1' });
        activeSession.set({
            id: 'previous-session',
            player: 'mpv',
            status: 'playing',
            title: 'Previous source',
            streamUrl: 'https://example.com/previous.mkv',
            startedAt: '2026-08-08T00:00:00.000Z',
            updatedAt: '2026-08-08T00:00:00.000Z',
            canClose: true,
            contentInfo: {
                playlistId: 'playlist-1',
                contentXtreamId: 650020,
                contentType: 'vod',
            },
        });
        const component = fixture.componentInstance;
        const playback = fixture.debugElement.injector.get(
            VodDetailsPlaybackService
        );
        const markRouteSourceActive = jest.spyOn(
            component.multiSource,
            'markRouteSourceActive'
        );
        const beginPlayback = jest.spyOn(component['msUi'], 'beginPlayback');

        await component.playVod({
            movie_data: {
                stream_id: 650020,
                name: 'Example',
                container_extension: 'mkv',
            },
        } as never);

        expect(closeSession).not.toHaveBeenCalled();
        expect(playback.inlinePlayback()?.streamUrl).toBe(
            'http://example.com/movie/650020.mp4'
        );
        expect(markRouteSourceActive).toHaveBeenCalled();
        expect(beginPlayback).toHaveBeenCalled();
    });

    // The primary button no longer reads « Arrêter » nor « Ouverture dans
    // MPV… »: a downloaded film plays its file whatever MPV is doing.
    it.each(['launching', 'playing'] as const)(
        'plays the downloaded file beside an MPV session %s, with or without a provider item',
        async (status) => {
            currentPlaylist.set({ id: 'playlist-1' });
            downloadsAvailable.set(true);
            isDownloaded.mockReturnValue(true);
            getDownloadedFilePath.mockReturnValue('/downloads/example.mp4');
            activeSession.set({
                player: 'mpv',
                status,
                contentInfo: {
                    playlistId: 'playlist-1',
                    contentXtreamId: 650020,
                    contentType: 'vod',
                },
            });
            const component = fixture.componentInstance;

            await component.onPrimaryAction({} as XtreamVodDetails);
            await component.onPrimaryAction(null);

            expect(playDownload).toHaveBeenCalledTimes(2);
            expect(playDownload).toHaveBeenCalledWith('/downloads/example.mp4');
            expect(closeSession).not.toHaveBeenCalled();
        }
    );

    it('plays a completed download before provider resume or pin resolution', async () => {
        currentPlaylist.set({ id: 'playlist-1' });
        downloadsAvailable.set(true);
        isDownloaded.mockReturnValue(true);
        getDownloadedFilePath.mockReturnValue('/downloads/example.mp4');
        const component = fixture.componentInstance;
        const playback = fixture.debugElement.injector.get(
            VodDetailsPlaybackService
        );
        playback.routePlaybackPosition.set({
            playlistId: 'playlist-1',
            contentXtreamId: 650020,
            contentType: 'vod',
            positionSeconds: 120,
            durationSeconds: 7744,
        });
        const playPinned = jest.spyOn(
            component.multiSource,
            'playPinnedSource'
        );

        await component.onPrimaryAction({
            movie_data: {
                stream_id: 650020,
                name: 'Example',
                container_extension: 'mp4',
            },
        } as never);

        expect(playDownload).toHaveBeenCalledWith('/downloads/example.mp4');
        expect(playPinned).not.toHaveBeenCalled();
    });

    // Idea 130: « Lire localement » plays in the sheet's own player, as the
    // provider's copy would; the system's keeps the formats it does not read
    // (the case above).
    describe('the downloaded copy in the app’s own player', () => {
        const FILE = '/downloads/example.mp4';
        const LOCAL =
            'http://127.0.0.1:50000/film/AAAAAAAAAAAAAAAAAAAAAAAA/film.mp4';
        const film = {
            movie_data: {
                stream_id: 650020,
                name: 'Example',
                container_extension: 'mp4',
            },
        } as never;

        function downloaded(
            answer: Promise<object> = Promise.resolve({
                success: true,
                url: LOCAL,
            })
        ) {
            currentPlaylist.set({ id: 'playlist-1' });
            downloadsAvailable.set(true);
            isDownloaded.mockReturnValue(true);
            getDownloadedFilePath.mockReturnValue(FILE);
            openDownloadHere.mockReturnValueOnce(answer);
            const component = fixture.componentInstance;
            const playback = fixture.debugElement.injector.get(
                VodDetailsPlaybackService
            );
            playback.routePlaybackPosition.set({
                playlistId: 'playlist-1',
                contentXtreamId: 650020,
                contentType: 'vod',
                positionSeconds: 120,
                durationSeconds: 7744,
            });
            return { component, playback };
        }

        it('goes on where it was left, asks nothing of the provider, and leaves every source to try', async () => {
            const { component, playback } = downloaded();
            const noSource = jest.spyOn(
                component.multiSource,
                'markLocalCopyActive'
            );

            await component.onPrimaryAction(film);

            expect(playback.inlinePlayback()).toEqual(
                expect.objectContaining({
                    localFile: FILE,
                    streamUrl: LOCAL,
                    startTime: 120,
                    contentInfo: {
                        playlistId: 'playlist-1',
                        contentXtreamId: 650020,
                        contentType: 'vod',
                    },
                })
            );
            expect(noSource).toHaveBeenCalledTimes(1);
            expect(constructVodStreamUrl).not.toHaveBeenCalled();
            expect(playDownload).not.toHaveBeenCalled();
        });

        it('« Recommencer » plays the same file from its start', async () => {
            const { component, playback } = downloaded();

            await component.restartVod(film);

            expect(playback.inlinePlayback()?.streamUrl).toBe(LOCAL);
            expect(playback.inlinePlayback()?.startTime).toBeUndefined();
        });

        it('opens nothing for a film the page has left meanwhile', async () => {
            let open!: (answer: object) => void;
            const { component, playback } = downloaded(
                new Promise((resolve) => (open = resolve))
            );
            const started = component.onPrimaryAction(film);
            routeParams.next({ vodId: '650021', categoryId: '235' });
            open({ success: true, url: LOCAL });
            await started;

            expect(playback.inlinePlayback()).toBeNull();
            expect(playDownload).not.toHaveBeenCalled();
        });

        // Idea 131: the same film while the rest of it downloads.
        describe('still downloading', () => {
            function arriving(share: number, answer?: Promise<object>) {
                const row = {
                    id: 42,
                    bytesDownloaded: share * 1000,
                    filePath: FILE,
                    status: 'downloading',
                    totalBytes: 1000,
                };
                const rows = signal([row]);
                Object.assign(TestBed.inject(DownloadsService), {
                    downloads: rows,
                    getDownloadByContent: () => row,
                });
                const opened = downloaded(answer);
                isDownloaded.mockReturnValue(false);
                getDownloadedFilePath.mockReturnValue(undefined);
                isDownloading.mockReturnValue(true);
                return { ...opened, rows };
            }

            it('« Lecture » goes on from the disk, and asks nothing of the provider', async () => {
                const { component, playback, rows } = arriving(0.5);

                await component.onPrimaryAction(film);

                expect(openDownloadHere).toHaveBeenCalledWith(FILE);
                expect(playback.inlinePlayback()).toEqual(
                    expect.objectContaining({
                        localFile: FILE,
                        startTime: 120,
                        streamUrl: LOCAL,
                    })
                );
                expect(constructVodStreamUrl).not.toHaveBeenCalled();
                // What the bar shows, and what a wait says.
                const { rest } =
                    fixture.debugElement.injector.get(PLAYER_COMING_FILM);
                expect(rest()).toEqual({ arrived: 0.5, stopped: false });
                rows.update(([row]) => [{ ...row, status: 'failed' }]);
                expect(rest()).toEqual({ arrived: 0.5, stopped: true });
            });

            it('says « Ouverture… » while its end is asked for, and starts once', async () => {
                let open!: (answer: object) => void;
                const { component, playback, rows } = arriving(
                    0.5,
                    new Promise((resolve) => (open = resolve))
                );
                selectedItem.set({
                    ...(film as XtreamVodDetails),
                    info: { name: 'Example' },
                } as XtreamVodDetails);
                const primary = () => {
                    fixture.detectChanges();
                    return fixture.nativeElement.querySelector(
                        '[data-testid="vod-primary-action"]'
                    ) as HTMLButtonElement;
                };
                expect(primary().disabled).toBe(false);

                const started = component.onPrimaryAction(film);
                expect(primary().textContent).toContain('XTREAM.PLAY_OPENING');
                expect(primary().disabled).toBe(true);
                // « Vu » and « Recommencer » wait too.
                expect(playback.playbackStartPending()).toBe(true);

                open({ success: true, url: LOCAL });
                await started;
                expect(component.opening()).toBe(false);
                expect(playback.playbackStartPending()).toBe(false);
                expect(playback.inlinePlayback()?.streamUrl).toBe(LOCAL);

                // Whole on the disk, it opens in a few ms: nothing to say.
                isDownloaded.mockReturnValue(true);
                getDownloadedFilePath.mockReturnValue(FILE);
                rows.update((all) => [...all]);
                openDownloadHere.mockReturnValueOnce(new Promise(() => null));
                void component.playFromLocal(film);
                expect(playback.playbackStartPending()).toBe(true);
                expect(component.opening()).toBe(false);
            });

            it('the provider serves where it was left when that is not there yet, the disk its start', async () => {
                const { component, playback } = arriving(0.03);

                await component.onPrimaryAction(film);
                expect(openDownloadHere).not.toHaveBeenCalled();
                expect(playback.inlinePlayback()?.streamUrl).toBe(
                    'http://example.com/movie/650020.mp4'
                );

                await component.restartVod(film);
                expect(playback.inlinePlayback()?.streamUrl).toBe(LOCAL);
                expect(playback.inlinePlayback()?.startTime).toBeUndefined();
            });

            it('another copy pinned by hand stays the one « Lecture » plays', async () => {
                const { component } = arriving(0.5);
                Object.defineProperty(
                    component['msUi'],
                    'primaryIsPinnedCopy',
                    {
                        value: () => true,
                    }
                );
                const pinned = jest
                    .spyOn(component.multiSource, 'playPinnedSource')
                    .mockResolvedValue('played');

                await component.onPrimaryAction(film);
                await component.restartVod(film);

                expect(pinned).toHaveBeenCalledTimes(2);
                expect(openDownloadHere).not.toHaveBeenCalled();
            });
        });

        // Idea 137: the phone has no disk of its own, it plays its PC's.
        it('on the phone, says it is on its PC and plays it from there, the provider’s once it is gone', async () => {
            const { component, playback } = downloaded();
            const left = playback.routePlaybackPosition();
            downloadsAvailable.set(false);
            isDownloaded.mockReturnValue(false);
            getDownloadedFilePath.mockReturnValue(undefined);
            selectedItem.set({
                ...(film as XtreamVodDetails),
                info: { name: 'Example' },
            } as XtreamVodDetails);
            const pcFilms = TestBed.inject(PcFilmsService);
            const chip = () => {
                fixture.detectChanges();
                return fixture.nativeElement.querySelector(
                    '[data-test-id="detail-on-pc"]'
                );
            };
            const onPc = {
                id: 17,
                playlistId: 'playlist-2',
                contentType: 'vod' as const,
                xtreamId: 650020,
                categoryId: 235,
                title: 'Example',
            };
            // The same number at another account is another film.
            pcFilms['list'].set([onPc]);
            expect(chip()).toBeNull();
            const here = { ...onPc, playlistId: 'playlist-1' };
            pcFilms['list'].set([here]);
            expect(chip()).not.toBeNull();
            // Drawn, the sheet read its position again: this bench has none.
            await fixture.whenStable();
            playback.routePlaybackPosition.set(left);
            const copy = {
                localFile: 'pc:17',
                streamUrl:
                    'http://192.168.1.20:4334/api/v1/aurora/pc-films/stream/AAAAAAAAAAAAAAAAAAAAAAAA/film.mp4',
            };
            const open = jest
                .spyOn(pcFilms, 'open')
                .mockResolvedValueOnce(copy)
                .mockResolvedValue(null);

            await component.onPrimaryAction(film);
            expect(open).toHaveBeenCalledWith(here);
            expect(playback.inlinePlayback()).toEqual(
                expect.objectContaining({ ...copy, startTime: 120 })
            );
            expect(constructVodStreamUrl).not.toHaveBeenCalled();

            await component.restartVod(film);
            expect(open).toHaveBeenCalledTimes(2);
            expect(playback.inlinePlayback()?.streamUrl).toBe(
                'http://example.com/movie/650020.mp4'
            );
            expect(playback.inlinePlayback()?.localFile).toBeUndefined();
            expect(openDownloadHere).not.toHaveBeenCalled();
        });

        it('without its detail (no internet), its offline sheet plays it', async () => {
            const { component } = downloaded();
            TestBed.inject(DownloadsService).getDownloadByContent = () =>
                ({ id: 42 }) as never;
            const navigate = jest
                .spyOn(TestBed.inject(Router), 'navigate')
                .mockResolvedValue(true);

            await component.onPrimaryAction(null);

            expect(navigate).toHaveBeenCalledWith(
                ['/workspace', 'downloads', '42'],
                { state: expect.objectContaining({ playOnArrival: true }) }
            );
            expect(playDownload).not.toHaveBeenCalled();
        });
    });

    // A reset still writing holds every start (the menu's « Remettre à
    // zéro »): one made meanwhile would resume from the row being cleared.
    it('guards Restart and provider actions while a reset still writes', async () => {
        currentPlaylist.set({ id: 'playlist-1' });
        const component = fixture.componentInstance;
        const playback = fixture.debugElement.injector.get(
            VodDetailsPlaybackService
        );
        const playPinned = jest.spyOn(
            component.multiSource,
            'playPinnedSource'
        );
        const item = {
            movie_data: {
                stream_id: 650020,
                name: 'Example',
                container_extension: 'mp4',
            },
        } as never;

        playback.pendingResets.set([
            { playlistId: 'playlist-1', contentId: 650020 },
        ]);
        expect(component.startBlocked()).toBe(true);
        await component.restartVod(item);
        await component.playFromProviderSource(item);

        expect(playPinned).not.toHaveBeenCalled();
        expect(playback.inlinePlayback()).toBeNull();

        playback.pendingResets.set([]);
        expect(component.startBlocked()).toBe(false);
        await component.playFromProviderSource(item);
        expect(playPinned).toHaveBeenCalledTimes(1);
        expect(playback.inlinePlayback()).not.toBeNull();
    });

    it('lets the provider secondary start beside an MPV launch of the film', async () => {
        currentPlaylist.set({ id: 'playlist-1' });
        activeSession.set({
            player: 'mpv',
            status: 'launching',
            contentInfo: {
                playlistId: 'playlist-1',
                contentXtreamId: 650020,
                contentType: 'vod',
            },
        });
        const component = fixture.componentInstance;
        const playPinned = jest.spyOn(
            component.multiSource,
            'playPinnedSource'
        );

        await component.playFromProviderSource({
            movie_data: {
                stream_id: 650020,
                name: 'Example',
                container_extension: 'mp4',
            },
        } as never);

        expect(playPinned).toHaveBeenCalledTimes(1);
    });

    it('feeds the stored position to the source controller while no player shows', () => {
        const component = fixture.componentInstance;
        const playback = fixture.debugElement.injector.get(
            VodDetailsPlaybackService
        );
        const reported = jest.spyOn(component.multiSource, 'reportPosition');

        // Without a player on screen there is no timeupdate: the stored
        // position is the only timecode a source switch can start from.
        // Treating it as a one-shot seed would freeze the resume point and
        // rewind a later switch.
        playback.vodPlaybackPosition.set({
            playlistId: 'playlist-1',
            contentXtreamId: 650020,
            contentType: 'vod',
            positionSeconds: 120,
            durationSeconds: 7744,
        });
        fixture.detectChanges();
        expect(reported).toHaveBeenLastCalledWith(120);

        playback.vodPlaybackPosition.set({
            playlistId: 'playlist-1',
            contentXtreamId: 650020,
            contentType: 'vod',
            positionSeconds: 3600,
            durationSeconds: 7744,
        });
        fixture.detectChanges();
        expect(reported).toHaveBeenLastCalledWith(3600);
    });

    it('holds the resume point until the engine has seeked to it', () => {
        const component = fixture.componentInstance;
        const playback = fixture.debugElement.injector.get(
            VodDetailsPlaybackService
        );
        playback.inlinePlayback.set({
            streamUrl: 'http://example.com/movie/650020.mp4',
            title: 'City of McFarland',
            startTime: 2538,
            contentInfo: {
                playlistId: 'playlist-1',
                contentXtreamId: 650020,
                contentType: 'vod',
            },
        });
        const reported = jest.spyOn(component.multiSource, 'reportPosition');

        // A resuming engine emits timeupdates at ~0 on its way to 2538. That
        // is not where the film is, and multi-source must not switch or fail
        // over back to the beginning because of it.
        component.handleInlineTimeUpdate({ currentTime: 0.2, duration: 7744 });
        expect(reported).toHaveBeenLastCalledWith(2538);

        component.handleInlineTimeUpdate({ currentTime: 2540, duration: 7744 });
        expect(reported).toHaveBeenLastCalledWith(2540);

        // One-shot latch, not a filter: a deliberate seek backwards counts.
        component.handleInlineTimeUpdate({ currentTime: 12, duration: 7744 });
        expect(reported).toHaveBeenLastCalledWith(12);
    });

    it('drops the previous movie’s resume point on a reused route', () => {
        currentPlaylist.set({ id: 'playlist-1' });
        const playback = fixture.debugElement.injector.get(
            VodDetailsPlaybackService
        );
        fixture.detectChanges();
        playback.routePlaybackPosition.set({
            playlistId: 'playlist-1',
            contentXtreamId: 650020,
            contentType: 'vod',
            positionSeconds: 2538,
            durationSeconds: 7744,
        });

        // The Similar rail reuses this component. Until the new lookup lands
        // the button would offer the PREVIOUS movie's "Resume 42:18" — and
        // start the new stream there.
        currentPlaylist.set({ id: 'playlist-2' });
        fixture.detectChanges();

        expect(playback.routePlaybackPosition()).toBeNull();
        expect(playback.hasPlaybackPosition()).toBe(false);
    });

    // Hugo, 18 nov. 2026 : leaving a film inside the 15s throttle lost where
    // it was left — opening a Similar film from the playing page too.
    it('writes where the playing movie was left when a reused route opens another', () => {
        currentPlaylist.set({ id: 'playlist-1' });
        fixture.detectChanges();
        const playback = fixture.debugElement.injector.get(
            VodDetailsPlaybackService
        );
        playback.inlinePlayback.set({
            streamUrl: 'http://example.com/movie/650020.mp4',
            title: 'City of McFarland',
            contentInfo: {
                playlistId: 'playlist-1',
                contentXtreamId: 650020,
                contentType: 'vod',
            },
        });
        const component = fixture.componentInstance;
        component.handleInlineTimeUpdate({ currentTime: 100, duration: 7744 });
        component.handleInlineTimeUpdate({ currentTime: 103, duration: 7744 });

        routeParams.next({ vodId: '650021', categoryId: '235' });
        fixture.detectChanges();

        expect(playback.inlinePlayback()).toBeNull();
        expect(stubs.savePlaybackPosition).toHaveBeenLastCalledWith(
            'playlist-1',
            expect.objectContaining({
                contentXtreamId: 650020,
                positionSeconds: 103,
            })
        );
    });

    it('does not expose a stale movie after a reused route changes identity', async () => {
        currentPlaylist.set({ id: 'playlist-1' });
        selectedItem.set({
            info: { name: 'Movie A', description: 'Movie A details' },
            movie_data: {
                stream_id: 650020,
                name: 'Movie A',
                container_extension: 'mp4',
            },
        } as XtreamVodDetails);
        fixture.detectChanges();

        expect(fixture.componentInstance.selectedVodInfo()?.name).toBe(
            'Movie A'
        );

        // The router reuses the detail component. The B request can fail,
        // leaving the store's last successful selection (A) in place while
        // route/download state has already switched to B.
        downloadsAvailable.set(true);
        isDownloaded.mockImplementation((vodId: number) => vodId === 650021);
        routeParams.next({ vodId: '650021', categoryId: '235' });
        stubs.detailsError.set('Movie B unavailable');
        fixture.detectChanges();
        await fixture.whenStable();

        expect(fixture.componentInstance.selectedVodId()).toBe(650021);
        expect(fixture.componentInstance.isDownloaded()).toBe(true);
        expect(fixture.componentInstance.selectedItem()).toBeNull();
        expect(fixture.componentInstance.selectedVodInfo()).toBeNull();
        expect(fixture.componentInstance.playableVodItem()).toBeNull();
        const host = fixture.nativeElement as HTMLElement;
        expect(host.textContent).not.toContain('Movie A');
        // The page says Aurora's sentence, never the engine's message.
        expect(host.textContent).toContain('PORTALS.DETAIL.LOAD_FAILED');
        expect(host.textContent).not.toContain('Movie B unavailable');
        expect(host.textContent).not.toContain('DOWNLOADS.OFFLINE');
        expect(host.textContent).not.toContain('DOWNLOADS.PLAY_LOCAL');
        expect(host.textContent).not.toContain(
            'PORTALS.MULTI_SOURCE.PLAY_FROM_SOURCE'
        );
        expect(host.querySelector('button.play-btn')).toBeNull();

        await fixture.componentInstance.playFromProviderSource(
            fixture.componentInstance.playableVodItem()
        );

        selectedItem.set({
            info: { name: 'Movie B', description: 'Movie B details' },
            movie_data: {
                stream_id: 650021,
                name: 'Movie B',
                container_extension: 'mkv',
            },
        } as XtreamVodDetails);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(fixture.componentInstance.selectedVodInfo()?.name).toBe(
            'Movie B'
        );
        expect(host.textContent).toContain('Movie B');
        expect(host.textContent).toContain('DOWNLOADS.OFFLINE');
        expect(host.textContent).toContain('DOWNLOADS.PLAY_LOCAL');
        // The download slot shows the done-state icon button once playable
        // details arrive; provider playback now lives in the sources popover.
        expect(
            host.querySelector('[data-testid="vod-download-done"]')
        ).not.toBeNull();
    });

    it('downloads the route movie with the metadata precedence rendered on screen', async () => {
        currentPlaylist.set({ id: 'playlist-1' });
        fixture.detectChanges();

        await fixture.componentInstance.downloadVod({
            info: {
                name: 'Metadata Movie',
                description: 'Rendered description wins',
                plot: 'Lower-priority plot',
                movie_image:
                    'https://images.example.test/posters/metadata-movie.jpg',
                backdrop_path: [
                    'https://images.example.test/backdrops/metadata-movie.jpg',
                ],
                releasedate: '2025-03-14',
                duration_secs: 7200,
                genre: 'Drama, Mystery',
                rating: '9.9',
                rating_imdb: '7.3',
                status: 'Released',
                tmdb_id: 12345,
                actors: 'Ada Actor, Bea Actor',
                director: 'Dana Director',
                tmdb_cast: [],
                tmdb_directors: [],
            },
            // A DIFFERENT id in the payload: the route's id must win.
            movie_data: {
                stream_id: 111,
                name: 'Example',
                container_extension: 'mp4',
                category_id: '235',
            },
        } as never);

        // The id comes from the route params SIGNAL, not `snapshot.params`:
        // the router reuses this component for detail-to-detail navigation
        // (the Similar rail), and the snapshot still names the film the user
        // came from — so the download would fetch the wrong movie.
        expect(stubs.startDownload).toHaveBeenCalledWith(
            expect.objectContaining({
                headers: expect.objectContaining({
                    userAgent: 'VLC/3.0.18 LibVLC/3.0.18',
                }),
                playlistId: 'playlist-1',
                xtreamId: 650020,
                metadataSnapshot: expect.objectContaining({
                    version: 1,
                    language: 'en',
                    mediaKind: 'movie',
                    title: 'Metadata Movie',
                    plot: 'Rendered description wins',
                    posterUrl:
                        'https://images.example.test/posters/metadata-movie.jpg',
                    backdropUrl:
                        'https://images.example.test/backdrops/metadata-movie.jpg',
                    providerCategoryId: '235',
                    tmdbId: 12345,
                    genres: ['Drama', 'Mystery'],
                    rating: 7.3,
                    cast: [{ name: 'Ada Actor' }, { name: 'Bea Actor' }],
                    creators: [{ name: 'Dana Director' }],
                }),
            })
        );
    });

    // Idea 146: without leaving the film.
    it('gives its player « Télécharger »: asks once, then says where the film is', async () => {
        const row = signal<object | undefined>(undefined);
        const resumeDownload = jest.fn();
        const resuming = signal(false);
        const rows = signal<object[]>([]);
        Object.assign(TestBed.inject(DownloadsService), {
            downloads: rows,
            getDownloadByContent: () => row(),
            getProgressPercent: () => 40,
            isResuming: () => resuming(),
            resumeDownload,
        });
        const held = jest
            .spyOn(
                TestBed.inject(PlaybackDownloadPauseService),
                'pausedForPlayback'
            )
            .mockReturnValue(true);
        const keep = fixture.debugElement.injector.get(PLAYER_DOWNLOAD);
        const at = (status: string, totalBytes = 0) => {
            row.set({ id: 42, status, totalBytes });
            return [keep.state(), keep.percent()];
        };
        currentPlaylist.set({ id: 'playlist-1' });
        selectedItem.set({
            movie_data: {
                stream_id: 650020,
                name: 'Example',
                container_extension: 'mp4',
            },
        } as XtreamVodDetails);
        // On the phone: the PC's downloads are not its own.
        expect(keep.state()).toBeNull();
        downloadsAvailable.set(true);
        expect(keep.state()).toBe('none');

        let answer!: (value: object) => void;
        stubs.startDownload.mockReturnValueOnce(
            new Promise((resolve) => (answer = resolve))
        );
        keep.press();
        expect(keep.state()).toBe('waiting');
        keep.press();
        answer({ success: true });
        await new Promise((resolve) => setTimeout(resolve));
        expect(stubs.startDownload.mock.calls).toEqual([
            [expect.objectContaining({ xtreamId: 650020 })],
        ]);
        expect(stubs.snackBarOpen).toHaveBeenCalledTimes(1);

        expect(at('queued')).toEqual(['waiting', null]);
        expect(at('downloading')).toEqual(['coming', null]);
        expect(at('downloading', 1000)).toEqual(['coming', 40]);
        // Paused for the film that plays, it starts again on its own; by
        // hand, a press goes on with it.
        expect(at('paused')[0]).toBe('waiting');
        held.mockReturnValue(false);
        expect(at('paused')[0]).toBe('paused');
        keep.press();
        expect(resumeDownload.mock.calls).toEqual([[42]]);
        resuming.set(true);
        expect(keep.state()).toBe('waiting');
        // It failed: asked for again.
        expect(at('failed')[0]).toBe('none');

        isDownloaded.mockReturnValue(true);
        rows.set([]);
        expect(at('completed')[0]).toBe('done');
        keep.press();
        expect(stubs.startDownload).toHaveBeenCalledTimes(1);

        window.history.replaceState(
            { detailPresentation: 'provider-only' },
            ''
        );
        routeParams.next({ vodId: '650020', categoryId: '235' });
        const providerOnly = keep.state();
        window.history.replaceState({}, '');
        expect(providerOnly).toBeNull();
    });

    it('replaces an alternative’s timecode when Resume starts the route copy', async () => {
        currentPlaylist.set({ id: 'playlist-1' });
        const component = fixture.componentInstance;
        const playback = fixture.debugElement.injector.get(
            VodDetailsPlaybackService
        );
        withActiveSource('playlist-1', 650020);
        playback.routePlaybackPosition.set({
            playlistId: 'playlist-1',
            contentXtreamId: 650020,
            contentType: 'vod',
            positionSeconds: 120,
            durationSeconds: 7744,
        });
        const reported = jest.spyOn(component.multiSource, 'reportPosition');

        // An alternative left its own timecode in the controller. Resuming the
        // ROUTE copy has to overwrite it, or a failure before the first
        // timeupdate resolves the next source at a position from another copy.
        component.multiSource.reportPosition(4200);
        await component.resumeVod({
            movie_data: {
                stream_id: 650020,
                name: 'Example',
                container_extension: 'mp4',
            },
        } as never);

        expect(reported).toHaveBeenLastCalledWith(120);
    });

    it('does not start the route source when a newer action owns the screen', async () => {
        currentPlaylist.set({ id: 'playlist-1' });
        const component = fixture.componentInstance;
        withActiveSource('playlist-1', 650020);
        // Double-clicking Play while the pin is resolving: the second click
        // supersedes the first, and the first must not conclude "no usable
        // pin" and start the route source over what the second just began.
        jest.spyOn(component.multiSource, 'playPinnedSource').mockResolvedValue(
            'superseded'
        );
        const reported = jest.spyOn(component.multiSource, 'reportPosition');

        await component.onPrimaryAction({
            movie_data: {
                stream_id: 650020,
                name: 'Example',
                container_extension: 'mp4',
            },
        } as never);

        expect(reported).not.toHaveBeenCalled();
    });

    it('takes the route wrappers when the primary button falls through', async () => {
        currentPlaylist.set({ id: 'playlist-1' });
        const component = fixture.componentInstance;
        withActiveSource('playlist-1', 650020);
        jest.spyOn(component.multiSource, 'playPinnedSource').mockResolvedValue(
            'unavailable'
        );
        const reported = jest.spyOn(component.multiSource, 'reportPosition');

        // Reaching the service directly would skip the bookkeeping a route
        // start needs — the controller would keep an alternative's timecode.
        await component.onPrimaryAction({
            movie_data: {
                stream_id: 650020,
                name: 'Example',
                container_extension: 'mp4',
            },
        } as never);

        expect(reported).toHaveBeenCalledWith(0);
    });

    it('offers no resume point for a pinned copy watched through', async () => {
        const component = fixture.componentInstance;
        const resumeSecondsFor = component['msUi'].resumeSecondsFor;

        getPlaybackPosition.mockResolvedValue({
            playlistId: 'playlist-2',
            contentXtreamId: 991,
            contentType: 'vod',
            positionSeconds: 6900,
            durationSeconds: 7200,
        });

        // The button reads Play at 95%, so the start must mean zero — not a
        // seek back to where the film ended.
        await expect(
            resumeSecondsFor({
                playlistId: 'playlist-2',
                contentId: 991,
            } as never)
        ).resolves.toBeNull();
    });

    it('still resumes a pinned copy left mid-film', async () => {
        const component = fixture.componentInstance;

        getPlaybackPosition.mockResolvedValue({
            playlistId: 'playlist-2',
            contentXtreamId: 991,
            contentType: 'vod',
            positionSeconds: 2538,
            durationSeconds: 7200,
        });

        await expect(
            component['msUi'].resumeSecondsFor({
                playlistId: 'playlist-2',
                contentId: 991,
            } as never)
        ).resolves.toBe(2538);
    });

    it('restarts the pinned copy, not the route copy', async () => {
        currentPlaylist.set({ id: 'playlist-1' });
        const component = fixture.componentInstance;
        withActiveSource('playlist-1', 650020);
        // Resume honours the pin, so the Restart beside it must too —
        // otherwise the button quietly switches the user's playlist.
        Object.defineProperty(component['msUi'], 'primaryIsPinnedCopy', {
            configurable: true,
            value: () => true,
        });
        const pinnedPlay = jest
            .spyOn(component.multiSource, 'playPinnedSource')
            .mockResolvedValue('played');

        await component.restartVod({
            movie_data: {
                stream_id: 650020,
                name: 'Example',
                container_extension: 'mp4',
            },
        } as never);

        expect(pinnedPlay).toHaveBeenCalled();
        // Restart means zero, whichever copy it starts — including the
        // pinned copy that is playing right now.
        const [resumeFor, options] = pinnedPlay.mock.calls[0];
        await expect(resumeFor?.({} as never)).resolves.toBe(0);
        expect(options).toEqual({ replacePlaying: true });
    });

    describe('3R-LECTEUR-TITRE-ANGLAIS — the player says the sheet’s name', () => {
        // Seen in the exe on 5 Dec 2026: Films and the sheet read « L'Homme à
        // la Hotte », the player « The Man with the Bag » (the detail's name).
        const hotte = (info: Record<string, unknown>) =>
            ({
                info: { releasedate: '2026-11-20', ...info },
                movie_data: {
                    stream_id: 650020,
                    name: "FR - L'Homme à la Hotte (2026)",
                    container_extension: 'mkv',
                    category_id: '235',
                },
            }) as unknown as XtreamVodDetails;
        const h1 = () =>
            (fixture.nativeElement as HTMLElement)
                .querySelector('app-content-hero h1')
                ?.textContent?.replace(/\s+/g, ' ')
                .trim();

        function start(item: XtreamVodDetails): VodDetailsPlaybackService {
            currentPlaylist.set({ id: 'playlist-1' });
            selectedItem.set(item);
            fixture.detectChanges();
            return fixture.debugElement.injector.get(VodDetailsPlaybackService);
        }

        it('titles the film with the list’s name when the detail names another title', async () => {
            const item = hotte({ name: 'The Man with the Bag' });
            const playback = start(item);

            await fixture.componentInstance.playVod(item);

            expect(h1()).toContain("L'Homme à la Hotte");
            expect(h1()).not.toContain('The Man with the Bag');
            expect(playback.inlinePlayback()?.title).toBe("L'Homme à la Hotte");
        });

        it('titles the film with TMDB’s name once the sheet shows it, on resume too', async () => {
            const item = hotte({
                name: "L'Homme à la Hotte",
                tmdb_title: 'Le Bonhomme à la hotte',
            });
            const playback = start(item);

            await fixture.componentInstance.resumeVod(item);

            expect(h1()).toContain('Le Bonhomme à la hotte');
            expect(playback.inlinePlayback()?.title).toBe(
                'Le Bonhomme à la hotte'
            );
        });

        it('keeps the sheet’s name when another copy of the film plays', async () => {
            const playback = start(hotte({ name: 'The Man with the Bag' }));

            await playback.startResolvedPlayback({
                streamUrl: 'http://other.example/movie/9.mkv',
                title: 'EN - The Man with the Bag (2026)',
                contentInfo: {
                    playlistId: 'playlist-2',
                    contentXtreamId: 9,
                    contentType: 'vod',
                },
            });

            expect(playback.inlinePlayback()?.title).toBe("L'Homme à la Hotte");
            expect(playback.inlinePlayback()?.streamUrl).toBe(
                'http://other.example/movie/9.mkv'
            );
        });
    });
});
