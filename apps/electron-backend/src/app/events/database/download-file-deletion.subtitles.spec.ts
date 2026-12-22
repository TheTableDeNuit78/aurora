import path from 'node:path';
import {
    deleteDownloadFile,
    type DeletableDownload,
    type DownloadFileDeletionDeps,
} from './download-file-deletion';
import { redownloadSheetFile, removeSheetFile } from './download-file-sheet';

jest.mock('electron', () => ({ shell: { trashItem: jest.fn() } }));

// 4-14 (F7 and idea 19, Hugo, 9 Dec 2026 at 20:17): the subtitles written
// beside a film leave the disk with it — « Supprimer du disque », for good or
// to the recycle bin, and « Retélécharger » — and nothing else ever does.

const FILM = path.join('D:', 'Films', 'Film.mkv');
const at = (name: string) => path.join('D:', 'Films', name);

function disk(files: Record<string, number>) {
    const sizes = new Map(Object.entries(files));
    const removed: string[] = [];
    const remove = async (file: string) => {
        if (!sizes.delete(file)) {
            throw Object.assign(new Error('absent'), { code: 'ENOENT' });
        }
        removed.push(file);
    };
    const deps: DownloadFileDeletionDeps & {
        trash: (file: string) => Promise<void>;
    } = {
        lstat: async (file) => {
            const size = sizes.get(file);
            if (size === undefined) {
                throw Object.assign(new Error('absent'), { code: 'ENOENT' });
            }
            return { isFile: () => true, isSymbolicLink: () => false, size };
        },
        unlink: remove,
        trash: remove,
        removeRow: async () => ({ success: true }),
        timeoutMs: 1000,
    };
    return { deps, removed, sizes };
}

function row(subtitles: DeletableDownload['subtitles']): DeletableDownload {
    return {
        id: 7,
        status: 'completed',
        filePath: FILM,
        expectedBytes: 1000,
        shared: false,
        busy: false,
        subtitles,
    };
}

describe('a film leaves the disk with its subtitles (4-14)', () => {
    it('« Supprimer du disque » for good: the film, then each subtitle written for it', async () => {
        const d = disk({
            [FILM]: 1000,
            [at('Film.fr.srt')]: 12,
            [at('Film.en.vtt')]: 30,
        });

        await expect(
            deleteDownloadFile(
                row([
                    { path: at('Film.fr.srt'), bytes: 12 },
                    { path: at('Film.en.vtt'), bytes: 30 },
                ]),
                7,
                d.deps
            )
        ).resolves.toEqual({ id: 7, deleted: true, bytes: 1000 });

        expect(d.removed).toEqual([FILM, at('Film.fr.srt'), at('Film.en.vtt')]);
    });

    it('never takes a file that is not ours any more, nor one elsewhere', async () => {
        const elsewhere = path.join('D:', 'Autre', 'Film.fr.srt');
        const d = disk({
            [FILM]: 1000,
            [at('Film.fr.srt')]: 99, // replaced since: another size
            [at('Film.notes.txt')]: 5, // not a subtitle
            [elsewhere]: 12, // another folder
            [at('Autre.fr.srt')]: 12, // another film's
        });

        await deleteDownloadFile(
            row([
                { path: at('Film.fr.srt'), bytes: 12 },
                { path: at('Film.notes.txt'), bytes: 5 },
                { path: elsewhere, bytes: 12 },
                { path: at('Autre.fr.srt'), bytes: 12 },
            ]),
            7,
            d.deps
        );

        expect(d.removed).toEqual([FILM]);
    });

    it('the film kept (in use) keeps its subtitles too', async () => {
        const d = disk({ [FILM]: 1000, [at('Film.fr.srt')]: 12 });
        d.deps = {
            ...d.deps,
            unlink: async () => {
                throw Object.assign(new Error('busy'), { code: 'EBUSY' });
            },
        };

        await expect(
            deleteDownloadFile(
                row([{ path: at('Film.fr.srt'), bytes: 12 }]),
                7,
                d.deps
            )
        ).resolves.toEqual({ id: 7, deleted: false, reason: 'in-use' });
        expect(d.sizes.has(at('Film.fr.srt'))).toBe(true);
    });

    it('a subtitle already gone never stops the film from being told gone', async () => {
        const d = disk({ [FILM]: 1000 });
        await expect(
            deleteDownloadFile(
                row([{ path: at('Film.fr.srt'), bytes: 12 }]),
                7,
                d.deps
            )
        ).resolves.toEqual({ id: 7, deleted: true, bytes: 1000 });
        expect(d.removed).toEqual([FILM]);
    });
});

describe('the sheet: the recycle bin and « Retélécharger » (4-14)', () => {
    it('to the bin, the film and its subtitles; « Retélécharger » the same, then queued again', async () => {
        const bin = disk({ [FILM]: 1000, [at('Film.fr.srt')]: 12 });
        await expect(
            removeSheetFile(
                row([{ path: at('Film.fr.srt'), bytes: 12 }]),
                7,
                'trash',
                bin.deps
            )
        ).resolves.toEqual({ outcome: 'removed', mode: 'trash', bytes: 1000 });
        expect(bin.removed).toEqual([FILM, at('Film.fr.srt')]);

        const again = disk({ [FILM]: 1000, [at('Film.fr.srt')]: 12 });
        const requeue = jest.fn(async () => ({ success: true }));
        await expect(
            redownloadSheetFile(
                row([{ path: at('Film.fr.srt'), bytes: 12 }]),
                7,
                again.deps,
                requeue
            )
        ).resolves.toEqual({ outcome: 'requeued' });
        expect(again.removed).toEqual([FILM, at('Film.fr.srt')]);
        expect(requeue).toHaveBeenCalledWith(7);
    });
});
