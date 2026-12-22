import {
    downloadFolderExists,
    type DownloadFolderStat,
    oneStatPerFolder,
} from './download-folder-exists';

type FolderProbeModule = typeof import('./download-folder-exists');

// 3R-SAUVEGARDE-DOSSIER-TELECHARGEMENT (Hugo, 7 Dec 2026 at 03:14): the probe
// behind a backup file's download folder: a drive-letter path only (never
// `\\host\share`), and bounded in time.
describe('downloadFolderExists', () => {
    /** A fake `stat` that finds a folder (`true`) or a file (`false`). */
    const statFinding = (isDirectory: boolean) =>
        jest.fn<Promise<DownloadFolderStat>, [string]>(async () => ({
            isDirectory: () => isDirectory,
        }));

    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it.each(['C:\\Films', 'D:/Films', 'c:\\Films'])(
        'says true for %s, a folder on this Windows PC, and leaves no timer',
        async (folder) => {
            const stat = statFinding(true);

            await expect(downloadFolderExists(folder, { stat })).resolves.toBe(
                true
            );
            expect(stat).toHaveBeenCalledWith(folder);
            expect(stat).toHaveBeenCalledTimes(1);
            expect(jest.getTimerCount()).toBe(0);
        }
    );

    it('says false for a file and for a path that is not there, and leaves no timer', async () => {
        const file = statFinding(false);
        await expect(
            downloadFolderExists('C:\\Films', {
                stat: file,
            })
        ).resolves.toBe(false);
        expect(file).toHaveBeenCalledTimes(1);
        expect(jest.getTimerCount()).toBe(0);

        const missing = jest.fn<Promise<DownloadFolderStat>, [string]>(() =>
            Promise.reject(new Error('ENOENT'))
        );
        await expect(
            downloadFolderExists('C:\\Films', {
                stat: missing,
            })
        ).resolves.toBe(false);
        expect(missing).toHaveBeenCalledWith('C:\\Films');
        expect(missing).toHaveBeenCalledTimes(1);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('says false when stat throws at once, and leaves no timer', async () => {
        const throwing = jest.fn<Promise<DownloadFolderStat>, [string]>(() => {
            throw new Error('EINVAL');
        });
        await expect(
            downloadFolderExists('C:\\Films', {
                stat: throwing,
            })
        ).resolves.toBe(false);
        expect(throwing).toHaveBeenCalledTimes(1);
        expect(throwing).toHaveBeenCalledWith('C:\\Films');
        expect(jest.getTimerCount()).toBe(0);
    });

    it('says false after 1 000 ms when stat never answers (a mapped drive whose share is unreachable)', async () => {
        const stat = jest.fn<Promise<DownloadFolderStat>, [string]>(
            () => new Promise<DownloadFolderStat>(() => undefined)
        );
        const pending = downloadFolderExists('C:\\Films', {
            stat,
        });
        let answered = false;
        void pending.then(() => {
            answered = true;
        });
        // Not before: at 999 ms, the probe has not answered and still waits
        // on its timer.
        await jest.advanceTimersByTimeAsync(999);
        expect(answered).toBe(false);
        expect(jest.getTimerCount()).toBe(1);
        jest.advanceTimersByTime(1);
        expect(jest.getTimerCount()).toBe(0);
        await expect(pending).resolves.toBe(false);
        expect(stat).toHaveBeenCalledWith('C:\\Films');
    });

    it('honours an injected delay', async () => {
        const never = jest.fn<Promise<DownloadFolderStat>, [string]>(
            () => new Promise<DownloadFolderStat>(() => undefined)
        );
        const short = downloadFolderExists('C:\\Films', {
            stat: never,
            timeoutMs: 50,
        });
        jest.advanceTimersByTime(49);
        expect(jest.getTimerCount()).toBe(1);
        jest.advanceTimersByTime(1);
        expect(jest.getTimerCount()).toBe(0);
        await expect(short).resolves.toBe(false);
    });

    it.each([Number.NaN, -1, Number.POSITIVE_INFINITY, 2_147_483_648, 3e9])(
        'falls back to 1 000 ms on a bad delay (%s)',
        async (timeoutMs) => {
            const never = jest.fn<Promise<DownloadFolderStat>, [string]>(
                () => new Promise<DownloadFolderStat>(() => undefined)
            );
            const bad = downloadFolderExists('C:\\Films', {
                stat: never,
                timeoutMs,
            });
            jest.advanceTimersByTime(999);
            expect(jest.getTimerCount()).toBe(1);
            jest.advanceTimersByTime(1);
            expect(jest.getTimerCount()).toBe(0);
            await expect(bad).resolves.toBe(false);
        }
    );

    it('honours the longest delay Node keeps, 2 147 483 647 ms', async () => {
        const never = jest.fn<Promise<DownloadFolderStat>, [string]>(
            () => new Promise<DownloadFolderStat>(() => undefined)
        );
        const probe = downloadFolderExists('C:\\Films', {
            stat: never,
            timeoutMs: 2_147_483_647,
        });
        jest.advanceTimersByTime(1_000);
        expect(jest.getTimerCount()).toBe(1);
        jest.advanceTimersByTime(2_147_483_646 - 1_000);
        expect(jest.getTimerCount()).toBe(1);
        jest.advanceTimersByTime(1);
        expect(jest.getTimerCount()).toBe(0);
        await expect(probe).resolves.toBe(false);
    });

    it('honours a delay of 0 ms', async () => {
        const never = jest.fn<Promise<DownloadFolderStat>, [string]>(
            () => new Promise<DownloadFolderStat>(() => undefined)
        );
        const probe = downloadFolderExists('C:\\Films', {
            stat: never,
            timeoutMs: 0,
        });
        expect(jest.getTimerCount()).toBe(1);
        jest.advanceTimersByTime(0);
        expect(jest.getTimerCount()).toBe(0);
        await expect(probe).resolves.toBe(false);
    });

    it.each<[string, unknown]>([
        ['a relative path', 'Films'],
        ['a path relative to drive C', 'C:Films'],
        ['a path from the root of the current drive', '\\Films'],
        ['a path from another system', '/Users/x'],
        ['a path from the root with slashes', '/srv/Films'],
        ['a network share', '\\\\NAS\\Films'],
        ['a network share with slashes', '//NAS/Films'],
        ['a long network path', '\\\\?\\UNC\\NAS\\Films'],
        ['a long local path', '\\\\?\\C:\\Films'],
        ['a device path', '\\\\.\\pipe\\x'],
        ['an empty text', ''],
        ['spaces only', '   '],
        ['a number', 42],
        ['an array holding a drive path', ['C:\\Films']],
    ])('says false for %s, without calling stat', async (_case, folder) => {
        const stat = statFinding(true);

        await expect(downloadFolderExists(folder, { stat })).resolves.toBe(
            false
        );
        expect(stat).not.toHaveBeenCalled();
    });

    it('gives each probe its own 1 s, even when it shares a pending stat', async () => {
        const lowLevel = jest.fn<Promise<DownloadFolderStat>, [string]>(
            () => new Promise<DownloadFolderStat>(() => undefined)
        );
        const stat = oneStatPerFolder(lowLevel);
        const first = downloadFolderExists('Z:\\Films', {
            stat,
        });
        jest.advanceTimersByTime(600);
        const second = downloadFolderExists('Z:\\Films', {
            stat,
        });
        expect(lowLevel).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(400);
        await expect(first).resolves.toBe(false);
        expect(jest.getTimerCount()).toBe(1);
        jest.advanceTimersByTime(599);
        expect(jest.getTimerCount()).toBe(1);
        jest.advanceTimersByTime(1);
        expect(jest.getTimerCount()).toBe(0);
        await expect(second).resolves.toBe(false);
    });

    it('shares the real stat between two probes of the same folder', async () => {
        const realLike = jest.fn<Promise<DownloadFolderStat>, [string]>(
            () => new Promise<DownloadFolderStat>(() => undefined)
        );
        jest.doMock('node:fs/promises', () => ({ stat: realLike }));
        try {
            let fresh: FolderProbeModule | undefined;
            jest.isolateModules(() => {
                fresh = jest.requireActual('./download-folder-exists');
            });
            const { downloadFolderExists: probe } = fresh as FolderProbeModule;
            const first = probe('C:\\Films');
            const second = probe('C:\\Films');
            expect(realLike).toHaveBeenCalledTimes(1);
            expect(realLike).toHaveBeenCalledWith('C:\\Films');

            jest.advanceTimersByTime(1000);
            expect(jest.getTimerCount()).toBe(0);
            const answers = Promise.all([first, second]);
            await expect(answers).resolves.toEqual([false, false]);
        } finally {
            jest.dontMock('node:fs/promises');
        }
    });
});

describe('oneStatPerFolder', () => {
    it('runs one real stat per folder at a time, and a new one once it answered', async () => {
        const answers: Array<(info: DownloadFolderStat) => void> = [];
        const lowLevel = jest.fn<Promise<DownloadFolderStat>, [string]>(
            () =>
                new Promise<DownloadFolderStat>((resolve) => {
                    answers.push(resolve);
                })
        );
        const shared = oneStatPerFolder(lowLevel);

        const first = shared('Z:\\Films');
        expect(shared('Z:\\Films')).toBe(first);
        void shared('Z:\\Series');
        expect(lowLevel.mock.calls).toEqual([['Z:\\Films'], ['Z:\\Series']]);

        answers[0]({ isDirectory: () => true });
        await first;
        void shared('Z:\\Films');
        expect(lowLevel).toHaveBeenCalledTimes(3);
    });

    it('forgets a stat that failed, so the next call probes again', async () => {
        const lowLevel = jest
            .fn<Promise<DownloadFolderStat>, [string]>()
            .mockRejectedValueOnce(new Error('ENOENT'))
            .mockResolvedValueOnce({ isDirectory: () => true });
        const shared = oneStatPerFolder(lowLevel);

        await expect(shared('Z:\\Films')).rejects.toThrow('ENOENT');
        const second = await shared('Z:\\Films');
        expect(second.isDirectory()).toBe(true);
        expect(lowLevel).toHaveBeenCalledTimes(2);
    });
});
