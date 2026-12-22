import {
    downloadFolderExists,
    type DownloadFolderStat,
    oneStatPerFolder,
    statOutsideNetworkMounts,
} from './download-folder-exists';

type FolderProbeModule = typeof import('./download-folder-exists');

/** What a fake `lstat` answers: only whether the path is a link. */
type LinkInfo = { isSymbolicLink(): boolean };

/** The Kelvin sign (U+212A): a `k` once the case is folded the Unicode way. */
const KELVIN = String.fromCharCode(0x212a);

// 3R-SAUVEGARDE-DOSSIER-TELECHARGEMENT (Hugo, 7 Dec 2026 at 03:14): the probe
// behind a backup file's download folder: under Windows a drive-letter path
// only (never `\\host\share`), elsewhere an absolute path but never `/net`,
// `/Network` or below them (any letter case, Linux too, and from macOS's
// `/System/Volumes/Data`), not even through a link or a `..` on the disk; and
// bounded in time.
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

            await expect(
                downloadFolderExists(folder, { platform: 'win32', stat })
            ).resolves.toBe(true);
            expect(stat).toHaveBeenCalledWith(folder);
            expect(stat).toHaveBeenCalledTimes(1);
            expect(jest.getTimerCount()).toBe(0);
        }
    );

    it('says false for a file and for a path that is not there, and leaves no timer', async () => {
        const file = statFinding(false);
        await expect(
            downloadFolderExists('C:\\Films', {
                platform: 'win32',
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
                platform: 'win32',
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
                platform: 'win32',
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
            platform: 'win32',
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
            platform: 'win32',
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
                platform: 'win32',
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
            platform: 'win32',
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
            platform: 'win32',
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
        ['a network share', '\\\\NAS\\Films'],
        ['a network share with slashes', '//NAS/Films'],
        ['a long network path', '\\\\?\\UNC\\NAS\\Films'],
        ['a long local path', '\\\\?\\C:\\Films'],
        ['a device path', '\\\\.\\pipe\\x'],
        ['an empty text', ''],
        ['spaces only', '   '],
        ['a number', 42],
        ['an array holding a drive path', ['C:\\Films']],
    ])(
        'says false for %s under Windows, without calling stat',
        async (_case, folder) => {
            const stat = statFinding(true);

            await expect(
                downloadFolderExists(folder, { platform: 'win32', stat })
            ).resolves.toBe(false);
            expect(stat).not.toHaveBeenCalled();
        }
    );

    it('outside Windows, probes an absolute path only', async () => {
        const stat = statFinding(true);

        await expect(
            downloadFolderExists('/srv/Films', { platform: 'linux', stat })
        ).resolves.toBe(true);
        await expect(
            downloadFolderExists('Films', { platform: 'linux', stat })
        ).resolves.toBe(false);
        await expect(
            downloadFolderExists('C:\\Films', { platform: 'linux', stat })
        ).resolves.toBe(false);
        await expect(
            downloadFolderExists('\\\\NAS\\Films', { platform: 'linux', stat })
        ).resolves.toBe(false);
        await expect(
            downloadFolderExists('\\srv\\Films', { platform: 'linux', stat })
        ).resolves.toBe(false);
        await expect(
            downloadFolderExists(42, { platform: 'linux', stat })
        ).resolves.toBe(false);
        expect(stat).toHaveBeenCalledTimes(1);
        expect(stat).toHaveBeenCalledWith('/srv/Films');
    });

    it.each([
        '/net/NAS/Films',
        '/Network/Servers/NAS/Films',
        '/net',
        '/Network',
        '//net/NAS/Films',
        '/./net/NAS/Films',
        '/Users/../net/NAS/Films',
        '/NET/NAS/Films',
        '/network/Servers/NAS/Films',
        '/System/Volumes/Data/net/NAS/Films',
        `/Networ${KELVIN}/Servers/NAS/Films`,
        '/System/Volumes/Data/Network/Servers/NAS/Films',
        // A ligature a disk folding case in full takes for `st`.
        `/Sy${String.fromCharCode(0xfb06)}em/Volumes/Data/net/NAS/Films`,
    ])(
        'under macOS, says false for the network mount %s, without calling stat',
        async (folder) => {
            const stat = statFinding(true);
            await expect(
                downloadFolderExists(folder, { platform: 'darwin', stat })
            ).resolves.toBe(false);
            expect(stat).not.toHaveBeenCalled();
        }
    );

    it('under macOS, still probes a local absolute folder', async () => {
        const stat = statFinding(true);
        await expect(
            downloadFolderExists('/Users/x/Movies', {
                platform: 'darwin',
                stat,
            })
        ).resolves.toBe(true);
        await expect(
            downloadFolderExists('/netflix', { platform: 'darwin', stat })
        ).resolves.toBe(true);
        await expect(
            downloadFolderExists('/Networks', { platform: 'darwin', stat })
        ).resolves.toBe(true);
        await expect(
            downloadFolderExists('/System/Volumes/Data/Users/x/Movies', {
                platform: 'darwin',
                stat,
            })
        ).resolves.toBe(true);
        await expect(
            downloadFolderExists('/System/Volumes/Data/netflix', {
                platform: 'darwin',
                stat,
            })
        ).resolves.toBe(true);
        expect(stat).toHaveBeenCalledTimes(5);
    });

    it.each([
        '/net/NAS/Films',
        '/net',
        '//net/NAS/Films',
        '/srv/../net/NAS/Films',
        '/NET/NAS/Films',
    ])(
        'under Linux too, says false for %s (the autofs /net, in any letter case), without calling stat',
        async (folder) => {
            const stat = statFinding(true);
            await expect(
                downloadFolderExists(folder, { platform: 'linux', stat })
            ).resolves.toBe(false);
            expect(stat).not.toHaveBeenCalled();
        }
    );

    it('under Linux too, says false for /Network, without calling stat', async () => {
        const stat = statFinding(true);
        await expect(
            downloadFolderExists('/Network/Servers/NAS/Films', {
                platform: 'linux',
                stat,
            })
        ).resolves.toBe(false);
        expect(stat).not.toHaveBeenCalled();
    });

    it('gives each probe its own 1 s, even when it shares a pending stat', async () => {
        const lowLevel = jest.fn<Promise<DownloadFolderStat>, [string]>(
            () => new Promise<DownloadFolderStat>(() => undefined)
        );
        const stat = oneStatPerFolder(lowLevel);
        const first = downloadFolderExists('Z:\\Films', {
            platform: 'win32',
            stat,
        });
        jest.advanceTimersByTime(600);
        const second = downloadFolderExists('Z:\\Films', {
            platform: 'win32',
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
            const first = probe('C:\\Films', { platform: 'win32' });
            const second = probe('C:\\Films', { platform: 'win32' });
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

    it('outside Windows, resolves the path before the real stat', async () => {
        const realStatLike = jest.fn<Promise<DownloadFolderStat>, [string]>(
            () => Promise.resolve({ isDirectory: () => true })
        );
        const realLstat = jest.fn<Promise<LinkInfo>, [string]>((path) =>
            Promise.resolve({
                isSymbolicLink: () => path === '/proc/self/root',
            })
        );
        const realReadlink = jest.fn<Promise<string>, [string]>(() =>
            Promise.resolve('/')
        );
        jest.doMock('node:fs/promises', () => ({
            lstat: realLstat,
            readlink: realReadlink,
            stat: realStatLike,
        }));
        try {
            let fresh: FolderProbeModule | undefined;
            jest.isolateModules(() => {
                fresh = jest.requireActual('./download-folder-exists');
            });
            const { downloadFolderExists: probe } = fresh as FolderProbeModule;
            await expect(
                probe('/proc/self/root/net/NAS/Films', { platform: 'linux' })
            ).resolves.toBe(false);
            expect(realStatLike).not.toHaveBeenCalled();
            expect(realLstat).not.toHaveBeenCalledWith('/net');

            await expect(
                probe('/srv/Films', { platform: 'linux' })
            ).resolves.toBe(true);
            expect(realLstat).toHaveBeenCalledWith('/srv');
            expect(realStatLike.mock.calls).toEqual([['/srv/Films']]);
        } finally {
            jest.dontMock('node:fs/promises');
        }
    });

    it('outside Windows, shares the whole resolution between two probes of the same folder', async () => {
        const realStatLike = jest.fn<Promise<DownloadFolderStat>, [string]>(
            () => Promise.resolve({ isDirectory: () => true })
        );
        const realLstat = jest.fn<Promise<LinkInfo>, [string]>(() =>
            Promise.resolve({ isSymbolicLink: () => false })
        );
        const realReadlink = jest.fn<Promise<string>, [string]>(() =>
            Promise.resolve('/')
        );
        jest.doMock('node:fs/promises', () => ({
            lstat: realLstat,
            readlink: realReadlink,
            stat: realStatLike,
        }));
        try {
            let fresh: FolderProbeModule | undefined;
            jest.isolateModules(() => {
                fresh = jest.requireActual('./download-folder-exists');
            });
            const { downloadFolderExists: probe } = fresh as FolderProbeModule;
            const first = probe('/srv/Films', { platform: 'linux' });
            const second = probe('/srv/Films', { platform: 'linux' });
            expect(realLstat.mock.calls).toEqual([['/srv']]);
            await expect(Promise.all([first, second])).resolves.toEqual([
                true,
                true,
            ]);
            expect(realLstat.mock.calls).toEqual([['/srv'], ['/srv/Films']]);
            expect(realStatLike).toHaveBeenCalledTimes(1);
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

describe('statOutsideNetworkMounts', () => {
    /** A fake disk: `links` maps each link to its target; nothing else is one. */
    function fakeDisk(links: Record<string, string>) {
        const lstat = jest.fn<Promise<LinkInfo>, [string]>((path) =>
            Promise.resolve({ isSymbolicLink: () => path in links })
        );
        const readlink = jest.fn<Promise<string>, [string]>((path) =>
            Promise.resolve(links[path])
        );
        const stat = jest.fn<Promise<DownloadFolderStat>, [string]>(() =>
            Promise.resolve({ isDirectory: () => true })
        );
        return { lstat, readlink, stat };
    }

    // Links these systems ship: macOS's boot volume, Linux's /proc root and
    // systemd's /var/run.
    const systemLinks: Record<string, string> = {
        '/Volumes/Macintosh HD': '/',
        '/proc/self': '4242',
        '/proc/4242/root': '/',
        '/var/run': '../run',
    };

    it.each<[string, string[][]]>([
        [
            '/Volumes/Macintosh HD/net/NAS/Films',
            [['/Volumes'], ['/Volumes/Macintosh HD']],
        ],
        [
            '/proc/self/root/net/NAS/Films',
            [['/proc'], ['/proc/self'], ['/proc/4242'], ['/proc/4242/root']],
        ],
        [
            '/var/run/../net/NAS/Films',
            [['/var'], ['/var/run'], ['/var/..'], ['/run'], ['/run/..']],
        ],
    ])(
        'never steps into /net reached through a link or a real .. (%s)',
        async (folder, lstatCalls) => {
            const disk = fakeDisk(systemLinks);
            const info = await statOutsideNetworkMounts(folder, disk);
            expect(info.isDirectory()).toBe(false);
            expect(disk.stat).not.toHaveBeenCalled();
            expect(disk.lstat).not.toHaveBeenCalledWith('/net');
            expect(disk.lstat).not.toHaveBeenCalledWith('/net/NAS');
            expect(disk.lstat.mock.calls).toEqual(lstatCalls);
        }
    );

    it('applies a real .. from where the link led, not from the text', async () => {
        const disk = fakeDisk(systemLinks);
        const info = await statOutsideNetworkMounts(
            '/var/run/../srv/Films',
            disk
        );
        expect(info.isDirectory()).toBe(true);
        expect(disk.stat.mock.calls).toEqual([['/srv/Films']]);
    });

    it.each(['/home/x/NAS', '/home/x/NAS/Films', '/srv/nas/Films'])(
        'never steps into /net named by a link target (%s)',
        async (folder) => {
            const disk = fakeDisk({
                '/home/x/NAS': '/net/NAS',
                '/srv/nas': '../net/NAS',
            });
            const info = await statOutsideNetworkMounts(folder, disk);
            expect(info.isDirectory()).toBe(false);
            expect(disk.stat).not.toHaveBeenCalled();
            expect(disk.lstat).not.toHaveBeenCalledWith('/net');
            expect(disk.readlink).toHaveBeenCalledTimes(1);
        }
    );

    it('folds case in full on the resolved path too (a ligature for st)', async () => {
        const system = `/Sy${String.fromCharCode(0xfb06)}em/Volumes/Data`;
        const disk = fakeDisk({ '/home/x/NAS': `${system}/net/NAS` });
        const info = await statOutsideNetworkMounts('/home/x/NAS/Films', disk);
        expect(info.isDirectory()).toBe(false);
        expect(disk.stat).not.toHaveBeenCalled();
        expect(disk.lstat).not.toHaveBeenCalledWith(`${system}/net`);
    });

    it('asks the disk before a ..: one in a file rejects, without stat', async () => {
        const disk = fakeDisk({});
        disk.lstat.mockImplementation((path) =>
            path === '/etc/hosts/..'
                ? Promise.reject(
                      Object.assign(new Error('ENOTDIR'), { code: 'ENOTDIR' })
                  )
                : Promise.resolve({ isSymbolicLink: () => false })
        );
        await expect(
            statOutsideNetworkMounts('/etc/hosts/../Films', disk)
        ).rejects.toThrow('ENOTDIR');
        expect(disk.lstat.mock.calls).toEqual([
            ['/etc'],
            ['/etc/hosts'],
            ['/etc/hosts/..'],
        ]);
        expect(disk.stat).not.toHaveBeenCalled();
    });

    it('refuses a path longer than the system allows, without reading it', async () => {
        const disk = fakeDisk({});
        const info = await statOutsideNetworkMounts(
            '/a/..'.repeat(1000) + '/Films',
            disk
        );
        expect(info.isDirectory()).toBe(false);
        expect(disk.lstat).not.toHaveBeenCalled();
        expect(disk.stat).not.toHaveBeenCalled();
    });

    it('follows a link to a local folder and stats the resolved path', async () => {
        const disk = fakeDisk({ '/var': 'private/var' });
        const info = await statOutsideNetworkMounts(
            '/var/folders/x/Films',
            disk
        );
        expect(info.isDirectory()).toBe(true);
        expect(disk.stat.mock.calls).toEqual([
            ['/private/var/folders/x/Films'],
        ]);
    });

    it('stats a path without any link as written', async () => {
        const disk = fakeDisk({});
        const info = await statOutsideNetworkMounts('/srv/Films', disk);
        expect(info.isDirectory()).toBe(true);
        expect(disk.lstat.mock.calls).toEqual([['/srv'], ['/srv/Films']]);
        expect(disk.readlink).not.toHaveBeenCalled();
        expect(disk.stat.mock.calls).toEqual([['/srv/Films']]);
    });

    it('gives up after 32 links (a loop), without any stat', async () => {
        const disk = fakeDisk({ '/a': '/b', '/b': '/a' });
        const info = await statOutsideNetworkMounts('/a/Films', disk);
        expect(info.isDirectory()).toBe(false);
        expect(disk.lstat).toHaveBeenCalledTimes(33);
        expect(disk.stat).not.toHaveBeenCalled();
    });

    it('rejects when a component is missing, without any stat', async () => {
        const disk = fakeDisk({});
        disk.lstat.mockRejectedValueOnce(new Error('ENOENT'));
        await expect(
            statOutsideNetworkMounts('/gone/Films', disk)
        ).rejects.toThrow('ENOENT');
        expect(disk.stat).not.toHaveBeenCalled();
    });
});
