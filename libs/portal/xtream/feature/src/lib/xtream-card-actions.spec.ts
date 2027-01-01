import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util';
import {
    XtreamApiService,
    XtreamKeptSheets,
    XtreamStore,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import { DownloadsService } from '@iptvnator/services';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { createXtreamCardActions } from './xtream-card-actions';

/**
 * C75 A (Hugo, 19 Nov 2026 at 14:29): the rows the old film card's menu had
 * besides the favourites (`films.md` § 3.2) — « Marquer comme vu »,
 * « Copier le lien du flux », « Télécharger » — each on what the film's page
 * already does: the shared watched toggle, the stream URL its player opens,
 * and the desktop app's downloads.
 */
describe('createXtreamCardActions', () => {
    const type = signal<string | null>('vod');
    const playlist = signal<Record<string, unknown> | null>({
        id: 'account-1',
        serverUrl: 'http://host',
        username: 'u',
        password: 'p',
    });
    const positions = signal(new Map<string, PlaybackPositionData>());
    /** The account's films, as its cards read them. */
    const films = signal<readonly object[]>([]);
    const positionsLoadState = signal('ready');
    const positionsPlaylistId = signal<string | null>('account-1');
    /** As the store: the film's row, on the account the rows are of. */
    const showFilmPosition = (
        playlistId: string,
        id: number,
        row: PlaybackPositionData | null
    ): void => {
        if (playlistId !== positionsPlaylistId()) return;
        const rows = new Map(positions());
        if (row) rows.set(`vod_${id}`, row);
        else rows.delete(`vod_${id}`);
        positions.set(rows);
    };
    const loadAllPositions = jest.fn(async () => undefined);
    const savePlaybackPositionOrThrow = jest.fn(async () => undefined);
    const clearPlaybackPositionOrThrow = jest.fn(async () => undefined);
    const getVodInfo = jest.fn();
    /** What the card's hover brought; undefined: nothing. */
    const answerJustAhead = jest.fn();
    // The real rule: the row's own container, else nothing to build from.
    const constructVodUrl = jest.fn(
        (
            _credentials: unknown,
            item: {
                stream_id?: number;
                container_extension?: string;
                movie_data?: {
                    stream_id?: number;
                    container_extension?: string;
                };
            }
        ) => {
            const row = item.movie_data ?? item;
            return row.stream_id && row.container_extension
                ? `http://host/movie/u/p/${row.stream_id}.${row.container_extension}`
                : '';
        }
    );
    const open = jest.fn();
    const isAvailable = signal(true);
    const writeText = jest.fn(async () => undefined);
    const watchedRow = (id: number): PlaybackPositionData => ({
        contentXtreamId: id,
        contentType: 'vod',
        positionSeconds: 5400,
        durationSeconds: 5400,
        playlistId: 'account-1',
    });
    const settle = async (): Promise<void> => {
        for (let turn = 0; turn < 3; turn += 1) {
            await new Promise((resolve) => setTimeout(resolve));
        }
    };
    const create = () =>
        TestBed.runInInjectionContext(() => createXtreamCardActions(type));

    beforeEach(() => {
        type.set('vod');
        playlist.set({
            id: 'account-1',
            serverUrl: 'http://host',
            username: 'u',
            password: 'p',
        });
        positions.set(new Map());
        films.set([]);
        positionsLoadState.set('ready');
        positionsPlaylistId.set('account-1');
        isAvailable.set(true);
        for (const mock of [
            loadAllPositions,
            savePlaybackPositionOrThrow,
            clearPlaybackPositionOrThrow,
            getVodInfo,
            answerJustAhead,
            open,
            writeText,
        ])
            mock.mockReset();
        constructVodUrl.mockClear();
        // The failures below are logged on purpose.
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText },
        });
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: playlist,
                        playbackPositions: positions,
                        vodStreams: films,
                        vodStreamsPlaylistId: signal('account-1'),
                        serialStreams: signal([]),
                        positionsLoadState,
                        positionsPlaylistId,
                        showFilmPosition,
                        loadAllPositions,
                    },
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: {
                        savePlaybackPositionOrThrow,
                        clearPlaybackPositionOrThrow,
                    },
                },
                { provide: XtreamApiService, useValue: { getVodInfo } },
                { provide: XtreamKeptSheets, useValue: { answerJustAhead } },
                { provide: XtreamUrlService, useValue: { constructVodUrl } },
                { provide: MatSnackBar, useValue: { open } },
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'fr',
                        instant: (key: string, params?: object) =>
                            params ? `${key} ${JSON.stringify(params)}` : key,
                    },
                },
                { provide: DownloadsService, useValue: { isAvailable } },
            ],
        });
    });

    afterEach(() => jest.restoreAllMocks());

    it('offers its rows on Films only, and « Télécharger » only in the desktop app', () => {
        const actions = create();
        expect(actions.supported()).toBe(true);
        expect(actions.canDownload()).toBe(true);

        isAvailable.set(false);
        expect(actions.canDownload()).toBe(false);

        isAvailable.set(true);
        type.set('series');
        expect(actions.supported()).toBe(false);
        expect(actions.canDownload()).toBe(false);
        type.set('live');
        expect(actions.supported()).toBe(false);
    });

    it("reads a film's watched state from the account's positions, and when it can change", () => {
        positions.set(
            new Map([
                ['vod_11', watchedRow(11)],
                ['vod_12', { ...watchedRow(12), positionSeconds: 300 }],
            ])
        );
        const actions = create();
        expect(actions.isWatched({ xtream_id: 11 })).toBe(true);
        expect(actions.isWatched({ xtream_id: 12 })).toBe(false);
        expect(actions.isWatched({ xtream_id: 13 })).toBe(false);
        expect(actions.canToggleWatched({ xtream_id: 13 })).toBe(true);

        // Not read yet for this account: the row would offer the wrong way.
        positionsLoadState.set('loading');
        expect(actions.canToggleWatched({ xtream_id: 13 })).toBe(false);
        positionsLoadState.set('ready');
        positionsPlaylistId.set('account-2');
        expect(actions.canToggleWatched({ xtream_id: 13 })).toBe(false);
        positionsPlaylistId.set('account-1');

        // Tripwire (3R-LECTEURS-P18F-2-3): every film plays in the app, so
        // the card no longer reads an MPV/VLC session — one still reported
        // on this film greys nothing.
        expect(actions.canToggleWatched({ xtream_id: 11 })).toBe(true);
        expect(actions.canToggleWatched({ xtream_id: 13 })).toBe(true);
        expect(actions.canToggleWatched({ title: 'no id' })).toBe(false);
    });

    it('marks a film watched at the click as its page does, then names it as its card does and refreshes the cards', async () => {
        let written: () => void = () => undefined;
        savePlaybackPositionOrThrow.mockReturnValueOnce(
            new Promise((resolve) => {
                written = () => resolve(undefined);
            })
        );
        const actions = create();
        const dune = { xtream_id: 11, title: 'FR - Dune (2021)' };
        const marking = actions.toggleWatched(dune);
        expect(actions.isWatched(dune)).toBe(true);
        expect(open).not.toHaveBeenCalled();
        // Another card meanwhile: refused, and it takes neither the name
        // nor the row of the one being written.
        await expect(
            actions.toggleWatched({ xtream_id: 12, title: 'Heat' })
        ).resolves.toBe(false);
        written();
        await expect(marking).resolves.toBe(true);

        expect(savePlaybackPositionOrThrow).toHaveBeenCalledWith(
            'account-1',
            expect.objectContaining({
                contentXtreamId: 11,
                contentType: 'vod',
                activityAction: 'mark-watched',
                playlistId: 'account-1',
            })
        );
        expect(open).toHaveBeenCalledWith(
            'WORKSPACE.CARD_MENU.MARKED_WATCHED {"name":"Dune (2021)"}',
            undefined,
            { duration: 5000, panelClass: 'app-toast' }
        );
        await settle();
        expect(loadAllPositions).toHaveBeenCalledWith('account-1');
    });

    it('marks a film an MPV/VLC session still reports: the card no longer reads one (3R-LECTEURS-P18F-2-3)', async () => {
        const actions = create();
        await expect(
            actions.toggleWatched({ xtream_id: 11, title: 'Dune' })
        ).resolves.toBe(true);

        expect(savePlaybackPositionOrThrow).toHaveBeenCalledTimes(1);
        expect(savePlaybackPositionOrThrow).toHaveBeenCalledWith(
            'account-1',
            expect.objectContaining({
                contentXtreamId: 11,
                activityAction: 'mark-watched',
            })
        );
    });

    it('unmarks a watched film, forgetting its row, with the country that tells it apart', async () => {
        // The same year: only the country tells them apart, as on the cards.
        const american = { xtream_id: 11, title: 'FR - Dune (US) (2021)' };
        films.set([american, { title: 'FR - Dune (GB) (2021)' }]);
        positions.set(new Map([['vod_11', watchedRow(11)]]));
        const actions = create();
        await actions.toggleWatched(american);

        expect(clearPlaybackPositionOrThrow).toHaveBeenCalledWith(
            'account-1',
            11,
            'vod'
        );
        expect(savePlaybackPositionOrThrow).not.toHaveBeenCalled();
        expect(open).toHaveBeenCalledWith(
            'WORKSPACE.CARD_MENU.MARKED_UNWATCHED {"name":"Dune (États-Unis) (2021)"}',
            undefined,
            { duration: 5000, panelClass: 'app-toast' }
        );
    });

    it('gives the card back and says so when the write failed, and refreshes nothing', async () => {
        savePlaybackPositionOrThrow.mockRejectedValue(new Error('disk'));
        const actions = create();
        await expect(
            actions.toggleWatched({ xtream_id: 11, title: 'Dune' })
        ).resolves.toBe(false);

        expect(actions.isWatched({ xtream_id: 11 })).toBe(false);
        expect(open).toHaveBeenCalledWith(
            'XTREAM.MOVIE_WATCH_UPDATE_FAILED',
            undefined,
            { duration: 5000, panelClass: 'app-toast' }
        );
        await settle();
        expect(loadAllPositions).not.toHaveBeenCalled();
    });

    it('writes nothing on a series, nor before the positions are read', async () => {
        const actions = create();
        positionsLoadState.set('loading');
        await expect(
            actions.toggleWatched({ xtream_id: 11, title: 'Dune' })
        ).resolves.toBe(false);
        positionsLoadState.set('ready');
        type.set('series');
        await expect(
            actions.toggleWatched({ xtream_id: 11, title: 'Dark' })
        ).resolves.toBe(false);
        expect(savePlaybackPositionOrThrow).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
    });

    it("copies the link the film's player opens: the row's own container, else the one its hovered card brought, else the provider's", async () => {
        const actions = create();
        await expect(
            actions.copyLink({
                xtream_id: 11,
                stream_id: 11,
                container_extension: 'mkv',
            })
        ).resolves.toBe(true);
        expect(writeText).toHaveBeenLastCalledWith(
            'http://host/movie/u/p/11.mkv'
        );
        expect(answerJustAhead).not.toHaveBeenCalled();

        // The account's rows keep no container: the card's hover asked the
        // provider for it, not asked twice (5-FILMS-COPIER-LIEN-DEJA-SU-F4).
        answerJustAhead.mockResolvedValueOnce(
            JSON.stringify({
                movie_data: { stream_id: 13, container_extension: 'avi' },
            })
        );
        await expect(
            actions.copyLink({ xtream_id: 13, title: 'Ronin' })
        ).resolves.toBe(true);
        expect(answerJustAhead).toHaveBeenLastCalledWith(
            'vod',
            'account-1',
            13
        );
        expect(writeText).toHaveBeenLastCalledWith(
            'http://host/movie/u/p/13.avi'
        );
        expect(getVodInfo).not.toHaveBeenCalled();

        // No hover brought it: the provider says it.
        getVodInfo.mockResolvedValue({
            movie_data: { stream_id: 12, container_extension: 'mp4' },
        });
        await expect(
            actions.copyLink({ xtream_id: 12, title: 'Heat' })
        ).resolves.toBe(true);
        expect(getVodInfo).toHaveBeenCalledWith(
            {
                serverUrl: 'http://host',
                username: 'u',
                password: 'p',
                userAgent: undefined,
                allowedOutputFormats: undefined,
            },
            12
        );
        expect(writeText).toHaveBeenLastCalledWith(
            'http://host/movie/u/p/12.mp4'
        );
        expect(open).toHaveBeenLastCalledWith(
            'WORKSPACE.CARD_MENU.LINK_COPIED',
            undefined,
            { duration: 3000, panelClass: 'app-toast' }
        );

        // In the phone's app, Android says it: ours would lie under its words.
        open.mockClear();
        const page = globalThis as { AuroraPhone?: unknown };
        page.AuroraPhone = { tell: jest.fn(), android: 36 };
        try {
            await expect(
                actions.copyLink({ xtream_id: 12, title: 'Heat' })
            ).resolves.toBe(true);
        } finally {
            delete page.AuroraPhone;
        }
        expect(open).not.toHaveBeenCalled();
    });

    it('asks for the link as the menu opens, and nothing more at the click', async () => {
        const heat = { xtream_id: 12, title: 'Heat' };
        getVodInfo.mockResolvedValue({
            movie_data: { stream_id: 12, container_extension: 'mp4' },
        });
        const actions = create();
        actions.prepareLink?.(heat);
        await settle();
        expect(getVodInfo).toHaveBeenCalledTimes(1);
        // Nobody asked for the link yet: its failure has no toast
        // (DEFAUT-FICHE-D-AVANCE-MESSAGE-ERREUR-F3).
        expect(getVodInfo).toHaveBeenLastCalledWith(expect.anything(), 12, {
            suppressErrorLog: true,
        });
        await expect(actions.copyLink(heat)).resolves.toBe(true);
        expect(getVodInfo).toHaveBeenCalledTimes(1);
        expect(writeText).toHaveBeenLastCalledWith(
            'http://host/movie/u/p/12.mp4'
        );

        // Another film, or this one in another account: asked for itself.
        await expect(actions.copyLink({ xtream_id: 13 })).resolves.toBe(false);
        expect(getVodInfo).toHaveBeenCalledTimes(2);
        playlist.update((account) => ({ ...account, id: 'account-2' }));
        await expect(actions.copyLink(heat)).resolves.toBe(true);
        expect(getVodInfo).toHaveBeenCalledTimes(3);

        // It failed while the menu was open: the click asks again.
        getVodInfo.mockRejectedValueOnce(new Error('offline'));
        actions.prepareLink?.(heat);
        await settle();
        expect(getVodInfo).toHaveBeenCalledTimes(4);
        await expect(actions.copyLink(heat)).resolves.toBe(true);
        expect(getVodInfo).toHaveBeenCalledTimes(5);

        // The row's own container, or a series: nothing to ask for.
        actions.prepareLink?.({
            xtream_id: 11,
            stream_id: 11,
            container_extension: 'mkv',
        });
        type.set('series');
        actions.prepareLink?.(heat);
        await settle();
        expect(getVodInfo).toHaveBeenCalledTimes(5);
    });

    it('says the copy failed when no link comes, and copies nothing', async () => {
        getVodInfo.mockRejectedValue(new Error('offline'));
        const actions = create();
        await expect(
            actions.copyLink({ xtream_id: 12, title: 'Heat' })
        ).resolves.toBe(false);
        // The provider names another film: never its link.
        getVodInfo.mockResolvedValue({
            movie_data: { stream_id: 99, container_extension: 'mp4' },
        });
        await expect(actions.copyLink({ xtream_id: 12 })).resolves.toBe(false);
        expect(getVodInfo).toHaveBeenCalledTimes(2);
        // Nor from what the card's hover brought.
        answerJustAhead.mockResolvedValueOnce(
            JSON.stringify({
                movie_data: { stream_id: 99, container_extension: 'mp4' },
            })
        );
        await expect(actions.copyLink({ xtream_id: 12 })).resolves.toBe(false);
        // The hover ran out of time: said at once, not asked for 30 s more.
        answerJustAhead.mockRejectedValueOnce(
            new Error('timeout of 30000ms exceeded')
        );
        await expect(actions.copyLink({ xtream_id: 12 })).resolves.toBe(false);
        expect(getVodInfo).toHaveBeenCalledTimes(2);
        playlist.set(null);
        await expect(
            actions.copyLink({
                xtream_id: 11,
                stream_id: 11,
                container_extension: 'mkv',
            })
        ).resolves.toBe(false);

        expect(writeText).not.toHaveBeenCalled();
        expect(open).toHaveBeenCalledTimes(5);
        expect(open).toHaveBeenLastCalledWith(
            'DOWNLOADS.URL_COPY_FAILED',
            undefined,
            { duration: 3000, panelClass: 'app-toast' }
        );
    });
});
