import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { DownloadsService } from '@iptvnator/services';
import type { XtreamVodDetails } from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import {
    MOVIE_QUEUE_TOAST_KEYS,
    movieQueueOutcome,
} from './vod-details-download-queue';
import { VodDetailsDownloadsService } from './vod-details-downloads.service';
import { VodDetailsSelectionService } from './vod-details-selection.service';

// 4.3 (fiche-film.md:413-414, :437 ; MovieDetailPage.tsx:347-366, :530-540):
// the old « Télécharger » said « Ajout… » while the film went to the queue,
// « Dans la file » once there, and « Ajouté à la file de téléchargement » in
// a toast. This page said nothing, even when the film could not be queued.
describe('movieQueueOutcome', () => {
    it('reads a queued film, one already queued or on the disk, and a failure', () => {
        expect(movieQueueOutcome({ success: true, id: 4 })).toBe('queued');
        expect(
            movieQueueOutcome({ success: false, reason: 'already-in-progress' })
        ).toBe('alreadyQueued');
        expect(
            movieQueueOutcome({ success: false, reason: 'already-downloaded' })
        ).toBe('alreadyDownloaded');
        expect(
            movieQueueOutcome({ success: false, error: 'No download folder' })
        ).toBe('failed');
        expect(movieQueueOutcome(undefined)).toBe('failed');
        expect(MOVIE_QUEUE_TOAST_KEYS.queued).toBe('DOWNLOADS.MOVIE_QUEUED');
    });
});

describe('VodDetailsDownloadsService — « Télécharger »', () => {
    const film = {
        movie_data: {
            stream_id: 7,
            container_extension: 'mkv',
            name: 'Black Harbor',
        },
        info: { name: 'Black Harbor' },
    } as unknown as XtreamVodDetails;

    function setup(
        startDownload: jest.Mock,
        rows = signal<readonly { status: string }[]>([]),
        playable: XtreamVodDetails | null = null
    ) {
        const open = jest.fn();
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                VodDetailsDownloadsService,
                {
                    provide: DownloadsService,
                    useValue: {
                        isAvailable: signal(true),
                        hasAuthoritativeDownloadList: signal(true),
                        downloads: rows,
                        isDownloaded: () => false,
                        isDownloading: () => false,
                        isPaused: () => false,
                        getDownloadByContent: () => rows()[0],
                        startDownload,
                        resumeDownloadByContent: jest
                            .fn()
                            .mockResolvedValueOnce({ success: true })
                            .mockResolvedValue({ success: false }),
                    },
                },
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ id: 'p1', name: 'Portal' }),
                        constructVodStreamUrl: () =>
                            'http://portal.test/movie/u/p/7.mkv',
                    },
                },
                { provide: DialogService, useValue: {} },
                {
                    provide: VodDetailsSelectionService,
                    useValue: {
                        selectedVodId: signal(7),
                        playableVodItem: signal(playable),
                        providerOnly: signal(false),
                    },
                },
                { provide: MatSnackBar, useValue: { open } },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            DOWNLOADS: {
                MOVIE_QUEUED: 'Ajouté à la file de téléchargement',
                MOVIE_ALREADY_QUEUED: 'Déjà dans la file',
                MOVIE_QUEUE_FAILED:
                    'Le film n’a pas pu être ajouté aux téléchargements.',
                ACTION_FAILED: 'Échec de l’action',
                THROUGHPUT: { UNIT: { GB: 'Go' } },
            },
        });
        translate.use('fr');
        const service = TestBed.inject(VodDetailsDownloadsService);
        service.bind({ routeContentId: signal(7) });
        return { service, open };
    }

    it('says « Ajout… » on the way, sends one press only, then « Ajouté à la file de téléchargement »', async () => {
        let answer: (result: unknown) => void = () => undefined;
        const startDownload = jest.fn(
            () => new Promise((resolve) => (answer = resolve))
        );
        const { service, open } = setup(startDownload);

        const pressed = service.start(film);
        expect(service.isAdding()).toBe(true);
        expect(service.startKey()).toBe('DOWNLOADS.MOVIE_ADDING');
        await service.start(film);
        expect(startDownload).toHaveBeenCalledTimes(1);
        expect(open).not.toHaveBeenCalled();

        answer({ success: true, id: 4 });
        await pressed;
        expect(service.isAdding()).toBe(false);
        expect(open).toHaveBeenCalledWith(
            'Ajouté à la file de téléchargement',
            undefined,
            { duration: 5000 }
        );
    });

    it('says a failure, and a film already queued is no failure', async () => {
        const startDownload = jest
            .fn()
            .mockResolvedValueOnce({ success: false, error: 'No folder' })
            .mockResolvedValueOnce({
                success: false,
                reason: 'already-in-progress',
            })
            .mockRejectedValueOnce(new Error('IPC down'));
        const { service, open } = setup(startDownload);

        await service.start(film);
        await service.start(film);
        await service.start(film);
        // « Reprendre »: one taken says nothing, the next is refused.
        await service.resumePaused();
        expect(open).toHaveBeenCalledTimes(3);
        await service.resumePaused();

        expect(open.mock.calls.map(([text]) => text)).toEqual([
            'Le film n’a pas pu être ajouté aux téléchargements.',
            'Déjà dans la file',
            'Le film n’a pas pu être ajouté aux téléchargements.',
            'Échec de l’action',
        ]);
        expect(service.isAdding()).toBe(false);
    });

    it('says what the copy to download weighs, when its provider scanned it (idea 133), « Réessayer » once it failed', () => {
        const scanned = { bitrate: 3594, duration: '02:43:26' };
        const rows = signal<readonly { status: string }[]>([]);
        const { service } = setup(jest.fn(), rows, {
            ...film,
            info: { ...film.info, ...scanned },
        } as XtreamVodDetails);
        expect(service.sizeText()).toBe('4,1\u00a0Go');
        expect(service.startKey()).toBe('DOWNLOADS.DOWNLOAD_ABOUT');
        // It goes on from where it stopped: never the whole film's size. A
        // canceled one starts over.
        rows.set([{ status: 'failed' }]);
        expect(service.startKey()).toBe('DOWNLOADS.RETRY');
        rows.set([{ status: 'canceled' }]);
        expect(service.startKey()).toBe('DOWNLOADS.DOWNLOAD_ABOUT');
        TestBed.resetTestingModule();
        const unknown = setup(jest.fn(), undefined, film).service;
        expect(unknown.sizeText()).toBeNull();
        expect(unknown.startKey()).toBe('DOWNLOADS.DOWNLOAD');
    });

    it('names a film waiting its turn « Dans la file », not one downloading', () => {
        const rows = signal<readonly { status: string }[]>([
            { status: 'queued' },
        ]);
        const { service } = setup(jest.fn(), rows);
        expect(service.isQueued()).toBe(true);
        // « Reprendre » pressed: still paused for the engine, no longer here.
        rows.set([{ status: 'paused' }]);
        expect(service.isQueued()).toBe(true);
        rows.set([{ status: 'downloading' }]);
        expect(service.isQueued()).toBe(false);
        rows.set([]);
        expect(service.isQueued()).toBe(false);
    });
});
