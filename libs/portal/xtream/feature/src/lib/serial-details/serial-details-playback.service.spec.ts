import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_PLAYER,
} from '@iptvnator/portal/shared/util';
import {
    XtreamStore,
    type XtreamPlaylistData,
} from '@iptvnator/portal/xtream/data-access';
import {
    PlaybackPositionRuntimeBridgeService,
    SettingsStore,
    TvCastService,
} from '@iptvnator/services';
import { patchState } from '@ngrx/signals';
import { unprotected } from '@ngrx/signals/testing';
import type {
    ExternalPlayerSession,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
import {
    SerialDetailsPlaybackService,
    type XtreamSerieDetailsView,
} from './serial-details-playback.service';
import { XTREAM_SERIES_RESUME_TARGET } from './serial-details-resume-target.token';
import { SerialDetailsSeasonWatchService } from './serial-details-season-watch.service';
import { SerialDetailsTvCastService } from './serial-details-tv-cast.service';

function episode(id: number): XtreamSerieEpisode {
    return {
        id: String(id),
        season: 1,
        episode_num: id - 1000,
        title: `Episode ${id - 1000}`,
    } as XtreamSerieEpisode;
}

function seriesView(seriesId: number): XtreamSerieDetailsView {
    return {
        series_id: seriesId,
        info: {},
        episodes: { '1': [episode(1001), episode(1002)] },
    } as unknown as XtreamSerieDetailsView;
}

const opened = {
    id: 'mpv-1',
    player: 'mpv',
    status: 'opened',
} as ExternalPlayerSession;

/** The series on screen; the component feeds it from the store. */
const selectedItem = signal<XtreamSerieDetailsView | null>(null);
const isEmbeddedPlayer = jest.fn();
const openResolvedPlayback = jest.fn();
const openExternalPlayback = jest.fn();
const savePlaybackPosition = jest.fn();
/** « Compte plein »: `true` — this app reads from the account, no question. */
const beforeStart = jest.fn();
/** MPV or VLC playing, as the page sees it. */
const activeSession = signal<ExternalPlayerSession | null>(null);
const closeSession = jest.fn();
/** The TV (C228 d): off, as in the web page, unless a test turns it on. */
const tvCast = { available: false, sendToTv: jest.fn() };

beforeEach(() => {
    jest.resetAllMocks();
    activeSession.set(null);
    tvCast.available = false;
    beforeStart.mockReturnValue(true);
    selectedItem.set(seriesView(103));
    isEmbeddedPlayer.mockReturnValue(false);
    openResolvedPlayback.mockResolvedValue(undefined);
    openExternalPlayback.mockResolvedValue(undefined);
    savePlaybackPosition.mockResolvedValue(undefined);
});

/** A fresh page: the component provides the service, so each visit gets its own instance. */
function createPage(
    playlist: Pick<
        XtreamPlaylistData,
        'id' | 'userAgent' | 'referrer' | 'origin'
    > = {
        id: 'xtream-1',
    }
): SerialDetailsPlaybackService {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
        providers: [
            SerialDetailsPlaybackService,
            SerialDetailsTvCastService,
            {
                provide: ActivatedRoute,
                useValue: { snapshot: { params: { serialId: '103' } } },
            },
            {
                provide: XtreamStore,
                useValue: {
                    currentPlaylist: signal(playlist),
                    constructEpisodeStreamUrl: (item: XtreamSerieEpisode) =>
                        `http://xtream.example/series/${item.id}.mp4`,
                },
            },
            {
                provide: PORTAL_PLAYBACK_POSITIONS,
                useValue: { savePlaybackPosition },
            },
            {
                provide: PORTAL_PLAYER,
                useValue: {
                    isEmbeddedPlayer,
                    openResolvedPlayback,
                    openExternalPlayback,
                },
            },
            {
                provide: PORTAL_EXTERNAL_PLAYBACK,
                useValue: { activeSession, closeSession },
            },
            { provide: TvCastService, useValue: tvCast },
            {
                provide: PlaybackPositionRuntimeBridgeService,
                useValue: { onPlaybackPositionUpdate: () => undefined },
            },
            { provide: PlaybackHistoryGate, useValue: { defer: jest.fn() } },
            { provide: AccountFullCheckService, useValue: { beforeStart } },
            { provide: XTREAM_SERIES_RESUME_TARGET, useValue: signal(null) },
            {
                provide: SerialDetailsSeasonWatchService,
                useValue: { batchRunning: signal(false) },
            },
        ],
    });
    const service = TestBed.inject(SerialDetailsPlaybackService);
    service.bind({ selectedItem });
    return service;
}

/** Lets the launch chain and the launch bookkeeping run their microtasks. */
const flush = () => new Promise((resolve) => setTimeout(resolve));

/** Launches a test may have left open; see the `afterEach`. */
const heldLaunches: Array<() => void> = [];

/** Keeps the next launch through `open` unsettled until the returned function is called. */
function holdLaunch(
    open: jest.Mock
): (session?: ExternalPlayerSession) => void {
    let settle!: (session?: ExternalPlayerSession) => void;
    open.mockReturnValueOnce(
        new Promise<ExternalPlayerSession | void>(
            (resolve) => (settle = resolve)
        )
    );
    heldLaunches.push(() => settle());
    return settle;
}

// The launch chain is module state: a launch a failed test left open would
// keep the owner pending and hold up every later test's launch.
afterEach(async () => {
    heldLaunches.splice(0).forEach((release) => release());
    await flush();
});

describe('episode playback headers', () => {
    it.each(['inline', 'mpv', 'vlc'] as const)(
        'carries the playlist headers into %s playback and the next episode',
        async (target) => {
            const service = createPage({
                id: 'xtream-1',
                userAgent: 'SyntheticPlayer/1.0',
                referrer: 'https://portal.example/player',
                origin: 'https://portal.example',
            });
            isEmbeddedPlayer.mockReturnValue(target === 'inline');
            const player = target === 'inline' ? undefined : target;
            const headers = {
                userAgent: 'SyntheticPlayer/1.0',
                referer: 'https://portal.example/player',
                origin: 'https://portal.example',
            };

            await service.playEpisode(episode(1001), player);
            if (target === 'inline') {
                expect(service.inlinePlayback()).toEqual(
                    expect.objectContaining(headers)
                );
                service.playNextEpisode();
                expect(service.inlinePlayback()).toEqual(
                    expect.objectContaining({
                        ...headers,
                        contentInfo: expect.objectContaining({
                            contentXtreamId: 1002,
                        }),
                    })
                );
            } else {
                expect(openExternalPlayback).toHaveBeenCalledWith(
                    expect.objectContaining(headers),
                    target
                );
            }
        }
    );
});

// « Compte plein » (C97, Hugo, 20 Nov 2026 at 20:49: « les 3 taches sont des
// regressions fait le »): an episode's first start on a full account waits
// for the sheet, and « Annuler » changes nothing.
describe('episode start on a full account', () => {
    function sheet() {
        let answer!: (go: boolean) => void;
        beforeStart.mockReturnValueOnce(
            new Promise<boolean>((resolve) => (answer = resolve))
        );
        return (go: boolean) => answer(go);
    }

    beforeEach(() => isEmbeddedPlayer.mockReturnValue(true));

    it('asks before the history or the player change; Annuler keeps both', async () => {
        const answer = sheet();
        const service = createPage();
        const defer = TestBed.inject(PlaybackHistoryGate).defer;
        const started = service.playEpisode(episode(1001));
        expect(beforeStart).toHaveBeenCalledWith(
            { id: 'xtream-1' },
            'http://xtream.example/series/1001.mp4',
            { still: expect.any(Function) }
        );
        expect(service.inlinePlayback()).toBeNull();
        expect(defer).not.toHaveBeenCalled();
        answer(false);
        await started;
        expect(service.inlinePlayback()).toBeNull();
        expect(defer).not.toHaveBeenCalled();
    });

    it('starts the episode once on « Lancer quand même », without asking again', async () => {
        const answer = sheet();
        const service = createPage();
        const started = service.playEpisode(episode(1001));
        answer(true);
        await started;
        expect(service.inlinePlayback()?.contentInfo).toEqual(
            expect.objectContaining({ contentXtreamId: 1001 })
        );
        expect(TestBed.inject(PlaybackHistoryGate).defer).toHaveBeenCalledTimes(
            1
        );
        expect(beforeStart).toHaveBeenCalledTimes(1);
    });

    it('keeps the newer episode when an older answer comes late', async () => {
        const answer = sheet();
        const service = createPage();
        const first = service.playEpisode(episode(1001));
        // The next one goes at once (this app reads from the account now).
        service.playEpisode(episode(1002));
        answer(true);
        await first;
        expect(service.inlinePlayback()?.contentInfo).toEqual(
            expect.objectContaining({ contentXtreamId: 1002 })
        );
    });
});

// C228 d (Hugo, 30 Nov 2026 at 18:24: « jenvoie un episode et ca enchaine »;
// 18:28: « n'envoie pas auto des trucs a la tele »): « Sur la télé » in an
// episode's menu sends it and the next ones, on his click only.
describe('episode sent to the TV', () => {
    /** The TV takes the run: the page made room first. */
    function tvTakes(): void {
        tvCast.available = true;
        tvCast.sendToTv.mockImplementation(
            async (
                _queue: unknown,
                options: { beforeStart?: () => unknown }
            ) => {
                await options.beforeStart?.();
                return true;
            }
        );
    }
    /** The run the TV plays: from the episode sent (`index`), C272 a. */
    const sentUrls = () =>
        (tvCast.sendToTv.mock.calls[0][0] as { url: string }[])
            .slice(
                (tvCast.sendToTv.mock.calls[0][1] as { index?: number })
                    ?.index ?? 0
            )
            .map((item) => item.url);

    it('is not offered and sends nothing where the app cannot reach a TV', async () => {
        createPage();
        await expect(
            TestBed.inject(SerialDetailsTvCastService).castEpisode(
                episode(1001)
            )
        ).resolves.toBe(false);
        expect(tvCast.sendToTv).not.toHaveBeenCalled();
        expect(beforeStart).not.toHaveBeenCalled();
    });

    it('sends the episode, then the next ones, and the PC player gives its place', async () => {
        tvTakes();
        isEmbeddedPlayer.mockReturnValue(true);
        const service = createPage();
        await service.playEpisode(episode(1001));
        expect(service.inlinePlayback()).not.toBeNull();

        await expect(
            TestBed.inject(SerialDetailsTvCastService).castEpisode(
                episode(1001)
            )
        ).resolves.toBe(true);
        expect(sentUrls()).toEqual([
            'http://xtream.example/series/1001.mp4',
            'http://xtream.example/series/1002.mp4',
        ]);
        expect(service.inlinePlayback()).toBeNull();
        // « Lire », then « Sur la télé »: the series enters the history each time.
        expect(TestBed.inject(PlaybackHistoryGate).defer).toHaveBeenCalledTimes(
            2
        );
    });

    it('writes where the PC player is, to the second, before the episode leaves for the TV', async () => {
        tvTakes();
        isEmbeddedPlayer.mockReturnValue(true);
        const service = createPage();
        await service.playEpisode(episode(1001));
        // The 1st update is written; the last one waits for the throttle.
        service.handleInlineTimeUpdate({ currentTime: 30, duration: 1500 });
        service.handleInlineTimeUpdate({ currentTime: 612.7, duration: 1500 });
        savePlaybackPosition.mockClear();

        await TestBed.inject(SerialDetailsTvCastService).castEpisode(
            episode(1001)
        );

        expect(savePlaybackPosition).toHaveBeenCalledWith(
            'xtream-1',
            expect.objectContaining({
                contentXtreamId: 1001,
                positionSeconds: 612,
            })
        );
        expect(savePlaybackPosition.mock.invocationCallOrder[0]).toBeLessThan(
            tvCast.sendToTv.mock.invocationCallOrder[0]
        );
    });

    it('no TV answering leaves the PC player playing and the history as it was', async () => {
        tvCast.available = true;
        tvCast.sendToTv.mockResolvedValue(false);
        isEmbeddedPlayer.mockReturnValue(true);
        const service = createPage();
        await service.playEpisode(episode(1001));
        await expect(
            TestBed.inject(SerialDetailsTvCastService).castEpisode(
                episode(1002)
            )
        ).resolves.toBe(false);
        expect(service.inlinePlayback()?.contentInfo).toEqual(
            expect.objectContaining({ contentXtreamId: 1001 })
        );
        expect(TestBed.inject(PlaybackHistoryGate).defer).toHaveBeenCalledTimes(
            1
        );
    });

    it('« Compte plein » asks first; « Annuler » sends nothing', async () => {
        tvTakes();
        beforeStart.mockResolvedValueOnce(false);
        createPage();
        await expect(
            TestBed.inject(SerialDetailsTvCastService).castEpisode(
                episode(1002)
            )
        ).resolves.toBe(false);
        expect(beforeStart).toHaveBeenCalledWith(
            { id: 'xtream-1' },
            'http://xtream.example/series/1002.mp4',
            { still: expect.any(Function) }
        );
        expect(tvCast.sendToTv).not.toHaveBeenCalled();
    });

    it('« Lancer quand même » sends once, without asking again', async () => {
        tvTakes();
        beforeStart.mockResolvedValueOnce(true);
        createPage();
        await expect(
            TestBed.inject(SerialDetailsTvCastService).castEpisode(
                episode(1002)
            )
        ).resolves.toBe(true);
        expect(beforeStart).toHaveBeenCalledTimes(1);
        expect(tvCast.sendToTv).toHaveBeenCalledTimes(1);
        expect(sentUrls()).toEqual(['http://xtream.example/series/1002.mp4']);
    });

    it('closes MPV playing this series before the TV takes the account — never another series', async () => {
        tvTakes();
        closeSession.mockResolvedValue(undefined);
        const mpv = (seriesXtreamId: number) =>
            ({
                id: 'mpv-1',
                player: 'mpv',
                status: 'playing',
                streamUrl: 'http://xtream.example/series/1001.mp4',
                contentInfo: {
                    playlistId: 'xtream-1',
                    contentXtreamId: 1001,
                    contentType: 'episode',
                    seriesXtreamId,
                },
            }) as ExternalPlayerSession;

        activeSession.set(mpv(103));
        createPage();
        await TestBed.inject(SerialDetailsTvCastService).castEpisode(
            episode(1002)
        );
        expect(closeSession).toHaveBeenCalledWith(mpv(103));

        closeSession.mockClear();
        activeSession.set(mpv(555));
        createPage();
        await TestBed.inject(SerialDetailsTvCastService).castEpisode(
            episode(1002)
        );
        expect(closeSession).not.toHaveBeenCalled();
    });
});

// Point D of task 17 (Hugo, 17 Nov 2026 at 14:31: « Faudrait voir si chaque
// option fait vraiment le truc demande »): Settings ▸ « Lire automatiquement
// l’épisode suivant » decides what the end of an inline episode does.
describe('SerialDetailsPlaybackService autoplay setting', () => {
    const playingId = (service: SerialDetailsPlaybackService) =>
        service.inlinePlayback()?.contentInfo?.contentXtreamId;

    it('starts the next episode at the end only while autoplay is on', async () => {
        const service = createPage();
        isEmbeddedPlayer.mockReturnValue(true);
        const settings = TestBed.inject(SettingsStore);

        await service.playEpisode(episode(1001));
        service.handleInlinePlaybackEnded();
        expect(playingId(service)).toBe(1002);

        patchState(unprotected(settings), { seriesAutoplay: false });
        service.playPreviousEpisode();
        expect(playingId(service)).toBe(1001);
        service.handleInlinePlaybackEnded();
        expect(playingId(service)).toBe(1001);

        patchState(unprotected(settings), { seriesAutoplay: true });
        service.handleInlinePlaybackEnded();
        expect(playingId(service)).toBe(1002);
    });

    // 3R-POSITION-ARRET (Hugo, 30 Nov 2026 at 20:04: « au moment où je quitte
    // la série ou le film, ça doit bien enregistrer la dernière position »).
    it('writes where the episode ended when no next one starts', async () => {
        const service = createPage();
        isEmbeddedPlayer.mockReturnValue(true);
        patchState(unprotected(TestBed.inject(SettingsStore)), {
            seriesAutoplay: false,
        });
        await service.playEpisode(episode(1001));
        savePlaybackPosition.mockClear();

        // The 1st update is written; the last one waits for the throttle.
        service.handleInlineTimeUpdate({ currentTime: 30, duration: 1500 });
        service.handleInlineTimeUpdate({ currentTime: 1499.6, duration: 1500 });
        expect(savePlaybackPosition).toHaveBeenCalledTimes(1);

        service.handleInlinePlaybackEnded();

        expect(playingId(service)).toBe(1001);
        expect(savePlaybackPosition).toHaveBeenCalledTimes(2);
        expect(savePlaybackPosition).toHaveBeenLastCalledWith(
            'xtream-1',
            expect.objectContaining({
                contentXtreamId: 1001,
                contentType: 'episode',
                positionSeconds: 1499,
                durationSeconds: 1500,
            })
        );
    });
});

describe('SerialDetailsPlaybackService page token', () => {
    it('gives a recreated page of the same series a token of its own', () => {
        const first = createPage();
        const firstOwner = first.launchOwner();
        const firstToken = first.pageToken();

        const reopened = createPage();

        expect(reopened.launchOwner()).toBe(firstOwner);
        expect(reopened.pageToken()).not.toBe(firstToken);
    });

    it('changes the token when the page moves on to another series', () => {
        const page = createPage();
        const token = page.pageToken();

        page.resetForNewSeries();

        expect(page.launchOwner()).toBe('xtream-1:103');
        expect(page.pageToken()).not.toBe(token);
    });
});

describe('SerialDetailsPlaybackService start during a forced launch', () => {
    it('queues a regular start until the forced launch settled', async () => {
        isEmbeddedPlayer.mockReturnValue(true);
        const page = createPage();
        const settleLaunch = holdLaunch(openExternalPlayback);
        const forced = page.playEpisode(episode(1001), 'mpv');
        expect(page.forcedLaunchPending()).toBe(true);

        // Play pressed while MPV still opens: the inline player must not
        // start beside it.
        page.playEpisode(episode(1002));
        await flush();
        expect(page.inlinePlayback()).toBeNull();

        settleLaunch(opened);
        await forced;
        await flush();
        expect(page.forcedLaunchPending()).toBe(false);
        expect(page.inlinePlayback()?.contentInfo?.contentXtreamId).toBe(1002);
    });

    it('sends a forced start down the launch chain, not into the queue', async () => {
        isEmbeddedPlayer.mockReturnValue(true);
        const page = createPage();
        const settleLaunch = holdLaunch(openExternalPlayback);
        const first = page.playEpisode(episode(1001), 'mpv');
        const second = page.playEpisode(episode(1002), 'vlc');
        await flush();
        expect(openExternalPlayback).toHaveBeenCalledTimes(1);

        settleLaunch(opened);
        await first;
        await second;
        await flush();
        // A queued choice replays as a regular start: it would lose its
        // player and open inline.
        expect(openExternalPlayback).toHaveBeenLastCalledWith(
            expect.objectContaining({
                contentInfo: expect.objectContaining({ contentXtreamId: 1002 }),
            }),
            'vlc'
        );
        expect(page.inlinePlayback()).toBeNull();
    });
});

describe('SerialDetailsPlaybackService launch position', () => {
    it('records the launch position once a forced launch settles on the same visit', async () => {
        const page = createPage();
        openExternalPlayback.mockResolvedValue(opened);

        await page.playEpisode(episode(1002), 'mpv');
        await flush();

        expect(savePlaybackPosition).toHaveBeenCalledWith(
            'xtream-1',
            expect.objectContaining({
                contentXtreamId: 1002,
                contentType: 'episode',
                seriesXtreamId: 103,
                positionSeconds: 0,
            })
        );
        expect(page.episodePlaybackPositions().get(1002)?.positionSeconds).toBe(
            0
        );
    });

    it('skips the launch position once the page moved on to another series', async () => {
        const page = createPage();
        // The configured external player launches outside the forced
        // chain: nothing but the page token notices the move.
        const settleLaunch = holdLaunch(openResolvedPlayback);
        const launch = page.playEpisode(episode(1002));

        selectedItem.set(seriesView(104));
        page.resetForNewSeries();
        settleLaunch(opened);
        await launch;
        await flush();

        expect(savePlaybackPosition).not.toHaveBeenCalled();
        expect(page.episodePlaybackPositions().has(1002)).toBe(false);
    });

    it('skips the launch position of a visit the viewer left and came back to', async () => {
        const page = createPage();
        const settleLaunch = holdLaunch(openExternalPlayback);
        const launch = page.playEpisode(episode(1002), 'mpv');
        await flush();

        // Another series and back: the chain still launches for its owner,
        // only the visit differs.
        selectedItem.set(seriesView(104));
        page.resetForNewSeries();
        selectedItem.set(seriesView(103));
        page.resetForNewSeries();
        settleLaunch(opened);
        await expect(launch).resolves.toBe(opened);
        await flush();

        expect(savePlaybackPosition).not.toHaveBeenCalled();
        expect(page.episodePlaybackPositions().has(1002)).toBe(false);
    });

    it('leaves the episode unmarked when the page moved on while the position saved', async () => {
        const page = createPage();
        openExternalPlayback.mockResolvedValue(opened);
        let settleSave: () => void = () => undefined;
        savePlaybackPosition.mockImplementation(
            () => new Promise<void>((resolve) => (settleSave = resolve))
        );

        await page.playEpisode(episode(1002), 'mpv');
        await flush();
        expect(savePlaybackPosition).toHaveBeenCalledTimes(1);

        page.resetForNewSeries();
        settleSave();
        await flush();

        expect(page.episodePlaybackPositions().has(1002)).toBe(false);
    });
});
