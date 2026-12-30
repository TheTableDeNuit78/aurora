import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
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
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { FilmAhead } from '@iptvnator/ui/playback';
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
            const [, stands, draw, replaced] =
                startFilm.mock.calls.slice(-1)[0];
            return { stands, draw, replaced };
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

        // 5-EPISODE-VOISIN-DEMANDE-APRES-LE-DESSIN-F2: the one its player
        // reads goes for the next, none before a first player.
        expect(second.replaced).toBeUndefined();
        // The one drawn failed: not the one on its way.
        const third = play(1001);
        expect(third.replaced).toBe(service.inlinePlayback()?.streamUrl);
        expect(third.replaced).toMatch(/1002\.mp4$/);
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
