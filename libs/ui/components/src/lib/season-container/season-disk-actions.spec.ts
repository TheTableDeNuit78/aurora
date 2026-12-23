import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
    SeasonDownloadCoordinator,
    type SeasonEpisodeDownloadAdapter,
} from '@iptvnator/portal/shared/data-access';
import {
    DownloadFileDeletionService,
    DownloadsService,
    type DownloadItem,
} from '@iptvnator/services';
import type {
    ElectronDownloadFileSheetResult,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { NEVER, type Observable, of, Subject } from 'rxjs';
import { SERIES_MENU_ACTION } from '../detail-ui/series-hero.state';
import { LazyMatDialog } from '../lazy-dialog/lazy-mat-dialog';
import { commonFolder, tallySeasonDisk } from './season-disk-actions';
import {
    SeasonDownloadPresenter,
    type SeasonDownloadFoundEpisode,
} from './season-download-presenter';

/**
 * C262 (Hugo, 1 Dec 2026, 03:36-03:41): « Retélécharger la saison » and
 * « Supprimer la saison du disque » act on the selected season's finished
 * episodes whose file is on the disk — through the real download presenter,
 * the one both series sheets (Xtream, Stalker) build.
 */
describe('SeasonDiskActions (C262)', () => {
    const FOLDER = 'D:\\Séries\\Orbite\\Saison 2';

    function episode(id: string, season: number): XtreamSerieEpisode {
        return {
            id,
            season,
            episode_num: Number(id.slice(-1)),
            title: `Episode ${id}`,
        } as XtreamSerieEpisode;
    }

    function file(id: number, path: string | undefined): DownloadItem {
        return {
            id,
            status: 'completed',
            fileAvailability: 'available',
            filePath: path,
            title: `Orbite - ${id}`,
        } as DownloadItem;
    }

    // Season 2: three on the disk (41, 45, 46), one still downloading (42),
    // one finished without a file path (43), one whose file is gone (44),
    // one never downloaded (27). Season 3: two on the disk (51, 52).
    const SEASON_2 = ['21', '22', '23', '24', '25', '26', '27'].map((id) =>
        episode(id, 2)
    );
    const SEASON_3 = ['31', '32'].map((id) => episode(id, 3));
    const DOWNLOADS: Record<string, DownloadItem> = {
        '21': file(41, `${FOLDER}\\E1.mkv`),
        '22': { ...file(42, undefined), status: 'downloading' } as DownloadItem,
        '23': file(43, undefined),
        '24': {
            ...file(44, `${FOLDER}\\E4.mkv`),
            fileAvailability: 'missing',
        } as DownloadItem,
        '25': file(45, `${FOLDER}\\E5.mkv`),
        '26': file(46, `${FOLDER}\\E6.mkv`),
        '31': file(51, 'D:\\Séries\\Orbite\\Saison 3\\E1.mkv'),
        '32': file(52, 'D:\\Séries\\Orbite\\Saison 3\\E2.mkv'),
    };

    const available = signal(true);
    const selectedEpisodes = signal<readonly XtreamSerieEpisode[]>(SEASON_2);
    const selectedSeason = signal<string | undefined>('2');
    const foundEpisodes = signal<readonly SeasonDownloadFoundEpisode[] | null>(
        null
    );
    let dialogAnswer: 'trash' | 'permanent' | undefined;
    // The real parameters (component, config): the test reads the config.
    const open = jest.fn<
        { afterClosed: () => Observable<typeof dialogAnswer> },
        Parameters<MatDialog['open']>
    >(() => ({ afterClosed: () => of(dialogAnswer) }));
    const removeFile = jest.fn<
        Promise<ElectronDownloadFileSheetResult>,
        [number, 'trash' | 'permanent']
    >();
    const redownloadFile = jest.fn<
        Promise<ElectronDownloadFileSheetResult>,
        [number]
    >();
    const enqueueSeason = jest.fn();
    const snack = jest.fn();
    let presenter: SeasonDownloadPresenter;

    const adapter: SeasonEpisodeDownloadAdapter = {
        createCandidate: (item) =>
            ({ identity: item.id, prepare: jest.fn() }) as never,
    };

    beforeEach(() => {
        jest.clearAllMocks();
        // Their queued answers and defaults go too: no test leans on another's.
        redownloadFile.mockReset();
        removeFile.mockReset();
        enqueueSeason.mockReset();
        available.set(true);
        selectedEpisodes.set(SEASON_2);
        selectedSeason.set('2');
        foundEpisodes.set(null);
        dialogAnswer = 'trash';
        TestBed.configureTestingModule({
            providers: [
                SeasonDownloadPresenter,
                {
                    provide: SeasonDownloadCoordinator,
                    useValue: {
                        isPending: () => false,
                        resolveDownload: (identity: string) =>
                            DOWNLOADS[identity]
                                ? {
                                      kind: 'match',
                                      download: DOWNLOADS[identity],
                                  }
                                : { kind: 'missing' },
                        enqueueSeason,
                        enqueueOne: jest.fn(),
                    },
                },
                {
                    provide: DownloadsService,
                    useValue: {
                        isAvailable: available,
                        hasLoadedDownloads: () => true,
                        hasAuthoritativeDownloadList: () => true,
                        downloads: signal([]),
                    },
                },
                {
                    provide: DownloadFileDeletionService,
                    useValue: { removeFile, redownloadFile },
                },
                {
                    provide: LazyMatDialog,
                    useValue: { resolve: async () => ({ open }) },
                },
                { provide: MatSnackBar, useValue: { open: snack } },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string, params?: object) =>
                            params ? `${key} ${JSON.stringify(params)}` : key,
                        onLangChange: NEVER,
                        onDefaultLangChange: NEVER,
                        onTranslationChange: NEVER,
                    },
                },
            ],
        });
        presenter = TestBed.inject(SeasonDownloadPresenter);
        presenter.connect({
            adapter: signal(adapter),
            downloadsEnabled: signal(true),
            isLoading: signal(false),
            selectedEpisodes,
            selectedSeason,
            foundEpisodes,
        });
        presenter.disk.loadDialog = async () =>
            ({ DiskRemovalDialogComponent: class {} }) as never;
    });

    const disk = () => presenter.disk;
    const said = () => snack.mock.calls.at(-1)?.[0] as string | undefined;
    const ids = (mock: jest.Mock) => mock.mock.calls.map((call) => call[0]);
    /** Lets every pending promise settle, as a click's handler would. */
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    const REQUEUED: ElectronDownloadFileSheetResult = { outcome: 'requeued' };

    /** A call answered only when the test says so. */
    function held() {
        let answer!: (result: ElectronDownloadFileSheetResult) => void;
        const promise = new Promise<ElectronDownloadFileSheetResult>(
            (resolve) => (answer = resolve)
        );
        return { promise, finish: () => answer(REQUEUED) };
    }

    describe('what is on the disk', () => {
        it('counts only the selected season’s finished episodes with a file', () => {
            // Not the one downloading (42), nor without a path (43), nor
            // the one whose file is gone (44), nor the one never fetched.
            expect(
                disk()
                    .episodes()
                    .map((item) => item.id)
            ).toEqual([41, 45, 46]);
            expect(disk().count()).toBe(3);
            // The rows that say "On disk" are the same ones.
            expect(presenter.onDiskEpisodeCount()).toBe(3);
        });

        it('never counts another season, even one a search lists beside it', () => {
            foundEpisodes.set([{ episode: SEASON_3[0], seasonKey: '3' }]);
            expect(disk().count()).toBe(3);

            selectedEpisodes.set(SEASON_3);
            selectedSeason.set('3');
            expect(
                disk()
                    .episodes()
                    .map((item) => item.id)
            ).toEqual([51, 52]);
        });

        it('offers nothing and does nothing outside Electron', async () => {
            available.set(false);
            expect(disk().count()).toBe(0);

            await disk().run(SERIES_MENU_ACTION.SeasonRedownload);
            await disk().run(SERIES_MENU_ACTION.SeasonRemoveFromDisk);

            expect(redownloadFile).not.toHaveBeenCalled();
            expect(open).not.toHaveBeenCalled();
            expect(snack).not.toHaveBeenCalled();
        });
    });

    describe('« Retélécharger la saison »', () => {
        it('re-downloads each episode in turn, the next only once the previous is done', async () => {
            const first = held();
            redownloadFile
                .mockReturnValueOnce(first.promise)
                .mockResolvedValue(REQUEUED);

            const running = disk().run(SERIES_MENU_ACTION.SeasonRedownload);
            await flush();
            // The first still runs: the second has not started.
            expect(ids(redownloadFile)).toEqual([41]);

            first.finish();
            await expect(running).resolves.toBe(true);

            expect(ids(redownloadFile)).toEqual([41, 45, 46]);
            expect(open).not.toHaveBeenCalled();
            expect(snack).toHaveBeenCalledTimes(1);
            expect(said()).toBe(
                'PORTALS.DETAIL.DISK.SEASON_REQUEUED {"count":3}'
            );
        });

        it('goes on after an episode that fails, and says it stayed', async () => {
            const quiet = jest
                .spyOn(console, 'error')
                .mockImplementation(() => undefined);
            redownloadFile
                .mockResolvedValueOnce(REQUEUED)
                .mockRejectedValueOnce(new Error('ipc closed'))
                .mockResolvedValueOnce(REQUEUED);

            await disk().run(SERIES_MENU_ACTION.SeasonRedownload);
            quiet.mockRestore();

            expect(ids(redownloadFile)).toEqual([41, 45, 46]);
            expect(snack).toHaveBeenCalledTimes(1);
            expect(said()).toBe(
                'PORTALS.DETAIL.DISK.SEASON_REQUEUED {"count":2} · PORTALS.DETAIL.DISK.SEASON_KEPT {"count":1,"reason":"PORTALS.DETAIL.DISK.SEASON_UNAVAILABLE_REASON"}'
            );
        });

        it('says how many went, how many did not restart, how many stayed and why', async () => {
            redownloadFile
                .mockResolvedValueOnce({ outcome: 'kept', reason: 'in-use' })
                .mockResolvedValueOnce({ outcome: 'requeue-failed' })
                .mockResolvedValueOnce({ outcome: 'kept', reason: 'busy' });

            await disk().run(SERIES_MENU_ACTION.SeasonRedownload);

            // The first kept episode's reason; « 0 » said too.
            expect(said()).toBe(
                'PORTALS.DETAIL.DISK.SEASON_REQUEUED {"count":0} · PORTALS.DETAIL.DISK.SEASON_REQUEUE_FAILED {"count":1} · PORTALS.DETAIL.DISK.SEASON_KEPT {"count":2,"reason":"DOWNLOADS.LIBRARY.DISK_RESULT.REASON.IN_USE"}'
            );
        });
    });

    describe('« Supprimer la saison du disque »', () => {
        it('asks once, then sends the chosen mode for each episode', async () => {
            dialogAnswer = 'permanent';
            removeFile.mockResolvedValue({
                outcome: 'removed',
                mode: 'permanent',
                bytes: 1000,
            });

            await expect(
                disk().run(SERIES_MENU_ACTION.SeasonRemoveFromDisk)
            ).resolves.toBe(true);

            expect(open).toHaveBeenCalledTimes(1);
            expect(open.mock.calls[0]).toEqual([
                expect.anything(),
                expect.objectContaining({
                    data: {
                        title: 'PORTALS.DETAIL.DISK.SEASON_NAME_OTHER {"season":2,"count":3}',
                        path: FOLDER,
                    },
                }),
            ]);
            expect(removeFile.mock.calls).toEqual([
                [41, 'permanent'],
                [45, 'permanent'],
                [46, 'permanent'],
            ]);
            expect(said()).toBe(
                'PORTALS.DETAIL.DISK.SEASON_DELETED {"count":3}'
            );
        });

        it('sends them to the recycle bin when the dialog says so', async () => {
            removeFile
                .mockResolvedValueOnce({
                    outcome: 'removed',
                    mode: 'trash',
                    bytes: 1000,
                })
                .mockResolvedValueOnce({
                    outcome: 'kept',
                    reason: 'trash-refused',
                })
                .mockResolvedValueOnce({
                    outcome: 'removed',
                    mode: 'trash',
                    bytes: 1000,
                });

            await disk().run(SERIES_MENU_ACTION.SeasonRemoveFromDisk);

            expect(removeFile.mock.calls.map((call) => call[1])).toEqual([
                'trash',
                'trash',
                'trash',
            ]);
            expect(said()).toBe(
                'PORTALS.DETAIL.DISK.SEASON_TRASHED {"count":2} · PORTALS.DETAIL.DISK.SEASON_KEPT {"count":1,"reason":"PORTALS.DETAIL.DISK.TRASH_REFUSED"}'
            );
        });

        it('names a lone episode in the singular', async () => {
            // Fenêtre 1: « Saison 2 · 1 épisode », never « 1 épisode(s) ».
            selectedEpisodes.set([SEASON_2[0]]);
            dialogAnswer = undefined;

            await disk().run(SERIES_MENU_ACTION.SeasonRemoveFromDisk);

            expect(open.mock.calls[0][1]).toEqual(
                expect.objectContaining({
                    data: {
                        title: 'PORTALS.DETAIL.DISK.SEASON_NAME_ONE {"season":2,"count":1}',
                        path: FOLDER,
                    },
                })
            );
        });

        it('a dialog closed without a choice touches nothing and says nothing', async () => {
            dialogAnswer = undefined;

            await disk().run(SERIES_MENU_ACTION.SeasonRemoveFromDisk);

            expect(open).toHaveBeenCalledTimes(1);
            expect(removeFile).not.toHaveBeenCalled();
            expect(snack).not.toHaveBeenCalled();
            expect(disk().running()).toBe(false);
        });
    });

    describe('one action at a time', () => {
        it('a second action while one runs does nothing, and the season waits too', async () => {
            const first = held();
            redownloadFile
                .mockReturnValueOnce(first.promise)
                .mockResolvedValue(REQUEUED);

            const running = disk().run(SERIES_MENU_ACTION.SeasonRedownload);
            expect(disk().running()).toBe(true);
            // « Télécharger la saison » is held as well.
            expect(presenter.seasonDisabled()).toBe(true);
            await disk().run(SERIES_MENU_ACTION.SeasonRedownload);
            await disk().run(SERIES_MENU_ACTION.SeasonRemoveFromDisk);
            first.finish();
            await running;

            expect(ids(redownloadFile)).toEqual([41, 45, 46]);
            expect(open).not.toHaveBeenCalled();
            expect(snack).toHaveBeenCalledTimes(1);
            expect(disk().running()).toBe(false);
        });

        it('holds the rows while the dialog is open: no second dialog', async () => {
            const answer = new Subject<'trash' | 'permanent' | undefined>();
            open.mockReturnValueOnce({ afterClosed: () => answer } as never);

            const running = disk().run(SERIES_MENU_ACTION.SeasonRemoveFromDisk);
            await flush();
            await disk().run(SERIES_MENU_ACTION.SeasonRemoveFromDisk);
            await disk().run(SERIES_MENU_ACTION.SeasonRedownload);
            answer.complete();
            await running;

            expect(open).toHaveBeenCalledTimes(1);
            expect(redownloadFile).not.toHaveBeenCalled();
            expect(removeFile).not.toHaveBeenCalled();
        });

        it('does nothing while the season is being queued', async () => {
            let finishBatch!: (result: object) => void;
            enqueueSeason.mockReturnValueOnce(
                new Promise((resolve) => (finishBatch = resolve))
            );

            const batch = presenter.enqueueSeason();
            expect(presenter.batchRunning()).toBe(true);
            await disk().run(SERIES_MENU_ACTION.SeasonRedownload);
            finishBatch({ added: 2, skipped: 0, failed: 0 });
            await batch;

            expect(redownloadFile).not.toHaveBeenCalled();
            expect(disk().running()).toBe(false);
        });
    });

    it('finishes on the list it took when it started, even after a season switch', async () => {
        const first = held();
        redownloadFile
            .mockReturnValueOnce(first.promise)
            .mockResolvedValue(REQUEUED);

        const running = disk().run(SERIES_MENU_ACTION.SeasonRedownload);
        selectedEpisodes.set(SEASON_3);
        selectedSeason.set('3');
        expect(disk().count()).toBe(2);
        first.finish();
        await running;

        expect(ids(redownloadFile)).toEqual([41, 45, 46]);
        expect(said()).toBe('PORTALS.DETAIL.DISK.SEASON_REQUEUED {"count":3}');
    });

    it('leaves every other row to the menu', async () => {
        await expect(
            disk().run(SERIES_MENU_ACTION.DownloadSeason)
        ).resolves.toBe(false);
        expect(redownloadFile).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
    });
});

describe('tallySeasonDisk', () => {
    it('sums what went, what did not restart, what stayed and the first reason', () => {
        expect(
            tallySeasonDisk([
                { outcome: 'requeued' },
                { outcome: 'removed', mode: 'trash', bytes: 1 },
                { outcome: 'unavailable' },
                { outcome: 'requeue-failed' },
                { outcome: 'kept', reason: 'in-use' },
            ])
        ).toEqual({
            done: 2,
            requeueFailed: 1,
            kept: 2,
            firstKeptReason: 'unavailable',
        });
        expect(tallySeasonDisk([])).toEqual({
            done: 0,
            requeueFailed: 0,
            kept: 0,
            firstKeptReason: null,
        });
    });
});

describe('commonFolder', () => {
    it('names the folder that holds every file', () => {
        expect(
            commonFolder(['D:\\Séries\\S2\\E1.mkv', 'D:\\Séries\\S2\\E2.mkv'])
        ).toBe('D:\\Séries\\S2');
        expect(
            commonFolder(['D:\\Séries\\S2\\E1.mkv', 'D:\\Séries\\S3\\E1.mkv'])
        ).toBe('D:\\Séries');
        expect(commonFolder(['/home/hugo/S2/E1.mkv'])).toBe('/home/hugo/S2');
    });

    it('keeps the separator of a drive or the root alone', () => {
        expect(commonFolder(['D:\\a\\E1.mkv', 'D:\\b\\E2.mkv'])).toBe('D:\\');
        expect(commonFolder(['/a/E1.mkv', '/b/E2.mkv'])).toBe('/');
    });

    it('shows the first file when the files share no folder', () => {
        expect(commonFolder(['D:\\a\\E1.mkv', 'E:\\b\\E2.mkv'])).toBe(
            'D:\\a\\E1.mkv'
        );
        expect(commonFolder([])).toBe('');
    });
});
