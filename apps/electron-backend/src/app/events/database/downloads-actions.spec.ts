import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    expectManagedPathLookup,
    getHandler,
    MANAGED_PATH_STATE,
    mockBroadcastDownloadUpdate,
    mockInspectDetails,
    mockLstat,
    mockLstatSync,
    mockManagedPath,
    mockOpenPath,
    mockPauseDownload,
    mockRedownloadMissingRequest,
    mockResumeDownloadRequest,
    mockRunningDownloadOf,
    mockShowItemInFolder,
    setupDownloadsEventsHarness,
} from './downloads.test-helpers';

describe('downloads events: pause, resume, and reveal', () => {
    beforeEach(async () => {
        await setupDownloadsEventsHarness();
    });

    it.each([
        'cmd',
        'exe',
        'bat',
        'ps1',
        'lnk',
        'url',
        'html',
        'desktop',
        'mp4.exe',
    ])(
        'refuses OS playback of an existing managed .%s download',
        async (extension) => {
            mockManagedPath(MANAGED_PATH_STATE.MANAGED);
            mockLstat.mockReturnValue({
                isFile: () => true,
                isSymbolicLink: () => false,
            });
            for (const channel of [
                'DOWNLOADS_PLAY_FILE',
                'DOWNLOADS_OPEN_FILE_HERE',
            ]) {
                await expect(
                    getHandler(channel)(null, `/downloads/Movie.${extension}`)
                ).resolves.toEqual({
                    error: 'Unsupported download media type',
                    success: false,
                });
            }
            expect(mockOpenPath).not.toHaveBeenCalled();
        }
    );

    it.each(['DOWNLOADS_PLAY_FILE', 'DOWNLOADS_REVEAL_FILE'])(
        'keeps %s responsive when a filesystem probe never answers',
        async (channel) => {
            jest.useFakeTimers();
            try {
                mockManagedPath(MANAGED_PATH_STATE.MANAGED);
                mockLstat.mockReturnValue(new Promise(() => undefined));
                mockLstatSync.mockImplementation(() => {
                    throw new Error(
                        'Synchronous filesystem access is forbidden'
                    );
                });
                const response = getHandler(channel)(
                    null,
                    '/downloads/slow-nas.mp4'
                );
                await jest.advanceTimersByTimeAsync(1001);
                await expect(response).resolves.toEqual({ success: true });
                expect(mockLstatSync).not.toHaveBeenCalled();
                expect(
                    channel === 'DOWNLOADS_PLAY_FILE'
                        ? mockOpenPath
                        : mockShowItemInFolder
                ).toHaveBeenCalledWith('/downloads/slow-nas.mp4');
            } finally {
                jest.useRealTimers();
            }
        }
    );

    it('maps a successful runtime pause to a success response', async () => {
        mockPauseDownload.mockResolvedValue(true);
        const consoleLog = jest
            .spyOn(console, 'log')
            .mockImplementation(() => undefined);

        try {
            await expect(
                getHandler('DOWNLOADS_PAUSE')(null, 42)
            ).resolves.toEqual({ success: true });
        } finally {
            consoleLog.mockRestore();
        }

        expect(mockPauseDownload).toHaveBeenCalledWith(42);
    });

    it('maps an unknown pause target to an error response', async () => {
        mockPauseDownload.mockResolvedValue(false);
        const consoleLog = jest
            .spyOn(console, 'log')
            .mockImplementation(() => undefined);

        try {
            await expect(
                getHandler('DOWNLOADS_PAUSE')(null, 42)
            ).resolves.toEqual({
                error: 'Download not found in queue',
                success: false,
            });
        } finally {
            consoleLog.mockRestore();
        }
    });

    it('forwards resume requests with the download folder and returns the result', async () => {
        mockResumeDownloadRequest.mockResolvedValue({
            error: 'Can only resume paused downloads',
            success: false,
        });

        await expect(
            getHandler('DOWNLOADS_RESUME')(null, 42, '/downloads')
        ).resolves.toEqual({
            error: 'Can only resume paused downloads',
            success: false,
        });

        expect(mockResumeDownloadRequest).toHaveBeenCalledWith(
            42,
            '/downloads',
            expect.anything()
        );
    });

    it('forwards missing-file recovery by managed download id', async () => {
        mockRedownloadMissingRequest.mockResolvedValue({
            recovered: true,
            success: true,
        });

        await expect(
            getHandler('DOWNLOADS_REDOWNLOAD_MISSING')(null, 42)
        ).resolves.toEqual({
            recovered: true,
            success: true,
        });
        expect(mockRedownloadMissingRequest).toHaveBeenCalledWith(42);
        expect(mockBroadcastDownloadUpdate).toHaveBeenCalledTimes(1);
    });

    describe.each([
        {
            channel: 'DOWNLOADS_REVEAL_FILE',
            filePath: '/downloads/reveal-boundary.mp4',
            operation: 'reveal',
        },
        {
            channel: 'DOWNLOADS_PLAY_FILE',
            filePath: '/downloads/play-boundary.mp4',
            operation: 'play',
        },
        {
            channel: 'DOWNLOADS_OPEN_FILE_HERE',
            filePath: '/downloads/here-boundary.mp4',
            operation: 'open here',
        },
    ])('$operation managed-path boundary', ({ channel, filePath }) => {
        it('rejects an unmanaged database path before accessing the filesystem', async () => {
            const lookup = mockManagedPath(MANAGED_PATH_STATE.UNMANAGED);

            await expect(getHandler(channel)(null, filePath)).resolves.toEqual({
                error: 'File not found',
                success: false,
            });

            expectManagedPathLookup(lookup, filePath);
            expect(mockLstat).not.toHaveBeenCalled();
            expect(mockOpenPath).not.toHaveBeenCalled();
            expect(mockShowItemInFolder).not.toHaveBeenCalled();
        });

        it('rejects a managed database path that is missing from disk', async () => {
            const lookup = mockManagedPath(MANAGED_PATH_STATE.MANAGED);
            mockLstat.mockImplementation(() => {
                throw Object.assign(new Error('missing'), { code: 'ENOENT' });
            });

            await expect(getHandler(channel)(null, filePath)).resolves.toEqual({
                error: 'File not found',
                success: false,
            });

            expectManagedPathLookup(lookup, filePath);
            expect(mockLstat).toHaveBeenCalledTimes(1);
            expect(mockLstat).toHaveBeenCalledWith(filePath);
            expect(mockOpenPath).not.toHaveBeenCalled();
            expect(mockShowItemInFolder).not.toHaveBeenCalled();
        });

        it.each([
            [
                'directory',
                {
                    isFile: () => false,
                    isSymbolicLink: () => false,
                },
            ],
            [
                'symbolic link',
                {
                    isFile: () => true,
                    isSymbolicLink: () => true,
                },
            ],
        ])('rejects a managed %s', async (_label, stats) => {
            const lookup = mockManagedPath(MANAGED_PATH_STATE.MANAGED);
            mockLstat.mockReturnValue(stats);

            await expect(getHandler(channel)(null, filePath)).resolves.toEqual({
                error: 'File not found',
                success: false,
            });

            expectManagedPathLookup(lookup, filePath);
            expect(mockLstat).toHaveBeenCalledWith(filePath);
            expect(mockOpenPath).not.toHaveBeenCalled();
            expect(mockShowItemInFolder).not.toHaveBeenCalled();
        });

        it('fails closed when the managed-path database query rejects', async () => {
            const lookup = mockManagedPath(MANAGED_PATH_STATE.ERROR);
            const consoleError = jest
                .spyOn(console, 'error')
                .mockImplementation(() => undefined);

            try {
                await expect(
                    getHandler(channel)(null, filePath)
                ).resolves.toEqual({
                    error: 'File not found',
                    success: false,
                });
                expect(consoleError).toHaveBeenCalledTimes(1);
                expect(consoleError).toHaveBeenCalledWith(
                    'Error verifying managed download path:',
                    expect.objectContaining({
                        message: 'database unavailable',
                    })
                );
            } finally {
                consoleError.mockRestore();
            }

            expectManagedPathLookup(lookup, filePath);
            expect(mockLstat).not.toHaveBeenCalled();
            expect(mockOpenPath).not.toHaveBeenCalled();
            expect(mockShowItemInFolder).not.toHaveBeenCalled();
        });
    });

    it('reveals a managed file that exists on disk', async () => {
        const filePath = '/downloads/reveal-success.mp4';
        const lookup = mockManagedPath(MANAGED_PATH_STATE.MANAGED);
        mockLstat.mockReturnValue({
            isFile: () => true,
            isSymbolicLink: () => false,
        });

        await expect(
            getHandler('DOWNLOADS_REVEAL_FILE')(null, filePath)
        ).resolves.toEqual({ success: true });

        expectManagedPathLookup(lookup, filePath);
        expect(mockLstat).toHaveBeenCalledTimes(1);
        expect(mockLstat).toHaveBeenCalledWith(filePath);
        expect(mockShowItemInFolder).toHaveBeenCalledTimes(1);
        expect(mockShowItemInFolder).toHaveBeenCalledWith(filePath);
        expect(mockOpenPath).not.toHaveBeenCalled();
    });

    it('gives the app’s own player an address for a managed file on the disk (idea 130)', async () => {
        mockManagedPath(MANAGED_PATH_STATE.MANAGED);
        mockLstat.mockReturnValue({
            isFile: () => true,
            isSymbolicLink: () => false,
        });

        await expect(
            getHandler('DOWNLOADS_OPEN_FILE_HERE')(null, '/downloads/here.mkv')
        ).resolves.toEqual({
            success: true,
            url: expect.stringMatching(
                /^http:\/\/127\.0\.0\.1:\d+\/film\/[\w-]{24}\/film\.mkv$/
            ),
        });
        expect(mockOpenPath).not.toHaveBeenCalled();
    });

    it('reads the size of a film’s picture in its file, and in nothing else (Hugo, 25 Dec 2026 at 20:04)', async () => {
        const read = (filePath: string) =>
            getHandler('DOWNLOADS_VIDEO_SIZE')(null, filePath);
        const videoSize = { height: 304, width: 720 };
        mockManagedPath(MANAGED_PATH_STATE.MANAGED);
        mockLstat.mockReturnValue({
            isFile: () => true,
            isSymbolicLink: () => false,
        });
        mockInspectDetails.mockResolvedValueOnce({ videoSize });
        // Even one the app does not play: an old format is worth a better copy.
        await expect(read('/downloads/old.avi')).resolves.toEqual(videoSize);
        expect(mockInspectDetails.mock.calls).toEqual([
            [{ url: '/downloads/old.avi' }],
        ]);

        await expect(read('/downloads/sound.mka.mkv')).resolves.toBeNull();
        mockInspectDetails.mockRejectedValueOnce(new Error('unreadable'));
        await expect(read('/downloads/cut.mkv')).resolves.toBeNull();

        // To read a list is to read the stream it names, on his account.
        mockInspectDetails.mockClear();
        for (const name of ['a.m3u8', 'a.M3U', 'a.mpd', 'a.mkv.exe']) {
            await expect(read(`/downloads/${name}`)).resolves.toBeNull();
        }
        mockLstat.mockImplementation(() => {
            throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        });
        await expect(read('/downloads/gone.mkv')).resolves.toBeNull();
        mockLstat.mockReturnValue({
            isFile: () => true,
            isSymbolicLink: () => false,
        });
        mockManagedPath(MANAGED_PATH_STATE.UNMANAGED);
        await expect(read('/elsewhere/his.mkv')).resolves.toBeNull();
        expect(mockInspectDetails).not.toHaveBeenCalled();
    });

    describe('a film still downloading, in the app’s own player (idea 131)', () => {
        interface Task {
            cancelRequested?: boolean;
            catchup?: object;
            endAsked?: number;
            filmEnd?: object;
            rangeResumable?: boolean;
            reopen?: () => void;
            totalBytes: number | null;
            transferRestarts?: number;
            waitsForPlace?: boolean;
        }
        const TOTAL = 10_000_000;
        let dir: string;
        let film: string;
        let task: Task | null;
        /** Where the film's end was asked from, each time it was. */
        let asked: number[];

        /** A download which brings the end as soon as the player wants it. */
        function running(more: Partial<Task> = {}): Task {
            const own: Task = {
                rangeResumable: true,
                reopen: () => {
                    if (own.endAsked === undefined) return;
                    asked.push(own.endAsked);
                    own.filmEnd = {
                        bytes: Buffer.alloc(0),
                        from: own.endAsked,
                        restarts: own.transferRestarts ?? 0,
                    };
                    own.endAsked = undefined;
                },
                totalBytes: TOTAL,
                ...more,
            };
            return own;
        }

        /** An MP4 box, `size` as it says it; `wide` writes it on 64 bits. */
        function box(
            type: string,
            size: number,
            { wide = false, written = size } = {}
        ): Buffer {
            const bytes = Buffer.alloc(written);
            bytes.writeUInt32BE(wide ? 1 : size, 0);
            bytes.write(type, 4, 'latin1');
            if (wide) bytes.writeBigUInt64BE(BigInt(size), 8);
            return bytes;
        }
        const ITS_INDEX_LAST = [
            box('ftyp', 24),
            box('mdat', 9_000_000, { written: 64 }),
        ];

        const CLUSTER = '1f43b675';
        const CUES = '1c53bb6b';
        const TAGS = '1254c367';
        function element(id: string, ...content: Buffer[]): Buffer {
            const bytes = Buffer.concat(content);
            const size = Buffer.alloc(8);
            size[0] = 1;
            size.writeUInt32BE(bytes.length, 4);
            return Buffer.concat([Buffer.from(id, 'hex'), size, bytes]);
        }
        /** A `.mkv`: its table says where its parts are, from byte 44 on. */
        const mkv = (...places: [string, number][]) =>
            Buffer.concat([
                element('1a45dfa3', Buffer.alloc(20)),
                // Its size is not known while it is written.
                Buffer.from('1853806701ffffffffffffff', 'hex'),
                ...(places.length > 0
                    ? [element('114d9b74', ...places.map(seek))]
                    : []),
                element(CLUSTER, Buffer.alloc(400)),
            ]);
        function seek([id, place]: [string, number]): Buffer {
            const at = Buffer.alloc(4);
            at.writeUInt32BE(place);
            return element(
                '4dbb',
                element('53ab', Buffer.from(id, 'hex')),
                element('53ac', at)
            );
        }

        /** A `.ts`: nothing to look up. */
        const FROM_ITS_START = Buffer.alloc(400, 0x47);
        const write = (...bytes: Buffer[]) =>
            writeFile(`${film}.part`, Buffer.concat(bytes));
        const open = (path = film) =>
            getHandler('DOWNLOADS_OPEN_FILE_HERE')(null, path);
        const NOT_THERE = { error: 'File not found', success: false };

        beforeEach(async () => {
            dir = await mkdtemp(join(tmpdir(), 'aurora-coming-'));
            film = join(dir, 'next.mp4');
            asked = [];
            task = running();
            mockRunningDownloadOf.mockImplementation((path: string) =>
                path === film ? task : null
            );
            // Its row is there, its own name on the disk is not yet.
            mockManagedPath(MANAGED_PATH_STATE.MANAGED);
            mockLstat.mockImplementation(() => {
                throw Object.assign(new Error('missing'), { code: 'ENOENT' });
            });
        });
        afterEach(() => rm(dir, { force: true, recursive: true }));

        const PLAYS = {
            success: true,
            url: expect.stringMatching(
                /^http:\/\/127\.0\.0\.1:\d+\/film\/[\w-]{24}\/film\.mp4$/
            ),
        };

        it.each<[string, Buffer[]]>([
            ['a film read from its start', [FROM_ITS_START]],
            ['an MP4, its index first', [box('ftyp', 24), box('moov', 64)]],
            [
                'an MP4, its index behind a wide box',
                [
                    box('ftyp', 24),
                    box('free', 32, { wide: true }),
                    box('moov', 64),
                ],
            ],
            ['a .mkv, its jumps already there', [mkv([CUES, 30])]],
            [
                'a .mkv whose table names pictures to come',
                [mkv([CUES, 30], [CLUSTER, 5_000_000])],
            ],
            ['a .mkv without a table of its parts', [mkv()]],
        ])('plays %s as it comes, nothing else asked', async (_said, bytes) => {
            await write(...bytes);

            await expect(open()).resolves.toEqual(PLAYS);
            expect(asked).toEqual([]);
        });

        // A little before it: the player reads by blocks.
        it.each<[string, number, Buffer[]]>([
            ['an MP4, after its pictures', 9_000_024, ITS_INDEX_LAST],
            [
                'an MP4 over 4 GB, on a wide box',
                9_000_024,
                [
                    box('ftyp', 24),
                    box('mdat', 9_000_000, { wide: true, written: 64 }),
                ],
            ],
            [
                'a .mkv, its jumps then its tags',
                8_000_044,
                [
                    mkv(
                        [CLUSTER, 5_000_000],
                        [TAGS, 9_000_000],
                        [CUES, 8_000_000]
                    ),
                ],
            ],
        ])(
            'asks first for the end the player looks up in %s',
            async (_said, place, bytes) => {
                await write(...bytes);

                await expect(open()).resolves.toEqual(PLAYS);
                expect(asked).toEqual([place - 64 * 1024]);
            }
        );

        it.each<[string, Buffer[]]>([
            ['an MP4 of a few bytes', [box('ftyp', 24)]],
            [
                'an MP4 whose pictures go on to its end',
                [box('ftyp', 24), box('mdat', 0, { written: 64 })],
            ],
            ['a .mkv of a few bytes', [mkv([CUES, 8_000_000]).subarray(0, 60)]],
        ])('does not know yet, of %s', async (_said, bytes) => {
            await write(...bytes);

            await expect(open()).resolves.toEqual(NOT_THERE);
            expect(asked).toEqual([]);
        });

        it('asks for that end once, unless the film is begun again', async () => {
            await write(...ITS_INDEX_LAST);
            await Promise.all([open(), open()]);
            await expect(open()).resolves.toEqual(PLAYS);
            expect(asked).toHaveLength(1);

            task!.transferRestarts = 1;
            await expect(open()).resolves.toEqual(PLAYS);
            expect(asked).toHaveLength(2);
        });

        it.each<[string, Partial<Task>]>([
            ['its server cannot jump', { rangeResumable: false }],
            ['somebody has the account’s place', { waitsForPlace: true }],
            ['its end is too long to keep', { totalBytes: 60_000_000 }],
            ['it is cancelled', { cancelRequested: true }],
            [
                'it is begun again meanwhile',
                { reopen: () => void (task!.transferRestarts = 1) },
            ],
            ['it ends meanwhile', { reopen: () => void (task = null) }],
        ])('leaves it to the provider at once when %s', async (_said, more) => {
            task = running(more);
            await write(...ITS_INDEX_LAST);

            const clicked = Date.now();
            await expect(open()).resolves.toEqual(NOT_THERE);
            expect(Date.now() - clicked).toBeLessThan(5000);
            expect(asked).toEqual([]);
        });

        it('leaves to the provider an archive, a size it did not say, and a film nothing downloads', async () => {
            await write(FROM_ITS_START);
            task = running({ catchup: {} });
            await expect(open()).resolves.toEqual(NOT_THERE);
            task = running({ totalBytes: null });
            await expect(open()).resolves.toEqual(NOT_THERE);
            task = null;
            await expect(open()).resolves.toEqual(NOT_THERE);
        });

        it('opens nothing but a film, even while it downloads', async () => {
            film = join(dir, 'next.exe');
            await write(FROM_ITS_START);
            await expect(open()).resolves.toEqual({
                error: 'Unsupported download media type',
                success: false,
            });
        });

        it('is the same film paused and resumed, another one begun again or cancelled', async () => {
            const { comingFilmOf } = await import('./download-coming');
            await write(FROM_ITS_START);
            const coming = await comingFilmOf(film);
            expect(coming?.size).toBe(TOTAL);
            expect(coming?.same()).toBe(true);

            task = null;
            expect(coming?.same()).toBe(true);
            const resumed = running();
            task = resumed;
            expect(coming?.same()).toBe(true);
            // The provider changed its film: written again from its first byte.
            resumed.transferRestarts = 1;
            expect(coming?.same()).toBe(false);

            const again = await comingFilmOf(film);
            expect(again?.same()).toBe(true);
            resumed.cancelRequested = true;
            expect(again?.same()).toBe(false);
        });
    });

    it('waits for the native shell before reporting a managed file as played', async () => {
        const filePath = '/downloads/play-success.mp4';
        const lookup = mockManagedPath(MANAGED_PATH_STATE.MANAGED);
        mockLstat.mockReturnValue({
            isFile: () => true,
            isSymbolicLink: () => false,
        });
        let resolveOpenPath!: (value: string) => void;
        const openPathResult = new Promise<string>((resolve) => {
            resolveOpenPath = resolve;
        });
        mockOpenPath.mockReturnValue(openPathResult);

        let responseSettled = false;
        const response = getHandler('DOWNLOADS_PLAY_FILE')(null, filePath).then(
            (result) => {
                responseSettled = true;
                return result;
            }
        );
        await new Promise<void>((resolve) => setImmediate(resolve));

        expectManagedPathLookup(lookup, filePath);
        expect(mockLstat).toHaveBeenCalledTimes(1);
        expect(mockLstat).toHaveBeenCalledWith(filePath);
        expect(mockOpenPath).toHaveBeenCalledTimes(1);
        expect(mockOpenPath).toHaveBeenCalledWith(filePath);
        expect(mockShowItemInFolder).not.toHaveBeenCalled();
        expect(responseSettled).toBe(false);

        resolveOpenPath('');
        await expect(response).resolves.toEqual({ success: true });
    });

    it('returns the native shell error when playback fails but the file remains available', async () => {
        const filePath = '/downloads/play-shell-error.mp4';
        const lookup = mockManagedPath(MANAGED_PATH_STATE.MANAGED);
        mockLstat.mockReturnValue({
            isFile: () => true,
            isSymbolicLink: () => false,
        });
        mockOpenPath.mockResolvedValue('No application can open this file');

        await expect(
            getHandler('DOWNLOADS_PLAY_FILE')(null, filePath)
        ).resolves.toEqual({
            error: 'No application can open this file',
            success: false,
        });

        expectManagedPathLookup(lookup, filePath);
        expect(mockLstat).toHaveBeenCalledTimes(2);
    });

    it('reports a file-disappeared race when the native shell cannot open the path', async () => {
        const filePath = '/downloads/play-disappeared.mp4';
        const lookup = mockManagedPath(MANAGED_PATH_STATE.MANAGED);
        mockLstat
            .mockReturnValueOnce({
                isFile: () => true,
                isSymbolicLink: () => false,
            })
            .mockImplementationOnce(() => {
                throw Object.assign(new Error('missing'), { code: 'ENOENT' });
            });
        mockOpenPath.mockResolvedValue('The file does not exist');

        await expect(
            getHandler('DOWNLOADS_PLAY_FILE')(null, filePath)
        ).resolves.toEqual({
            error: 'File not found',
            success: false,
        });

        expectManagedPathLookup(lookup, filePath);
        expect(mockLstat).toHaveBeenCalledTimes(2);
    });
});
