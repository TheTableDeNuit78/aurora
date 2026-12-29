import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    type DownloadItem,
    DownloadFileDeletionService,
    DownloadsService,
} from '@iptvnator/services';
import type {
    ElectronDownloadFileDeletionResult,
    ElectronDownloadFoundFile,
    ElectronDownloadRelocationProgress,
    ElectronDownloadRelocationResult,
} from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { Subject } from 'rxjs';
import { DownloadManagerActionsService } from './download-manager-actions.service';
import { DownloadRelocationActionsService } from './download-relocation-actions.service';
import { DownloadDiskRemovalDialogComponent } from './library/download-disk-removal-dialog.component';
import { deferred } from './testing/download-item.fixture';

// C66 3 B (Hugo, 18 Nov 2026 at 12:55): the Library bar's « Retirer du
// disque » — one confirmation that lists each file with its size, then the
// files deleted; one message says what went and what stayed. The real French
// texts: checked as Hugo reads them.
const FR = JSON.parse(
    readFileSync(
        join(__dirname, '../../../../../../apps/web/src/assets/i18n/fr.json'),
        'utf8'
    )
);
const NBSP = '\u00a0';

function item(id: number, bytes = 3_200_000_000): DownloadItem {
    return {
        id,
        playlistId: 'playlist-a',
        xtreamId: 100 + id,
        contentType: 'vod',
        title: `Film ${id}`,
        url: `https://media.example.test/${id}`,
        status: 'completed',
        bytesDownloaded: bytes,
    };
}

describe('DownloadManagerActionsService.removeFromDisk', () => {
    let closed: Subject<boolean | undefined>;
    let open: jest.Mock;
    let deleteFiles: jest.Mock<
        Promise<ElectronDownloadFileDeletionResult>,
        [readonly number[]]
    >;
    let snack: jest.Mock;
    let loadDownloads: jest.Mock<Promise<void>, []>;
    let service: DownloadManagerActionsService;

    /** The files of `ids` the page still shows. */
    const shown = (...ids: number[]) =>
        service.staying(ids.map((id) => item(id))).map(({ id }) => id);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    beforeEach(() => {
        closed = new Subject();
        open = jest.fn(() => ({ afterClosed: () => closed }));
        deleteFiles = jest.fn(async (ids: readonly number[]) => ({
            success: true,
            freedBytes: ids.length * 3_200_000_000,
            results: ids.map((id) => ({
                id,
                deleted: true as const,
                bytes: 3_200_000_000,
            })),
        }));
        snack = jest.fn();
        loadDownloads = jest.fn(async () => undefined);
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                DownloadManagerActionsService,
                { provide: DownloadsService, useValue: { loadDownloads } },
                { provide: DialogService, useValue: {} },
                { provide: MatSnackBar, useValue: { open: snack } },
                { provide: MatDialog, useValue: { open } },
                {
                    provide: DownloadFileDeletionService,
                    useValue: { deleteFiles },
                },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FR);
        translate.use('fr');
        service = TestBed.inject(DownloadManagerActionsService);
    });

    it('asks once, listing each chosen file with its size and what it frees, then deletes them', async () => {
        service.removeFromDisk([item(1), item(2, 2_400_000_000), item(1)]);

        expect(open).toHaveBeenCalledTimes(1);
        const [component, config] = open.mock.calls[0];
        expect(component).toBe(DownloadDiskRemovalDialogComponent);
        expect(config.width).toBe('560px');
        expect(config.data).toEqual({
            files: [
                { title: 'Film 1', size: `3${NBSP}Go` },
                { title: 'Film 2', size: `2,2${NBSP}Go` },
            ],
            total: `5,2${NBSP}Go`,
        });
        expect(deleteFiles).not.toHaveBeenCalled();
        expect(shown(1, 2, 3)).toEqual([1, 2, 3]);

        // Out of the page at the click, before the disk answers
        // (5-SUR-LE-DISQUE-OTER-101MS-F8); erased, they stay out until the
        // list was read again without them.
        const reload = deferred<void>();
        loadDownloads.mockReturnValueOnce(reload.promise);
        closed.next(true);
        expect(deleteFiles).toHaveBeenCalledWith([1, 2]);
        expect([...service.pendingIds()]).toEqual([1, 2]);
        expect(shown(1, 2, 3)).toEqual([3]);
        await settle();
        expect(service.pendingIds().size).toBe(0);
        expect(shown(1, 2, 3)).toEqual([3]);
        reload.resolve();
        await settle();
        expect(shown(1, 2, 3)).toEqual([1, 2, 3]);
        expect(snack).toHaveBeenCalledWith(
            `2 fichiers effacés du disque (6${NBSP}Go)`,
            undefined,
            { duration: 4000 }
        );
    });

    it.each([
        ['Cancel, Escape or the backdrop', undefined],
        ['a close without confirming', false],
    ])('%s deletes nothing', async (_what, result) => {
        service.removeFromDisk([item(1)]);
        closed.next(result);
        expect(shown(1)).toEqual([1]);
        await settle();
        expect(deleteFiles).not.toHaveBeenCalled();
        expect(snack).not.toHaveBeenCalled();
    });

    it('says what went and which files stayed, and why, a while longer', async () => {
        deleteFiles.mockResolvedValueOnce({
            success: true,
            freedBytes: 3_200_000_000,
            results: [
                { id: 1, deleted: true, bytes: 3_200_000_000 },
                { id: 2, deleted: false, reason: 'in-use' },
                { id: 3, deleted: false, reason: 'shared-path' },
                { id: 4, deleted: false, reason: 'in-use' },
            ],
        });
        service.removeFromDisk([item(1), item(2), item(3), item(4)]);
        closed.next(true);
        expect(shown(1, 2, 3, 4)).toEqual([]);
        await settle();
        // Kept, they are back; the first is no longer in the list read again.
        expect(shown(2, 3, 4)).toEqual([2, 3, 4]);

        expect(snack).toHaveBeenCalledWith(
            `1 fichier effacé du disque (3${NBSP}Go) · 3 fichiers gardés${NBSP}: ` +
                'ouvert dans un lecteur, utilisé aussi par un autre ' +
                'téléchargement ou un enregistrement',
            undefined,
            { duration: 8000 }
        );
    });

    it('says « 1 fichier » for one kept file', async () => {
        deleteFiles.mockResolvedValueOnce({
            success: true,
            freedBytes: 0,
            results: [{ id: 1, deleted: false, reason: 'size-changed' }],
        });
        service.removeFromDisk([item(1)]);
        closed.next(true);
        await settle();

        expect(snack.mock.calls[0][0]).toBe(
            `1 fichier gardé${NBSP}: fichier changé depuis le téléchargement`
        );
    });

    it('a failed bridge says the action failed', async () => {
        deleteFiles.mockResolvedValueOnce({
            success: false,
            results: [],
            freedBytes: 0,
            error: 'ipc closed',
        });
        service.removeFromDisk([item(1)]);
        closed.next(true);
        await settle();

        expect(snack.mock.calls[0][0]).toBe(
            `${FR.DOWNLOADS.ACTION_FAILED}: ipc closed`
        );
        expect(service.pendingIds().size).toBe(0);
        expect(shown(1)).toEqual([1]);
    });

    it('asks nothing for none, and leaves a file already being handled alone', async () => {
        service.removeFromDisk([]);
        expect(open).not.toHaveBeenCalled();

        service.pendingIds.set(new Set([1]));
        service.removeFromDisk([item(1), item(2)]);
        expect(open.mock.calls[0][1].data.files).toEqual([
            { title: 'Film 2', size: `3${NBSP}Go` },
        ]);
        closed.next(true);
        await settle();
        expect(deleteFiles).toHaveBeenCalledWith([2]);
    });

    it('a file another action took while the confirmation was open stays out', async () => {
        service.removeFromDisk([item(1), item(2)]);
        service.pendingIds.set(new Set([2]));
        closed.next(true);
        await settle();
        expect(deleteFiles).toHaveBeenCalledWith([1]);
        expect([...service.pendingIds()]).toEqual([2]);
    });
});

// Idea 145: « Déplacer vers… » and « Retrouver… », the real service
// over a stand-in for the PC side.
describe('DownloadRelocationActionsService', () => {
    const bridge = window as unknown as { electron?: unknown };
    const before = bridge.electron;
    let tell: (progress: ElectronDownloadRelocationProgress) => void;
    let stopListening: jest.Mock;
    let move: jest.Mock;
    let find: jest.Mock;
    let stop: jest.Mock;
    let snack: jest.Mock;
    let service: DownloadRelocationActionsService;
    let actions: DownloadManagerActionsService;

    /** Each message with the time it stays. */
    const said = () =>
        snack.mock.calls.map(([text, , { duration }]) => [text, duration]);

    beforeEach(() => {
        stopListening = jest.fn();
        move = jest.fn();
        find = jest.fn();
        stop = jest.fn(async () => undefined);
        snack = jest.fn();
        bridge.electron = {
            downloadsRelocateFiles: move,
            downloadsFindFile: find,
            downloadsStopRelocation: stop,
            onDownloadsRelocateProgress: (callback: typeof tell) => {
                tell = callback;
                return stopListening;
            },
        };
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                DownloadManagerActionsService,
                DownloadRelocationActionsService,
                {
                    provide: DownloadsService,
                    useValue: {
                        isAvailable: () => true,
                        downloads: () => [item(1), item(2)],
                    },
                },
                { provide: DialogService, useValue: {} },
                { provide: MatSnackBar, useValue: { open: snack } },
                { provide: MatDialog, useValue: {} },
                { provide: DownloadFileDeletionService, useValue: {} },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FR);
        translate.use('fr');
        service = TestBed.inject(DownloadRelocationActionsService);
        actions = TestBed.inject(DownloadManagerActionsService);
    });

    afterEach(() => {
        bridge.electron = before;
    });

    it('moves the chosen files, busy until the PC answers, the film on its way named, one lot at a time', async () => {
        const answer = deferred<ElectronDownloadRelocationResult>();
        move.mockReturnValueOnce(answer.promise);
        const moving = service.relocate([item(1), item(2), item(1)]);
        expect(move).toHaveBeenCalledWith([1, 2]);
        expect([...actions.pendingIds()]).toEqual([1, 2]);
        expect([service.progress(), service.title()]).toEqual([null, '']);
        tell({ downloadId: 2, movedBytes: 5, totalBytes: 10 });
        expect(service.title()).toBe('Film 2');

        await service.relocate([item(3)]);
        expect(said()).toEqual([['Un déplacement est déjà en cours', 8000]]);
        expect(move).toHaveBeenCalledTimes(1);
        expect(stopListening).not.toHaveBeenCalled();
        expect(service.title()).toBe('Film 2');

        service.stop();
        expect(stop).toHaveBeenCalledTimes(1);
        answer.resolve({
            outcome: 'done',
            folder: 'E:\\Films',
            results: [
                { id: 1, moved: true },
                { id: 2, moved: true },
            ],
        });
        await moving;
        expect(said()[1]).toEqual(['2 fichiers déplacés dans E:\\Films', 4000]);
        expect(stopListening).toHaveBeenCalledTimes(1);
        expect(service.progress()).toBeNull();
        expect(actions.pendingIds().size).toBe(0);
    });

    it.each<[string, ElectronDownloadRelocationResult, unknown[]]>([
        [
            'what moved, the old file still held, what stayed and why',
            {
                outcome: 'done',
                folder: 'E:\\Films',
                results: [
                    { id: 1, moved: true, leftover: true },
                    { id: 2, moved: false, reason: 'in-use' },
                    { id: 3, moved: false, reason: 'stopped' },
                    { id: 4, moved: false, reason: 'in-use' },
                ],
            },
            [
                [
                    '1 fichier déplacé dans E:\\Films · l’ancien fichier est ' +
                        `ouvert dans un lecteur${NBSP}: Aurora l’effacera à ` +
                        'son prochain lancement · 3 fichiers restés à leur ' +
                        `place${NBSP}: ouvert dans un lecteur, tu as arrêté`,
                    8000,
                ],
            ],
        ],
        [
            'the room a disk lacks',
            {
                outcome: 'no-room',
                neededBytes: 3_200_000_000,
                freeBytes: 2_400_000_000,
            },
            [
                [
                    `Rien n’a bougé${NBSP}: il faut 3${NBSP}Go libres sur ce ` +
                        `disque, il en reste 2,2${NBSP}Go`,
                    8000,
                ],
            ],
        ],
        [
            'a folder Windows refuses',
            { outcome: 'folder-refused' },
            [
                [
                    `Rien n’a bougé${NBSP}: Windows refuse d’écrire dans ce dossier`,
                    8000,
                ],
            ],
        ],
        ['nothing when no folder is chosen', { outcome: 'canceled' }, []],
    ])('says %s', async (_what, result, expected) => {
        move.mockResolvedValueOnce(result);
        await service.relocate([item(1)]);
        expect(said()).toEqual(expected);
    });

    it.each<[string, ElectronDownloadFoundFile, unknown[]]>([
        [
            'the lost file is back',
            { outcome: 'found', count: 1 },
            [
                [
                    `Fichier retrouvé${NBSP}: il est dans «${NBSP}Sur le disque${NBSP}»`,
                    4000,
                ],
            ],
        ],
        [
            'how many came back with it',
            { outcome: 'found', count: 3 },
            [
                [
                    `3 fichiers retrouvés${NBSP}: ils sont dans «${NBSP}Sur le disque${NBSP}»`,
                    4000,
                ],
            ],
        ],
        [
            'why a shown file is refused',
            { outcome: 'refused', reason: 'size-changed' },
            [
                [
                    `Ce n’est pas le bon fichier${NBSP}: il n’a pas la taille du fichier téléchargé`,
                    8000,
                ],
            ],
        ],
        ['nothing when no file is shown', { outcome: 'canceled' }, []],
    ])('says %s', async (_what, result, expected) => {
        find.mockResolvedValueOnce(result);
        await service.findFile(item(2));
        expect(find).toHaveBeenCalledWith(2);
        expect(said()).toEqual(expected);
        expect(actions.pendingIds().size).toBe(0);
    });

    it('offers nothing without the PC side, and says a bridge that fails', async () => {
        const failed = [
            ['Le déplacement n’a pas pu se faire', 8000],
            ['Le fichier n’a pas pu être retrouvé', 8000],
        ];
        const logged = jest.spyOn(console, 'error').mockImplementation();
        move.mockRejectedValueOnce(new Error('ipc closed'));
        find.mockRejectedValueOnce(new Error('ipc closed'));
        await service.relocate([item(1)]);
        await service.findFile(item(1));
        expect(said()).toEqual(failed);
        expect(logged).toHaveBeenCalledTimes(2);
        logged.mockRestore();

        // An older Aurora, or the web version.
        bridge.electron = {};
        snack.mockClear();
        expect(service.canRelocate()).toBe(false);
        await service.relocate([item(1)]);
        await service.findFile(item(1));
        expect(said()).toEqual(failed);
        expect(actions.pendingIds().size).toBe(0);
    });
});
