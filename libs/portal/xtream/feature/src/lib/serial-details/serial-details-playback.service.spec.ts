import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import {
    type SeriesCopy,
    VodSourceDiscoveryService,
    VodSourceResolverService,
} from '@iptvnator/portal/shared/data-access';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
} from '@iptvnator/portal/shared/util';
import {
    XtreamStore,
    type XtreamPlaylistData,
} from '@iptvnator/portal/xtream/data-access';
import {
    DownloadsService,
    NetworkStatusService,
    PlaybackPositionRuntimeBridgeService,
    SettingsStore,
    TvCastService,
} from '@iptvnator/services';
import { PcFilmsService } from '@iptvnator/services/pc-films';
import { patchState } from '@ngrx/signals';
import { unprotected } from '@ngrx/signals/testing';
import type {
    ExternalPlayerSession,
    ResolvedPortalPlayback,
    VodSourceCandidate,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { FilmAhead } from '@iptvnator/ui/playback';
import { Subject } from 'rxjs';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
import { LOOK_FOR_COPIES_AFTER_MS } from './serial-details-other-copy';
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

/** The series on screen; the component feeds it from the store. */
const selectedItem = signal<XtreamSerieDetailsView | null>(null);
const savePlaybackPosition = jest.fn();
/** What the page tells the catalog of the episode played. */
const showEpisodePosition = jest.fn();
/** « Compte plein »: `true` — this app reads from the account, no question. */
const beforeStart = jest.fn();
/** MPV or VLC playing, as the page sees it. */
const activeSession = signal<ExternalPlayerSession | null>(null);
const closeSession = jest.fn();
/** Idea 130: what the disk holds, and the address this app plays it at. */
const getDownloadedFilePath = jest.fn();
const openDownloadHere = jest.fn();
/** Idea 131: the row of an episode, whatever its download is at. */
const getDownloadByContent = jest.fn();
/** The film asked in the click, before its player is drawn (`FilmAhead`). */
const startFilm = jest.fn<void, Parameters<FilmAhead['start']>>();
/** The other copies of the series: this device's lists, then their accounts. */
const discover = jest.fn();
const readSeries = jest.fn();
/** The message of a switch. */
const openMessage = jest.fn();
/** The TV (C228 d): off, as in the web page, unless a test turns it on. */
const tvCast = { available: false, sendToTv: jest.fn() };

beforeEach(() => {
    jest.resetAllMocks();
    activeSession.set(null);
    tvCast.available = false;
    beforeStart.mockReturnValue(true);
    // Nothing to ask ahead, unless a test says so: drawn at once.
    startFilm.mockImplementation((_film, _stands, draw) => draw());
    selectedItem.set(seriesView(103));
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
                    showEpisodePosition,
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
                provide: PORTAL_EXTERNAL_PLAYBACK,
                useValue: { activeSession, closeSession },
            },
            { provide: TvCastService, useValue: tvCast },
            {
                provide: DownloadsService,
                useValue: {
                    getDownloadByContent,
                    getDownloadedFilePath,
                    openDownloadHere,
                },
            },
            {
                provide: PlaybackPositionRuntimeBridgeService,
                useValue: { onPlaybackPositionUpdate: () => undefined },
            },
            { provide: PlaybackHistoryGate, useValue: { defer: jest.fn() } },
            { provide: AccountFullCheckService, useValue: { beforeStart } },
            { provide: VodSourceDiscoveryService, useValue: { discover } },
            {
                provide: VodSourceResolverService,
                useValue: { series: readSeries },
            },
            { provide: MatSnackBar, useValue: { open: openMessage } },
            {
                provide: TranslateService,
                useValue: { instant: (key: string) => key },
            },
            {
                provide: FilmAhead,
                useValue: { prepare: jest.fn(), start: startFilm },
            },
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

describe('episode playback headers', () => {
    it('carries the playlist headers into the app player and the next episode', async () => {
        const service = createPage({
            id: 'xtream-1',
            userAgent: 'SyntheticPlayer/1.0',
            referrer: 'https://portal.example/player',
            origin: 'https://portal.example',
        });
        const headers = {
            userAgent: 'SyntheticPlayer/1.0',
            referer: 'https://portal.example/player',
            origin: 'https://portal.example',
        };

        await service.playEpisode(episode(1001));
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
    });
});

// 3R-LECTEURS-HTML5-SEUL-F5: the page neither opens MPV or VLC nor closes a
// session opened elsewhere — only « Sur la télé » (EN PAUSE) makes room.
describe('episode start beside an MPV or VLC session', () => {
    it('leaves an MPV session of this series opened elsewhere alone', async () => {
        activeSession.set({
            id: 'mpv-1',
            player: 'mpv',
            status: 'playing',
            streamUrl: 'http://xtream.example/series/1001.mp4',
            contentInfo: {
                playlistId: 'xtream-1',
                contentXtreamId: 1001,
                contentType: 'episode',
                seriesXtreamId: 103,
            },
        } as ExternalPlayerSession);
        const service = createPage();

        await service.playEpisode(episode(1002));

        expect(service.inlinePlayback()?.contentInfo).toEqual(
            expect.objectContaining({ contentXtreamId: 1002 })
        );
        expect(closeSession).not.toHaveBeenCalled();
    });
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
        // Nor is its film asked for, before the answer or after.
        expect(startFilm).not.toHaveBeenCalled();
    });

    it('starts the episode once on « Lancer quand même », without asking again', async () => {
        const answer = sheet();
        const service = createPage();
        const drawnThen: unknown[] = [];
        startFilm.mockImplementation((_film, _stands, draw) => {
            drawnThen.push(service.inlinePlayback());
            draw();
        });
        const started = service.playEpisode(episode(1001));
        answer(true);
        await started;
        expect(service.inlinePlayback()?.contentInfo).toEqual(
            expect.objectContaining({ contentXtreamId: 1001 })
        );
        // 5-EPISODE-LANCE-PAGE-CALCULEE-AVANT-LA-VIDEO-F4: its film is asked
        // for once, before the player that takes it is drawn.
        expect(drawnThen).toEqual([null]);
        expect(startFilm.mock.calls[0][0]).toBe(service.inlinePlayback());
        expect(TestBed.inject(PlaybackHistoryGate).defer).toHaveBeenCalledTimes(
            1
        );
        expect(beforeStart).toHaveBeenCalledTimes(1);
    });

    it('draws a player only for the newest start of the page on screen', () => {
        const service = createPage();
        // Every film is on its way: its player is drawn a moment later.
        startFilm.mockReset();
        const play = (id: number) => {
            service.playEpisode(episode(id));
            const [, stands, draw] = startFilm.mock.calls.slice(-1)[0];
            return { stands, draw };
        };

        const first = play(1001);
        // The rows wait from the click on, not from its player.
        expect(service.pictureAwaited()).toBe(true);
        expect(service.inlinePlayback()).toBeNull();
        expect(first.stands()).toBe(true);
        const second = play(1002);
        expect(first.stands()).toBe(false);
        second.draw();
        expect(service.inlinePlayback()?.contentInfo).toEqual(
            expect.objectContaining({ contentXtreamId: 1002 })
        );

        // The one drawn failed: not the one on its way.
        const third = play(1001);
        service.handleInlinePlaybackFailed();
        expect(third.stands()).toBe(true);
        service.closeInlinePlayer();
        expect(third.stands()).toBe(false);

        const left = play(1002);
        expect(left.stands()).toBe(true);
        TestBed.resetTestingModule();
        expect(left.stands()).toBe(false);
    });

    it('plays nothing when the answer comes after the page moved on to another series', async () => {
        const answer = sheet();
        const service = createPage();
        const started = service.playEpisode(episode(1001));
        selectedItem.set(seriesView(104));
        service.resetForNewSeries();
        answer(true);
        await started;
        expect(service.inlinePlayback()).toBeNull();
        expect(
            TestBed.inject(PlaybackHistoryGate).defer
        ).not.toHaveBeenCalled();
    });

    it('plays nothing when the answer comes after the page is gone', async () => {
        const answer = sheet();
        const service = createPage();
        const defer = TestBed.inject(PlaybackHistoryGate).defer;
        const started = service.playEpisode(episode(1001));
        // Leaving the page destroys its services: their visit is over.
        TestBed.resetTestingModule();
        answer(true);
        await started;
        expect(service.inlinePlayback()).toBeNull();
        expect(defer).not.toHaveBeenCalled();
    });

    // 3R-EPISODE-ROND-DEMARRAGE-F4 (C507 B): the row of the episode whose
    // start waits spins — on the sheet, then on its first picture.
    describe('the row that spins while the episode starts', () => {
        it('spins while the sheet asks; « Annuler » stops it', async () => {
            const answer = sheet();
            const service = createPage();
            expect(service.pictureAwaited()).toBe(false);
            const started = service.playEpisode(episode(1001));
            expect(service.startingEpisodeId()).toBe(1001);
            // The rows under the window wait from now on.
            expect(service.pictureAwaited()).toBe(true);
            answer(false);
            await started;
            expect(service.startingEpisodeId()).toBeNull();
            expect(service.pictureAwaited()).toBe(false);
            expect(service.inlinePlayback()).toBeNull();
        });

        it('spins on after « Lancer quand même » until the first picture of that very playback', async () => {
            const answer = sheet();
            const service = createPage();
            const started = service.playEpisode(episode(1001));
            answer(true);
            await started;
            const playback = service.inlinePlayback();
            expect(playback?.contentInfo).toEqual(
                expect.objectContaining({ contentXtreamId: 1001 })
            );
            expect(service.startingEpisodeId()).toBe(1001);

            // Another playback's picture (an older one, late) ends nothing.
            service.handleInlinePlaybackStarted({
                ...(playback as ResolvedPortalPlayback),
            });
            expect(service.startingEpisodeId()).toBe(1001);
            service.handleInlinePlaybackStarted(
                playback as ResolvedPortalPlayback
            );
            expect(service.startingEpisodeId()).toBeNull();
        });

        it('stops when the player fails before its first picture', async () => {
            const answer = sheet();
            const service = createPage();
            const started = service.playEpisode(episode(1001));
            answer(true);
            await started;
            expect(service.startingEpisodeId()).toBe(1001);
            service.handleInlinePlaybackFailed();
            expect(service.startingEpisodeId()).toBeNull();
        });

        it('never spins for a start that asks nothing: it plays in the same tick, its first picture awaited all the same', () => {
            const service = createPage();
            const play = (id: number) => {
                service.playEpisode(episode(id));
                expect(service.pictureAwaited()).toBe(true);
                return service.inlinePlayback() as ResolvedPortalPlayback;
            };
            const first = play(1001);
            expect(first.contentInfo).toEqual(
                expect.objectContaining({ contentXtreamId: 1001 })
            );
            expect(service.startingEpisodeId()).toBeNull();

            // 5-ACCUEIL-REPRENDRE-UN-EPISODE-AU-MENU-233MS-F4: until its own
            // picture, not the late one of the episode before it…
            const second = play(1002);
            service.handleInlinePlaybackStarted(first);
            expect(service.pictureAwaited()).toBe(true);
            service.handleInlinePlaybackStarted(second);
            expect(service.pictureAwaited()).toBe(false);

            // … its failure, or its player closed.
            play(1001);
            service.handleInlinePlaybackFailed();
            expect(service.pictureAwaited()).toBe(false);
            play(1002);
            service.closeInlinePlayer();
            expect(service.pictureAwaited()).toBe(false);
        });

        it('gives way to a newer start and keeps it, an older answer brings the older one back nowhere', async () => {
            const answer = sheet();
            const service = createPage();
            const first = service.playEpisode(episode(1001));
            expect(service.startingEpisodeId()).toBe(1001);
            service.playEpisode(episode(1002));
            expect(service.startingEpisodeId()).toBeNull();
            answer(true);
            await first;
            expect(service.startingEpisodeId()).toBeNull();
            expect(service.inlinePlayback()?.contentInfo).toEqual(
                expect.objectContaining({ contentXtreamId: 1002 })
            );
        });

        it('stops when the page moves on to another series', async () => {
            const answer = sheet();
            const service = createPage();
            const started = service.playEpisode(episode(1001));
            selectedItem.set(seriesView(104));
            service.resetForNewSeries();
            expect(service.startingEpisodeId()).toBeNull();
            answer(true);
            await started;
            expect(service.startingEpisodeId()).toBeNull();
            expect(service.inlinePlayback()).toBeNull();
        });

        it('stops when the player closes', async () => {
            const answer = sheet();
            const service = createPage();
            const started = service.playEpisode(episode(1001));
            answer(true);
            await started;
            expect(service.startingEpisodeId()).toBe(1001);
            service.closeInlinePlayer();
            expect(service.startingEpisodeId()).toBeNull();
        });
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
        // The catalog is told too: the next sheet of the series opens on it.
        expect(showEpisodePosition).toHaveBeenLastCalledWith(
            expect.objectContaining({
                contentXtreamId: 1001,
                playlistId: 'xtream-1',
                positionSeconds: 1499,
            })
        );

        // 3R-RECOMMENCER-PAS-A-ZERO-F1 (Hugo, 22 Dec 2026 at 09:31: « Et me
        // dit recommencer à X heures alors que il doit recommencer à 0 »):
        // played again, a watched episode starts at 0, not at its end.
        service.closeInlinePlayer();
        await service.playEpisode(episode(1001));
        expect(service.inlinePlayback()).toEqual(
            expect.objectContaining({
                startTime: 0,
                knownDurationSeconds: 1500,
            })
        );
    });

    // DEFAUT-VIDEO-DE-REFUS-PLACE-PERDUE-F6: 20 s sent in place of an episode
    // left at 40 min were its place, « seen », and the next one started.
    it('keeps the place and starts no next episode after a refusal clip', async () => {
        const service = createPage();
        await service.playEpisode(episode(1001));
        service.handleInlineTimeUpdate({ currentTime: 2400, duration: 2601 });
        service.closeInlinePlayer();
        savePlaybackPosition.mockClear();

        await service.playEpisode(episode(1001));
        service.handleInlineTimeUpdate({ currentTime: 1, duration: 20 });
        service.handleInlineTimeUpdate({ currentTime: 20, duration: 20 });
        service.handleInlinePlaybackEnded();

        expect(playingId(service)).toBe(1001);
        expect(savePlaybackPosition).not.toHaveBeenCalled();
        expect(service.episodePlaybackPositions().get(1001)).toEqual(
            expect.objectContaining({
                positionSeconds: 2400,
                durationSeconds: 2601,
            })
        );
    });
});

// Idea 130: « Lire localement » plays the downloaded episode in this sheet's
// own player; the provider's plays only what is not on the disk.
describe('a downloaded episode', () => {
    const file = (id: number) => `C:/Films/${id}.mkv`;
    const local = (id: number) =>
        `http://127.0.0.1:50000/film/AAAAAAAAAAAAAAAAAAAAAAAA/${id}.mkv`;
    const settle = () => new Promise((resolve) => setTimeout(resolve));
    const playing = (id: number, copy: object) =>
        expect.objectContaining({
            contentInfo: expect.objectContaining({ contentXtreamId: id }),
            ...copy,
        });

    beforeEach(() => {
        selectedItem.set({
            ...seriesView(103),
            episodes: { '1': [episode(1001), episode(1002), episode(1003)] },
        } as unknown as XtreamSerieDetailsView);
        getDownloadedFilePath.mockImplementation((id: number) =>
            id === 1003 ? undefined : file(id)
        );
        openDownloadHere.mockImplementation(async (path: string) => ({
            success: true,
            url: local(Number(/(\d+)\.mkv$/.exec(path)?.[1])),
        }));
    });

    it('plays from the disk, the next one too while it is there, then from the provider', async () => {
        // Were the place ever asked for it, the file still plays after.
        beforeStart.mockResolvedValueOnce(true);
        const service = createPage();
        await expect(
            service.playDownloaded(episode(1001), file(1001))
        ).resolves.toBe(true);
        expect(service.inlinePlayback()).toEqual(
            playing(1001, { localFile: file(1001), streamUrl: local(1001) })
        );

        service.playNextEpisode();
        await settle();
        expect(service.inlinePlayback()).toEqual(
            playing(1002, { localFile: file(1002), streamUrl: local(1002) })
        );

        service.handleInlinePlaybackEnded();
        expect(service.inlinePlayback()).toEqual(
            playing(1003, {
                streamUrl: 'http://xtream.example/series/1003.mp4',
            })
        );
        expect(service.inlinePlayback()?.localFile).toBeUndefined();
    });

    // Idea 131.
    it('plays one still downloading as it comes, once it is there up to where it goes on from', async () => {
        const service = createPage();
        const arriving = (share: number, status = 'downloading') =>
            getDownloadByContent.mockImplementation((id: number) =>
                id === 1003
                    ? {
                          bytesDownloaded: share * 1000,
                          filePath: file(1003),
                          status,
                          totalBytes: 1000,
                      }
                    : undefined
            );
        service['playbackPositionState'].click([
            [
                1003,
                {
                    contentType: 'episode',
                    contentXtreamId: 1003,
                    durationSeconds: 1000,
                    playlistId: 'xtream-1',
                    positionSeconds: 400,
                },
            ],
        ]);

        for (const [share, status] of [
            [0.44, 'downloading'],
            [0.46, 'paused'],
        ] as const) {
            arriving(share, status);
            await service.playEpisode(episode(1003));
            expect(service.inlinePlayback()).toEqual(
                playing(1003, {
                    streamUrl: 'http://xtream.example/series/1003.mp4',
                })
            );
        }
        arriving(0.46);
        await service.playEpisode(episode(1003));
        expect(service.inlinePlayback()).toEqual(
            playing(1003, { localFile: file(1003), streamUrl: local(1003) })
        );
    });

    it('spins on the row of one still downloading while its file opens, until it plays, is refused, or another starts', async () => {
        const service = createPage();
        getDownloadedFilePath.mockReturnValue(undefined);
        getDownloadByContent.mockImplementation((id: number) => ({
            bytesDownloaded: 500,
            filePath: file(id),
            status: 'downloading',
            totalBytes: 1000,
        }));
        const answers: ((answer: object) => void)[] = [];
        openDownloadHere.mockImplementation(
            () => new Promise((resolve) => answers.push(resolve))
        );

        const played = service.playEpisode(episode(1001));
        expect(service.startingEpisodeId()).toBe(1001);
        answers[0]({ success: true, url: local(1001) });
        await played;
        expect(service.startingEpisodeId()).toBeNull();
        expect(service.inlinePlayback()?.localFile).toBe(file(1001));

        const refused = service.playEpisode(episode(1002));
        expect(service.startingEpisodeId()).toBe(1002);
        const newer = service.playEpisode(episode(1003));
        expect(service.startingEpisodeId()).toBe(1003);
        // The older one's answer leaves the newer one's row alone.
        answers[1]({ success: false });
        await refused;
        expect(service.startingEpisodeId()).toBe(1003);
        answers[2]({ success: false });
        await newer;
        expect(service.startingEpisodeId()).toBeNull();
        expect(service.inlinePlayback()?.localFile).toBeUndefined();
    });

    it('on the phone, plays from its PC each one that is there, from the provider one that is not or is gone (idea 137)', async () => {
        const service = createPage();
        getDownloadedFilePath.mockReturnValue(undefined);
        const pcFilms = TestBed.inject(PcFilmsService);
        pcFilms['list'].set(
            [1001, 1002].map((id) => ({
                id: id + 5000,
                playlistId: 'xtream-1',
                contentType: 'episode' as const,
                xtreamId: id,
                categoryId: 3,
                title: `Episode ${id}`,
                series: { xtreamId: 103, title: 'Series One' },
            }))
        );
        const onPc = (id: number) => ({
            localFile: `pc:${id + 5000}`,
            streamUrl: `http://192.168.1.20:4334/api/pc/${id}.mkv`,
        });
        const provider = (id: number) => ({
            streamUrl: `http://xtream.example/series/${id}.mp4`,
        });
        const open = jest
            .spyOn(pcFilms, 'open')
            .mockImplementation(async ({ xtreamId }) => onPc(xtreamId));

        await service.playEpisode(episode(1001));
        expect(service.inlinePlayback()).toEqual(playing(1001, onPc(1001)));

        open.mockResolvedValueOnce(null);
        service.playNextEpisode();
        await settle();
        expect(service.inlinePlayback()).toEqual(playing(1002, provider(1002)));
        expect(service.inlinePlayback()?.localFile).toBeUndefined();

        await service.playEpisode(episode(1002));
        expect(service.inlinePlayback()).toEqual(playing(1002, onPc(1002)));
        await service.playEpisode(episode(1003));
        expect(service.inlinePlayback()).toEqual(playing(1003, provider(1003)));
        expect(open).toHaveBeenCalledTimes(3);
        expect(openDownloadHere).not.toHaveBeenCalled();
    });

    it('leaves to Windows a file it cannot open, and to the provider the next one gone from the disk', async () => {
        const service = createPage();
        const refused = { success: false, error: 'File not found' };
        openDownloadHere.mockResolvedValueOnce(refused);
        await expect(
            service.playDownloaded(episode(1001), file(1001))
        ).resolves.toBe(false);
        expect(service.inlinePlayback()).toBeNull();

        await service.playDownloaded(episode(1001), file(1001));
        openDownloadHere.mockResolvedValueOnce(refused);
        service.playNextEpisode();
        await settle();
        expect(service.inlinePlayback()).toEqual(
            playing(1002, {
                streamUrl: 'http://xtream.example/series/1002.mp4',
            })
        );
    });

    it('gives way to a newer start while its file opens', async () => {
        let open!: (answer: object) => void;
        openDownloadHere.mockReturnValueOnce(
            new Promise((resolve) => (open = resolve))
        );
        const service = createPage();
        const started = service.playDownloaded(episode(1001), file(1001));
        await service.playEpisode(episode(1002));
        open({ success: true, url: local(1001) });
        await expect(started).resolves.toBe(true);
        expect(service.inlinePlayback()).toEqual(
            playing(1002, {
                streamUrl: 'http://xtream.example/series/1002.mp4',
            })
        );
    });
});

// « Changer de source tout seul » for the series too (Hugo, 31 Dec 2026 at
// 19:12, #1202: « 2 oui »): the films' own rules, on the series' page.
describe('an episode that does not play, and the other copies of its series', () => {
    const OWN = 'http://xtream.example/series/1001.mp4';
    const OWN_NEXT = 'http://xtream.example/series/1002.mp4';
    const settle = () => new Promise((resolve) => setTimeout(resolve));
    const playing = (service: SerialDetailsPlaybackService) =>
        service.inlinePlayback()?.streamUrl;
    let sheets: Record<string, SeriesCopy>;
    /** « Annuler », under the last message. */
    let undo: Subject<void>;

    /** An account that has the series, and its files by season and number. */
    function account(
        playlistId: string,
        files: Record<string, number>,
        info: SeriesCopy['info'] = {}
    ): VodSourceCandidate {
        sheets[playlistId] = {
            playlist: { id: playlistId, userAgent: `${playlistId}-agent` },
            info,
            episodeAt: (season: number, number: number) => {
                const id = files[`${season}:${number}`];
                return id
                    ? {
                          episode: { ...episode(id), episode_num: number },
                          streamUrl: `http://${playlistId}.example/${id}.mkv`,
                      }
                    : null;
            },
        } as unknown as SeriesCopy;
        return {
            id: `${playlistId}:xtream:900`,
            playlistId,
            playlistName: playlistId,
            portalType: 'xtream',
            contentId: 900,
            rawTitle: 'Example',
            matchConfidence: 'exact',
        };
    }

    /** The page plays the episode; these accounts have the series too. */
    async function plays(
        ...sources: VodSourceCandidate[]
    ): Promise<SerialDetailsPlaybackService> {
        discover.mockResolvedValue({ sources });
        const service = createPage();
        await service.playEpisode(episode(1001));
        return service;
    }

    async function fails(service: SerialDetailsPlaybackService) {
        service.handleInlinePlaybackFailed();
        await settle();
    }

    const pictureComes = (service: SerialDetailsPlaybackService) =>
        service.handleInlinePlaybackStarted(
            service.inlinePlayback() as ResolvedPortalPlayback
        );
    const reaches = (page: SerialDetailsPlaybackService, currentTime: number) =>
        page.handleInlineTimeUpdate({ currentTime, duration: 1500 });

    /** The next answer of this mock waits until the test gives it. */
    function held<T>(mock: jest.Mock): (answer: T) => void {
        let give!: (answer: T) => void;
        mock.mockReturnValueOnce(new Promise<T>((done) => (give = done)));
        return give;
    }

    beforeEach(() => {
        sheets = {};
        readSeries.mockImplementation(
            async ({ playlistId }: VodSourceCandidate) =>
                sheets[playlistId] ?? null
        );
        openMessage.mockImplementation(() => {
            undo = new Subject<void>();
            return { onAction: () => undo };
        });
        selectedItem.set({
            ...seriesView(103),
            info: { name: 'Example' },
        } as unknown as XtreamSerieDetailsView);
    });

    it.each([
        ['never starts', null, 0],
        ['falls in the middle', 62.7, 62],
    ])(
        'goes on in another copy at the same second when it %s, and says so',
        async (_what, reached, startTime) => {
            const service = await plays(account('other', { '1:1': 2001 }));
            if (reached !== null) reaches(service, reached);

            await fails(service);

            expect(discover).toHaveBeenCalledWith(
                expect.objectContaining({
                    kind: 'series',
                    title: 'Example',
                    currentPlaylistId: 'xtream-1',
                    currentContentId: 103,
                })
            );
            // The place and the history stay this series'; what is read, and
            // how, is the copy's.
            expect(service.inlinePlayback()).toEqual(
                expect.objectContaining({
                    streamUrl: 'http://other.example/2001.mkv',
                    startTime,
                    userAgent: 'other-agent',
                    contentInfo: expect.objectContaining({
                        playlistId: 'xtream-1',
                        contentXtreamId: 1001,
                        seriesXtreamId: 103,
                    }),
                    readFrom: expect.objectContaining({
                        playlistId: 'other',
                        contentXtreamId: 2001,
                        seriesXtreamId: 900,
                    }),
                })
            );
            expect(service.inlineEpisodeState()?.next?.id).toBe('1002');
            expect(openMessage).toHaveBeenCalledTimes(1);
        }
    );

    it('tries each copy once, the ones that fail in turn, then stops there', async () => {
        const service = await plays(
            account('silent', {}),
            account('first', { '1:1': 2001 }),
            account('second', { '1:1': 3001 })
        );
        await fails(service);
        expect(playing(service)).toBe('http://first.example/2001.mkv');
        await fails(service);
        expect(playing(service)).toBe('http://second.example/3001.mkv');
        await fails(service);
        expect(playing(service)).toBe('http://second.example/3001.mkv');
        expect(openMessage).toHaveBeenCalledTimes(2);
        // This device's lists are read once for the visit.
        expect(discover).toHaveBeenCalledTimes(1);

        // « Réessayer » is a start of his: every copy is there again.
        await service.playEpisode(episode(1001));
        expect(playing(service)).toBe(OWN);
        await fails(service);
        expect(playing(service)).toBe('http://first.example/2001.mkv');
        expect(discover).toHaveBeenCalledTimes(1);
    });

    it('never guesses an episode: two under its number, it stays where it is', async () => {
        selectedItem.set({
            ...seriesView(103),
            episodes: {
                '1': [episode(1001), { ...episode(1002), episode_num: 1 }],
            },
        } as unknown as XtreamSerieDetailsView);
        const service = await plays(account('other', { '1:1': 2001 }));
        await fails(service);
        expect(playing(service)).toBe(OWN);
        expect(openMessage).not.toHaveBeenCalled();
    });

    const of = (releaseDate: string, tmdb?: string) => ({ releaseDate, tmdb });
    it.each([
        ['another number', { tmdb: '4556' }, { tmdb_id: 999 }, false],
        ['its number', of('2001-10-02', '45'), of('2026-02-25', '45'), true],
        ['another year', of('2001-10-02'), of('2026-02-25'), false],
        ['the year next to it', of('2001-12-30'), of('2002-01-03'), true],
        ['nothing', of('2001-10-02'), {}, true],
    ])(
        'tells two series of one name apart: %s',
        async (_what, open, copy, same) => {
            selectedItem.set({
                ...seriesView(103),
                info: { name: 'Example', ...open },
            } as unknown as XtreamSerieDetailsView);
            const service = await plays(
                account('other', { '1:1': 2001 }, copy as SeriesCopy['info'])
            );
            await fails(service);
            expect(playing(service)).toBe(
                same ? 'http://other.example/2001.mkv' : OWN
            );
        }
    );

    it('tries nothing with the setting off, without Internet, or for a file of the disk', async () => {
        const other = account('other', { '1:1': 2001 });
        let service = await plays(other);
        patchState(unprotected(TestBed.inject(SettingsStore)), {
            autoFailover: false,
        });
        void service.askNextCopyAhead();
        await fails(service);
        expect(playing(service)).toBe(OWN);

        service = await plays(other);
        const online = jest
            .spyOn(TestBed.inject(NetworkStatusService), 'check')
            .mockReturnValue(false);
        void service.askNextCopyAhead();
        await fails(service);
        expect(playing(service)).toBe(OWN);
        expect(readSeries).not.toHaveBeenCalled();
        // Back: no copy was spent meanwhile.
        online.mockReturnValue(true);
        await fails(service);
        expect(playing(service)).toBe('http://other.example/2001.mkv');

        discover.mockClear();
        const disk = 'http://127.0.0.1:50000/film/1001.mkv';
        openDownloadHere.mockResolvedValue({ success: true, url: disk });
        service = createPage();
        await service.playDownloaded(episode(1001), 'C:/Films/1001.mkv');
        void service.askNextCopyAhead();
        await fails(service);
        expect(playing(service)).toBe(disk);
        expect(discover).not.toHaveBeenCalled();
    });

    it('takes the next episodes from the copy that plays, asked once, and from the series where it has none', async () => {
        selectedItem.set({
            ...seriesView(103),
            episodes: { '1': [episode(1001), episode(1002), episode(1003)] },
        } as unknown as XtreamSerieDetailsView);
        const service = await plays(
            account('other', { '1:1': 2001, '1:2': 2002 })
        );
        await fails(service);
        pictureComes(service);
        service.playNextEpisode();
        expect(playing(service)).toBe('http://other.example/2002.mkv');
        // Cut, the series he opened would follow: its page is here already.
        await service.askNextCopyAhead();
        expect(readSeries).toHaveBeenCalledTimes(1);
        // It falls there too: the series he opened is a copy like another.
        await fails(service);
        expect(playing(service)).toBe(OWN_NEXT);

        pictureComes(service);
        service.playPreviousEpisode();
        expect(playing(service)).toBe(OWN);
    });

    it('goes back to the series for the next episode after a copy that never showed a picture', async () => {
        const service = await plays(
            account('other', { '1:1': 2001, '1:2': 2002 })
        );
        await fails(service);
        service.playNextEpisode();
        expect(playing(service)).toBe(OWN_NEXT);
    });

    it('« Annuler » goes back to the copy before, at the second reached, and keeps it', async () => {
        const service = await plays(
            account('other', { '1:1': 2001, '1:2': 2002 })
        );
        await fails(service);
        pictureComes(service);
        reaches(service, 95);
        undo.next();
        await settle();
        expect(service.inlinePlayback()).toEqual(
            expect.objectContaining({ streamUrl: OWN, startTime: 95 })
        );
        // Going back is not another switch to announce.
        expect(openMessage).toHaveBeenCalledTimes(1);
        service.playNextEpisode();
        expect(playing(service)).toBe(OWN_NEXT);
    });

    it('« Annuler » opens nothing once the player is closed', async () => {
        const service = await plays(account('other', { '1:1': 2001 }));
        await fails(service);
        service.closeInlinePlayer();
        undo.next();
        await settle();
        expect(service.inlinePlayback()).toBeNull();
    });

    type Page = SerialDetailsPlaybackService;
    it.each([
        [
            'the player closes',
            (page: Page) => page.closeInlinePlayer(),
            undefined,
        ],
        ['the page is left', () => TestBed.resetTestingModule(), OWN],
        [
            'he starts another episode',
            (page: Page) => void page.playEpisode(episode(1002)),
            OWN_NEXT,
        ],
        ['the same one plays again', (page: Page) => reaches(page, 5), OWN],
    ])(
        'drops the copy it looks for as soon as %s',
        async (_what, happens, left) => {
            const service = await plays();
            const found = held<{ sources: VodSourceCandidate[] }>(discover);
            void service.askNextCopyAhead();
            await fails(service);
            happens(service);
            found({ sources: [account('other', { '1:1': 2001 })] });
            await settle();
            expect(playing(service)).toBe(left);
            expect(readSeries).not.toHaveBeenCalled();
            expect(openMessage).not.toHaveBeenCalled();
        }
    );

    it('never opens « Compte plein » for a copy he did not ask for, and spends none on it', async () => {
        const service = await plays(account('other', { '1:1': 2001 }));
        beforeStart.mockResolvedValueOnce(false);
        await fails(service);
        expect(beforeStart).toHaveBeenLastCalledWith(
            expect.objectContaining({ id: 'other' }),
            'http://other.example/2001.mkv',
            { still: expect.any(Function), unasked: true }
        );
        expect(playing(service)).toBe(OWN);
        expect(openMessage).not.toHaveBeenCalled();
        expect(service.startingEpisodeId()).toBeNull();

        // The place is free again: the same copy goes on.
        await fails(service);
        expect(playing(service)).toBe('http://other.example/2001.mkv');
        // « Annuler » is a click: it may ask.
        undo.next();
        await settle();
        expect(beforeStart.mock.calls.slice(-1)[0][2].unasked).toBeUndefined();
        expect(playing(service)).toBe(OWN);
    });

    it('starts nothing when the player closes while the account of the copy answers', async () => {
        const service = await plays(account('other', { '1:1': 2001 }));
        const answer = held<boolean>(beforeStart);
        await fails(service);
        const { still } = beforeStart.mock.calls.slice(-1)[0][2];
        expect(still()).toBe(true);
        service.closeInlinePlayer();
        expect(still()).toBe(false);
        answer(true);
        await settle();
        expect(service.inlinePlayback()).toBeNull();
    });

    it('asks the copy that follows for its page as soon as the episode is cut, and goes on with that answer', async () => {
        const service = await plays(account('other', { '1:1': 2001 }));
        // An account that says nothing is asked again.
        readSeries.mockResolvedValueOnce(null);
        await service.askNextCopyAhead();
        const answer = held<SeriesCopy>(readSeries);
        void service.askNextCopyAhead();
        await settle();
        expect(readSeries).toHaveBeenCalledTimes(2);
        // Its page only: no place is asked, nothing starts.
        expect(beforeStart).toHaveBeenCalledTimes(1);
        expect(playing(service)).toBe(OWN);

        // The episode does not come back, and the account still answers.
        await fails(service);
        answer(sheets['other']);
        await settle();
        expect(playing(service)).toBe('http://other.example/2001.mkv');
        expect(readSeries).toHaveBeenCalledTimes(2);

        // Cut there too, no copy is left to ask for.
        await service.askNextCopyAhead();
        expect(readSeries).toHaveBeenCalledTimes(2);
    });

    it('looks for the copies of a start still without a picture, so that its player waits less', async () => {
        jest.useFakeTimers();
        try {
            const other = account('other', { '1:1': 2001 });
            const service = await plays(other);
            expect(service.anotherCopyFollows()).toBe(false);
            await jest.advanceTimersByTimeAsync(LOOK_FOR_COPIES_AFTER_MS - 1);
            expect(discover).not.toHaveBeenCalled();
            await jest.advanceTimersByTimeAsync(1);
            expect(discover).toHaveBeenCalledTimes(1);
            expect(service.anotherCopyFollows()).toBe(true);
            // Never a provider for that.
            expect(readSeries).not.toHaveBeenCalled();

            // A start that goes well pays nothing.
            discover.mockClear();
            const fast = await plays(other);
            pictureComes(fast);
            await jest.advanceTimersByTimeAsync(LOOK_FOR_COPIES_AFTER_MS * 2);
            expect(discover).not.toHaveBeenCalled();
        } finally {
            jest.useRealTimers();
        }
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
