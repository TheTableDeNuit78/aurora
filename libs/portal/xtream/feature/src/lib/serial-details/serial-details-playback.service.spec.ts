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
    PlaybackPositionRuntimeBridgeService,
    SettingsStore,
    TvCastService,
} from '@iptvnator/services';
import { patchState } from '@ngrx/signals';
import { unprotected } from '@ngrx/signals/testing';
import type {
    ExternalPlayerSession,
    ResolvedPortalPlayback,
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

/** The series on screen; the component feeds it from the store. */
const selectedItem = signal<XtreamSerieDetailsView | null>(null);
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
            const started = service.playEpisode(episode(1001));
            expect(service.startingEpisodeId()).toBe(1001);
            answer(false);
            await started;
            expect(service.startingEpisodeId()).toBeNull();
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

        it('never spins for a start that asks nothing: it plays in the same tick', () => {
            const service = createPage();
            service.playEpisode(episode(1001));
            expect(service.inlinePlayback()?.contentInfo).toEqual(
                expect.objectContaining({ contentXtreamId: 1001 })
            );
            expect(service.startingEpisodeId()).toBeNull();
        });

        it('gives way to a newer start, and an older answer brings it back nowhere', async () => {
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
