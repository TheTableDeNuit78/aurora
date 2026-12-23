import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util';
import { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { SerialDetailsSeasonWatchService } from './serial-details-season-watch.service';

describe('SerialDetailsSeasonWatchService', () => {
    let service: SerialDetailsSeasonWatchService;
    const savePlaybackPositionsBatch = jest.fn();
    const clearPlaybackPositionsBatch = jest.fn();
    const snackBarOpen = jest.fn();
    /** Ends the click: the rows shown are the saved ones again. */
    const written = jest.fn();
    const state = {
        click: jest.fn(() => written),
        updateMany: jest.fn(),
        removeMany: jest.fn(),
    };

    const position = (contentXtreamId: number): PlaybackPositionData => ({
        contentXtreamId,
        contentType: 'episode',
        seriesXtreamId: 20,
        seasonNumber: 1,
        episodeNumber: contentXtreamId % 100,
        positionSeconds: 2700,
        durationSeconds: 2700,
        playlistId: 'playlist-1',
    });

    const markRequest = (ids: number[]) => ({
        markWatched: true,
        requests: ids.map((id) => ({
            contentXtreamId: id,
            nextPosition: position(id),
        })),
    });

    const clearRequest = (ids: number[]) => ({
        markWatched: false,
        requests: ids.map((id) => ({
            contentXtreamId: id,
            nextPosition: null,
        })),
    });

    beforeEach(() => {
        jest.clearAllMocks();
        savePlaybackPositionsBatch.mockResolvedValue(undefined);
        clearPlaybackPositionsBatch.mockResolvedValue(undefined);
        TestBed.configureTestingModule({
            providers: [
                SerialDetailsSeasonWatchService,
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: {
                        savePlaybackPositionsBatch,
                        clearPlaybackPositionsBatch,
                    },
                },
                { provide: MatSnackBar, useValue: { open: snackBarOpen } },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string, params?: object) =>
                            params ? `${key}:${JSON.stringify(params)}` : key,
                    },
                },
            ],
        });
        service = TestBed.inject(SerialDetailsSeasonWatchService);
    });

    it('marks a season through one batch save with season feedback', async () => {
        const marking = service.handle(
            markRequest([101, 102]),
            'playlist-1',
            state,
            () => true,
            'season'
        );
        // Shown at the click, said once written (5-VU-AU-CLIC-F4).
        expect(state.click).toHaveBeenCalledWith([
            [101, position(101)],
            [102, position(102)],
        ]);
        expect(snackBarOpen).not.toHaveBeenCalled();

        expect(await marking).toBe(true);
        expect(written).toHaveBeenCalledTimes(1);
        expect(savePlaybackPositionsBatch).toHaveBeenCalledWith('playlist-1', [
            expect.objectContaining({ contentXtreamId: 101 }),
            expect.objectContaining({ contentXtreamId: 102 }),
        ]);
        expect(state.updateMany).toHaveBeenCalledTimes(1);
        expect(snackBarOpen).toHaveBeenCalledWith(
            'XTREAM.SEASON_MARKED_WATCHED:{"count":2}',
            undefined,
            { duration: 5000 }
        );
    });

    it('reuses the scope-generic marked key for a series mark', async () => {
        await service.handle(
            markRequest([101, 201]),
            'playlist-1',
            state,
            () => true,
            'series'
        );

        expect(snackBarOpen).toHaveBeenCalledWith(
            'XTREAM.SEASON_MARKED_WATCHED:{"count":2}',
            undefined,
            { duration: 5000 }
        );
    });

    it('unmarks a series through one batch clear with series feedback', async () => {
        const persisted = await service.handle(
            clearRequest([101, 201]),
            'playlist-1',
            state,
            () => true,
            'series'
        );

        expect(persisted).toBe(true);
        expect(clearPlaybackPositionsBatch).toHaveBeenCalledWith('playlist-1', [
            { contentXtreamId: 101, contentType: 'episode' },
            { contentXtreamId: 201, contentType: 'episode' },
        ]);
        expect(state.click).toHaveBeenCalledWith([
            [101, null],
            [201, null],
        ]);
        expect(state.removeMany).toHaveBeenCalledWith([101, 201]);
        expect(snackBarOpen).toHaveBeenCalledWith(
            'XTREAM.SERIES_MARKED_UNWATCHED',
            undefined,
            { duration: 5000 }
        );
    });

    it('keeps the season unmark feedback on the season scope', async () => {
        await service.handle(
            clearRequest([101]),
            'playlist-1',
            state,
            () => true,
            'season'
        );

        expect(snackBarOpen).toHaveBeenCalledWith(
            'XTREAM.SEASON_MARKED_UNWATCHED',
            undefined,
            { duration: 5000 }
        );
    });

    it('reports a series failure with the series key and gives the rows back', async () => {
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        savePlaybackPositionsBatch.mockRejectedValue(new Error('boom'));

        const persisted = await service.handle(
            markRequest([101]),
            'playlist-1',
            state,
            () => true,
            'series'
        );

        expect(persisted).toBe(false);
        expect(written).toHaveBeenCalledTimes(1);
        expect(state.updateMany).not.toHaveBeenCalled();
        expect(snackBarOpen).toHaveBeenCalledWith(
            'XTREAM.SERIES_WATCH_UPDATE_FAILED',
            undefined,
            { duration: 5000 }
        );
        consoleError.mockRestore();
    });

    it('suppresses state writes and feedback after navigation, still reporting persisted', async () => {
        const persisted = await service.handle(
            markRequest([101]),
            'playlist-1',
            state,
            () => false,
            'series'
        );

        expect(persisted).toBe(true);
        expect(state.updateMany).not.toHaveBeenCalled();
        expect(snackBarOpen).not.toHaveBeenCalled();
    });

    it('rejects empty requests and re-entrant calls', async () => {
        expect(
            await service.handle(
                { markWatched: true, requests: [] },
                'playlist-1',
                state,
                () => true,
                'series'
            )
        ).toBe(false);

        let release!: () => void;
        savePlaybackPositionsBatch.mockImplementation(
            () => new Promise<void>((resolve) => (release = resolve))
        );
        const pending = service.handle(
            markRequest([101]),
            'playlist-1',
            state,
            () => true,
            'season'
        );
        expect(service.batchRunning()).toBe(true);
        expect(
            await service.handle(
                markRequest([102]),
                'playlist-1',
                state,
                () => true,
                'series'
            )
        ).toBe(false);
        release();
        await pending;
        expect(service.batchRunning()).toBe(false);
        expect(savePlaybackPositionsBatch).toHaveBeenCalledTimes(1);
    });

    // 4.4, point 11 (Hugo, 24 Nov 2026 at 20:23: « commence par la série
    // 1 »): one episode's mark, said as the old sheet did
    // (SeriesDetailPage.tsx:624-626) once its toggle wrote it — no count.
    it.each([
        [true, 'PORTALS.DETAIL.EPISODE_MARKED_WATCHED'],
        [false, 'PORTALS.DETAIL.EPISODE_MARKED_UNWATCHED'],
    ])('says one episode marked (watched: %s)', (watched, key) => {
        service.notifyEpisode(watched);

        expect(snackBarOpen).toHaveBeenCalledTimes(1);
        expect(snackBarOpen).toHaveBeenCalledWith(key, undefined, {
            duration: 5000,
        });
    });

    it('says one episode whose mark could not be written', () => {
        service.notifyEpisodeFailed();

        expect(snackBarOpen).toHaveBeenCalledTimes(1);
        expect(snackBarOpen).toHaveBeenCalledWith(
            'XTREAM.MOVIE_WATCH_UPDATE_FAILED',
            undefined,
            { duration: 5000 }
        );
    });
});

// Hugo, 20 Nov 2026 at 04:11: « Même dire j'ai regardé combien de films,
// etc. J'en veux plus ». The note after marking a season says it is done,
// never how many episodes were marked as watched (a failure count stays).
describe('The season watch notes, in both languages', () => {
    const notes = [
        'SEASON_MARKED_WATCHED',
        'SEASON_MARKED_UNWATCHED',
        'SEASON_MARKED_WATCHED_PARTIAL',
        'SEASON_MARKED_UNWATCHED_PARTIAL',
    ];

    it.each(['en', 'fr'])('count no marked episode in %s', (language) => {
        // From the workspace root: the ESM runner has no `__dirname`.
        const strings = JSON.parse(
            readFileSync(
                resolve(
                    process.cwd(),
                    `apps/web/src/assets/i18n/${language}.json`
                ),
                'utf8'
            )
        ) as { XTREAM: Record<string, string> };

        for (const key of notes) {
            expect(strings.XTREAM[key]).toBeTruthy();
            expect(strings.XTREAM[key]).not.toContain('{{count}}');
        }
    });
});

// 4.4, point 11: the old sheet's words for one episode
// (fiche-serie.md:93-94, SeriesDetailPage.tsx:625).
describe('The episode watch notes, in both languages', () => {
    it.each([
        ['fr', 'Épisode marqué comme vu', 'Épisode marqué comme non vu'],
        ['en', 'Episode marked as watched', 'Episode marked as unwatched'],
    ])('read as the old sheet in %s', (language, watched, unwatched) => {
        const strings = JSON.parse(
            readFileSync(
                resolve(
                    process.cwd(),
                    `apps/web/src/assets/i18n/${language}.json`
                ),
                'utf8'
            )
        ) as { PORTALS: { DETAIL: Record<string, string> } };

        expect(strings.PORTALS.DETAIL['EPISODE_MARKED_WATCHED']).toBe(watched);
        expect(strings.PORTALS.DETAIL['EPISODE_MARKED_UNWATCHED']).toBe(
            unwatched
        );
    });
});
