import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
} from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { PlaybackPositionRuntimeBridgeService } from '@iptvnator/services';
import { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import type { PlayerContentInfo } from '@iptvnator/shared/interfaces';
import {
    FilmAhead,
    MiniPlayerService,
    PlayingAnywhereService,
    PlayingStreamsService,
} from '@iptvnator/ui/playback';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
import { VodDetailsPlaybackService } from './vod-details-playback.service';
import type { VodResetTarget } from './vod-details-reset-target';

/**
 * Which start of the film still plays once it may: the film only plays in
 * the app's own (HTML5) player (3R-LECTEURS-HTML5-SEUL-F5). « Compte plein »
 * can ask before a start goes; a newer start, or the page moving on, wins
 * over it meanwhile. Split from the position/ownership spec to keep both
 * inside the file-size rule.
 */
describe('VodDetailsPlaybackService — the start handoff', () => {
    const ROUTE_PLAYLIST = 'playlist-1';
    const ROUTE_VOD_ID = 650020;
    const ROUTE_STREAM = 'https://example.com/route.mkv';

    let service: VodDetailsPlaybackService;
    const addRecentItem = jest.fn();
    const activeSession = signal<unknown>(null);
    const closeSession = jest.fn().mockResolvedValue(undefined);
    /** « Compte plein »: `true` — this app reads from the account, no question. */
    const beforeStart = jest.fn();
    /** The film asked before its player is drawn (`FilmAhead`). */
    const startFilm = jest.fn<
        Promise<void> | void,
        Parameters<FilmAhead['start']>
    >();
    const activeSource = signal<PlayerContentInfo | null>(null);
    const currentPlaylist = signal({ id: ROUTE_PLAYLIST });
    const routeVodId = signal(ROUTE_VOD_ID);

    /** « Compte plein » holds the next start until the test answers. */
    function heldByAccountFull(): (go: boolean) => void {
        let answer!: (go: boolean) => void;
        beforeStart.mockReturnValueOnce(
            new Promise<boolean>((resolve) => (answer = resolve))
        );
        return answer;
    }

    const routeMovie = {
        movie_data: {
            stream_id: ROUTE_VOD_ID,
            name: 'Example Movie',
            container_extension: 'mkv',
        },
    } as never;

    beforeEach(() => {
        activeSession.set(null);
        activeSource.set(null);
        currentPlaylist.set({ id: ROUTE_PLAYLIST });
        routeVodId.set(ROUTE_VOD_ID);
        addRecentItem.mockClear();
        closeSession.mockReset().mockResolvedValue(undefined);
        beforeStart.mockReset().mockReturnValue(true);
        // Nothing to ask ahead, unless a test says so: drawn at once.
        startFilm
            .mockReset()
            .mockImplementation((_film, _stands, draw) => draw());

        TestBed.configureTestingModule({
            providers: [
                VodDetailsPlaybackService,
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
                { provide: AccountFullCheckService, useValue: { beforeStart } },
                {
                    provide: FilmAhead,
                    useValue: { prepare: jest.fn(), start: startFilm },
                },
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist,
                        addRecentItem,
                        constructVodStreamUrl: jest
                            .fn()
                            .mockReturnValue(ROUTE_STREAM),
                    },
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: { activeSession, closeSession },
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: {
                        getPlaybackPosition: jest.fn(),
                        savePlaybackPosition: jest.fn(),
                    },
                },
                {
                    provide: PlaybackPositionRuntimeBridgeService,
                    useValue: {
                        onPlaybackPositionUpdate: () => () => undefined,
                    },
                },
            ],
        });

        service = TestBed.inject(VodDetailsPlaybackService);
        service.bind({
            vodId: routeVodId,
            vodInfo: signal(null),
            activeSource,
        });
    });

    it('refuses a start of the copy whose progress reset is still writing', async () => {
        const resetTarget = signal<VodResetTarget | null>({
            playlistId: ROUTE_PLAYLIST,
            contentId: ROUTE_VOD_ID,
        });
        service.bind({
            vodId: routeVodId,
            vodInfo: signal(null),
            activeSource,
            resetTarget,
        });
        service.pendingResets.set([
            { playlistId: ROUTE_PLAYLIST, contentId: ROUTE_VOD_ID },
        ]);

        // The row is being cleared: a start now would resume from it and
        // the clear would then report no progress for a resumed stream.
        await expect(
            service.startResolvedPlayback({
                streamUrl: ROUTE_STREAM,
                title: 'Example Movie',
            })
        ).resolves.toBe(false);
        expect(service.inlinePlayback()).toBeNull();
        expect(beforeStart).not.toHaveBeenCalled();
        expect(service.startBlocked()).toBe(true);

        // The reused page shows another movie before the write landed: its
        // progress is not being cleared, so it starts.
        resetTarget.set({ playlistId: ROUTE_PLAYLIST, contentId: 991 });
        expect(service.startBlocked()).toBe(false);
        await expect(
            service.startResolvedPlayback({
                streamUrl: 'https://example.com/other.mkv',
                title: 'Other Movie',
            })
        ).resolves.toBe(true);
        expect(service.inlinePlayback()?.streamUrl).toBe(
            'https://example.com/other.mkv'
        );

        service.pendingResets.set([]);
    });

    it('plays only the newest of two starts « Compte plein » held', async () => {
        const answerFirst = heldByAccountFull();
        const answerSecond = heldByAccountFull();
        const drawnThen: unknown[] = [];
        startFilm.mockImplementation((_film, _stands, draw) => {
            drawnThen.push(service.inlinePlayback());
            draw();
        });
        const first = service.startResolvedPlayback({
            streamUrl: 'https://example.com/one.mkv',
            title: 'Example Movie',
        });
        const second = service.startResolvedPlayback({
            streamUrl: 'https://example.com/two.mkv',
            title: 'Example Movie',
        });

        answerSecond(true);
        await expect(second).resolves.toBe(true);
        // The older answer lands last: playing it would hand the player
        // back to a source the viewer already moved on from.
        answerFirst(true);
        await expect(first).resolves.toBe(false);

        expect(service.inlinePlayback()?.streamUrl).toBe(
            'https://example.com/two.mkv'
        );
        expect(service.playbackStartPending()).toBe(false);
        // 5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4: its film alone is
        // asked for, once, before the player that takes it is drawn.
        expect(drawnThen).toEqual([null]);
        expect(startFilm.mock.calls[0][0]).toBe(service.inlinePlayback());
    });

    it.each([true, false])(
        'draws the player once its film is on its way, if its page still wants it (%s)',
        async (wanted) => {
            let owned = true;
            let leave!: () => void;
            startFilm.mockImplementation((_film, stands, draw) =>
                new Promise<void>((resolve) => (leave = resolve)).then(() => {
                    if (stands()) draw();
                })
            );
            const starting = service.startResolvedPlayback(
                { streamUrl: ROUTE_STREAM, title: 'Example Movie' },
                () => owned
            );
            expect(service.inlinePlayback()).toBeNull();
            // « Déjà vu » waits it out all the same.
            expect(service.playbackStartPending()).toBe(true);

            owned = wanted;
            leave();
            await expect(starting).resolves.toBe(wanted);
            expect(!!service.inlinePlayback()).toBe(wanted);
            expect(service.playbackStartPending()).toBe(false);
            // Left meanwhile, it is no view either.
            TestBed.inject(PlaybackHistoryGate).confirm({
                streamUrls: [ROUTE_STREAM],
            });
            expect(addRecentItem).toHaveBeenCalledTimes(wanted ? 1 : 0);
        }
    );

    it('drops a start whose owner moved on while « Compte plein » asked', async () => {
        const answer = heldByAccountFull();
        let ownsSwitch = true;

        const switching = service.startResolvedPlayback(
            {
                streamUrl: 'https://example.com/alt.mkv',
                title: 'Example Movie',
            },
            () => ownsSwitch,
            true
        );
        // A copy that follows a failure says so: no sheet for it.
        expect(beforeStart.mock.calls[0][2].unasked).toBe(true);
        ownsSwitch = false;
        answer(true);

        await expect(switching).resolves.toBe(false);
        expect(service.inlinePlayback()).toBeNull();
    });

    describe('« Lire dans un autre lecteur » (Hugo, 29 Dec 2026)', () => {
        const app = globalThis as { AuroraPhone?: unknown };
        const tell = jest.fn();
        let closeMini: jest.SpyInstance;

        beforeEach(() => {
            app.AuroraPhone = { tell: tell.mockReset() };
            closeMini = jest.spyOn(TestBed.inject(MiniPlayerService), 'close');
        });
        afterEach(() => delete app.AuroraPhone);

        it('hands the film over under its sheet name, from where it was left, with what it takes to come back, once what plays here let its place go', async () => {
            service.bind({
                vodId: routeVodId,
                vodInfo: signal({
                    name: 'Film',
                    backdrop_path: ['http://img/back.jpg'],
                    movie_image: 'http://img/poster.jpg',
                } as never),
                activeSource,
                sheetTitle: signal('Le Film'),
            });
            tell.mockImplementation(() =>
                expect(closeMini).toHaveBeenCalledTimes(1)
            );
            await expect(service.openInOtherPlayer(routeMovie)).resolves.toBe(
                true
            );
            const film = expect.any(String);
            expect(tell.mock.calls).toEqual([
                ['openExternal', ROUTE_STREAM, 'Le Film', 0, film],
            ]);

            service.routePlaybackPosition.set({
                contentXtreamId: ROUTE_VOD_ID,
                contentType: 'vod',
                positionSeconds: 1980,
                durationSeconds: 7200,
            });
            tell.mockReset();
            await service.openInOtherPlayer(routeMovie);
            expect(tell.mock.calls).toEqual([
                ['openExternal', ROUTE_STREAM, 'Le Film', 1980, film],
            ]);
            // What VLC's closing brings back (`phone-other-player-return.ts`).
            expect(JSON.parse(tell.mock.calls[0][4])).toEqual({
                url: ROUTE_STREAM,
                content: {
                    playlistId: ROUTE_PLAYLIST,
                    contentXtreamId: ROUTE_VOD_ID,
                    contentType: 'vod',
                },
                startSeconds: 1980,
                durationSeconds: 7200,
                handedAt: expect.any(Number),
                seen: {
                    backdropUrl: 'http://img/back.jpg',
                    playedContent: expect.objectContaining({
                        title: 'Film',
                        posterUrl: 'http://img/poster.jpg',
                    }),
                },
            });
            // Nothing plays here, and no view of this app's before it is back.
            expect(service.inlinePlayback()).toBeNull();
            expect(startFilm).not.toHaveBeenCalled();
            expect(addRecentItem).not.toHaveBeenCalled();
        });

        it.each([
            ['« Compte plein » says no', false, ROUTE_VOD_ID],
            ['he left the sheet meanwhile', true, ROUTE_VOD_ID + 1],
        ])('hands nothing over when %s', async (_why, go, shownAfter) => {
            const answer = heldByAccountFull();
            const opening = service.openInOtherPlayer(routeMovie);
            // A second press while the first waits asks nothing more.
            await expect(service.openInOtherPlayer(routeMovie)).resolves.toBe(
                false
            );
            routeVodId.set(shownAfter);
            answer(go);

            await expect(opening).resolves.toBe(false);
            expect(beforeStart).toHaveBeenCalledTimes(1);
            expect(tell).not.toHaveBeenCalled();
            // What plays here goes on.
            expect(closeMini).not.toHaveBeenCalled();
        });

        it('hands nothing over while its progress is being cleared, nor outside the phone app', async () => {
            const target = {
                playlistId: ROUTE_PLAYLIST,
                contentId: ROUTE_VOD_ID,
            };
            service.bind({
                vodId: routeVodId,
                vodInfo: signal(null),
                activeSource,
                resetTarget: signal(target),
            });
            service.pendingResets.set([target]);
            await expect(service.openInOtherPlayer(routeMovie)).resolves.toBe(
                false
            );
            service.pendingResets.set([]);
            delete app.AuroraPhone;
            await expect(service.openInOtherPlayer(routeMovie)).resolves.toBe(
                false
            );
            expect(beforeStart).not.toHaveBeenCalled();
            expect(tell).not.toHaveBeenCalled();
        });

        describe('on his PC', () => {
            const host = window as unknown as { electron?: unknown };
            const before = host.electron;
            const vlc = { id: 'vlc', name: 'VLC' };
            const mpv = { id: 'mpv', name: 'mpv' };
            const listOtherPlayers = jest.fn();
            const openInOtherPlayer = jest.fn();
            const onOtherPlayerPlace = jest.fn();
            const onOtherPlayerReads = jest.fn();
            let said: jest.SpyInstance;
            let offered: jest.SpyInstance;

            beforeEach(() => {
                delete app.AuroraPhone;
                host.electron = {
                    platform: 'win32',
                    listOtherPlayers: listOtherPlayers
                        .mockReset()
                        .mockResolvedValue([vlc]),
                    openInOtherPlayer: openInOtherPlayer
                        .mockReset()
                        .mockResolvedValue({ success: true }),
                    onOtherPlayerPlace: onOtherPlayerPlace.mockReset(),
                    onOtherPlayerReads: onOtherPlayerReads.mockReset(),
                };
                said = jest
                    .spyOn(TestBed.inject(MatSnackBar), 'open')
                    .mockReturnValue(null as never);
                offered = jest.spyOn(TestBed.inject(MatDialog), 'open');
            });
            afterEach(() => (host.electron = before));

            const answers = (player: unknown) =>
                offered.mockReturnValue({ afterClosed: () => of(player) });

            it('opens the only player there from where the film was left, once what plays here let its place go', async () => {
                service.routePlaybackPosition.set({
                    contentXtreamId: ROUTE_VOD_ID,
                    contentType: 'vod',
                    positionSeconds: 1980,
                    durationSeconds: 7200,
                });
                const read = { playing: [ROUTE_STREAM], resting: [] };
                openInOtherPlayer.mockImplementation(async () => {
                    expect(closeMini).toHaveBeenCalledTimes(1);
                    // The app says it before it answers: heard by then.
                    onOtherPlayerReads.mock.calls[0][0](read);
                    return { success: true };
                });
                await expect(
                    service.openInOtherPlayer(routeMovie)
                ).resolves.toBe(true);
                expect(openInOtherPlayer.mock.calls).toEqual([
                    [
                        expect.objectContaining({
                            playerId: 'vlc',
                            url: ROUTE_STREAM,
                            startTime: 1980,
                            film: expect.any(String),
                        }),
                    ],
                ]);
                expect(beforeStart).toHaveBeenCalledTimes(1);
                expect(offered).not.toHaveBeenCalled();
                expect(said).not.toHaveBeenCalled();

                // What VLC says comes back once for each film, never twice.
                const [[{ film }]] = openInOtherPlayer.mock.calls;
                expect(JSON.parse(film)).toMatchObject({
                    url: ROUTE_STREAM,
                    content: { contentXtreamId: ROUTE_VOD_ID },
                    startSeconds: 1980,
                    durationSeconds: 7200,
                });
                openInOtherPlayer.mockResolvedValue({ success: true });
                await service.openInOtherPlayer(routeMovie);
                expect(openInOtherPlayer).toHaveBeenCalledTimes(2);
                expect(onOtherPlayerPlace).toHaveBeenCalledTimes(1);
                expect(onOtherPlayerReads).toHaveBeenCalledTimes(1);
                expect(
                    TestBed.inject(PlayingAnywhereService).otherPlayer()
                ).toBe(read);

                // DEFAUT-PC-COMPTE-PLEIN-APRES-VLC-F5: the provider counts it
                // for minutes more; « Compte plein » said another device.
                const [[reads]] = onOtherPlayerReads.mock.calls;
                const stopped = () =>
                    TestBed.inject(PlayingStreamsService).stoppedWithin(
                        60_000,
                        Date.now()
                    );
                reads({ playing: [], resting: [ROUTE_STREAM] });
                expect(stopped()).toEqual([]);
                reads({ playing: [], resting: [], left: ROUTE_STREAM });
                expect(stopped()).toEqual([ROUTE_STREAM]);
            });

            it('lets him choose between several, and opens nothing when he does not', async () => {
                listOtherPlayers.mockResolvedValue([vlc, mpv]);
                answers(undefined);
                await expect(
                    service.openInOtherPlayer(routeMovie)
                ).resolves.toBe(false);
                expect(beforeStart).not.toHaveBeenCalled();
                expect(closeMini).not.toHaveBeenCalled();

                answers(mpv);
                await expect(
                    service.openInOtherPlayer(routeMovie)
                ).resolves.toBe(true);
                expect(offered.mock.lastCall?.[1]).toMatchObject({
                    data: [vlc, mpv],
                });
                expect(openInOtherPlayer.mock.calls).toEqual([
                    [expect.objectContaining({ playerId: 'mpv' })],
                ]);
            });

            it('says when there is no player, or when it does not open, what plays here kept until then', async () => {
                listOtherPlayers.mockResolvedValueOnce([]);
                await expect(
                    service.openInOtherPlayer(routeMovie)
                ).resolves.toBe(false);
                listOtherPlayers.mockRejectedValueOnce(new Error('koffi'));
                await service.openInOtherPlayer(routeMovie);
                expect(beforeStart).not.toHaveBeenCalled();
                expect(closeMini).not.toHaveBeenCalled();

                openInOtherPlayer.mockResolvedValueOnce({ success: false });
                await expect(
                    service.openInOtherPlayer(routeMovie)
                ).resolves.toBe(false);
                expect(said.mock.calls.map(([text]) => text)).toEqual([
                    'PORTALS.DETAIL.OTHER_PLAYER_NONE',
                    'PORTALS.DETAIL.OTHER_PLAYER_FAILED',
                    'PORTALS.DETAIL.OTHER_PLAYER_FAILED',
                ]);
            });
        });
    });

    it('drops a switch that a plain Play overtook', async () => {
        const answerSwitch = heldByAccountFull();
        const switching = service.startResolvedPlayback({
            streamUrl: 'https://example.com/alt.mkv',
            title: 'Example Movie',
        });

        // The viewer presses Play on the route copy while « Compte plein »
        // still asks about the switch.
        await expect(service.playVod(routeMovie)).resolves.toBe(true);
        answerSwitch(true);
        await expect(switching).resolves.toBe(false);

        // Only the route copy plays; the switch was overtaken.
        expect(service.inlinePlayback()?.streamUrl).toBe(ROUTE_STREAM);
    });

    it('drops a Play whose film the page left while « Compte plein » asked', async () => {
        const answer = heldByAccountFull();

        const playing = service.playVod(routeMovie);
        expect(beforeStart).toHaveBeenCalledTimes(1);
        routeVodId.set(ROUTE_VOD_ID + 1);
        answer(true);

        await expect(playing).resolves.toBe(false);
        expect(service.inlinePlayback()).toBeNull();
        // Nor is its film asked for, before the answer or after.
        expect(startFilm).not.toHaveBeenCalled();
        // Never a view either: its « playing » finds nothing to record.
        TestBed.inject(PlaybackHistoryGate).confirm({
            streamUrls: [ROUTE_STREAM],
        });
        expect(addRecentItem).not.toHaveBeenCalled();
    });
});
