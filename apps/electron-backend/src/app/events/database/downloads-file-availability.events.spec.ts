import {
    getHandler,
    mockGetDatabase,
    mockLstat,
    mockLstatSync,
    setupDownloadsEventsHarness,
} from './downloads.test-helpers';

function regularFile() {
    return {
        isFile: () => true,
        isSymbolicLink: () => false,
    };
}

/** How many times the window is told to read the list again, from now on. */
async function listAskedAgain(): Promise<jest.Mock> {
    const told = jest.fn();
    (await import('./download-broadcast')).onDownloadUpdate(told);
    return told;
}

function nextEventLoopTurn(): Promise<void> {
    return new Promise((resolve) => setImmediate(resolve));
}

describe('downloads events: file availability', () => {
    beforeEach(async () => {
        await setupDownloadsEventsHarness();
    });

    it('loads list availability without synchronous filesystem probes', async () => {
        const row = {
            filePath: '/downloads/network-volume/movie.mp4',
            id: 1,
            status: 'completed',
        };
        const orderBy = jest.fn().mockResolvedValue([row]);
        mockGetDatabase.mockResolvedValue({
            select: jest.fn(() => ({
                from: jest.fn(() => ({ orderBy })),
            })),
        });
        mockLstat.mockResolvedValue(regularFile());
        mockLstatSync.mockImplementation(() => {
            throw new Error('synchronous probe must not run');
        });

        await expect(getHandler('DOWNLOADS_GET_LIST')(null)).resolves.toEqual([
            {
                ...row,
                metadataSnapshot: undefined,
                fileAvailability: 'available',
            },
        ]);
        expect(mockLstat).toHaveBeenCalledWith(row.filePath);
        expect(mockLstatSync).not.toHaveBeenCalled();
    });

    // Idea 138: a file no row names any more is erased, so the pass must know
    // whether every download is in the list.
    it('gives each row its pictures kept on this PC, the whole list alone free to erase', async () => {
        const withKeptArtwork = jest.fn(
            async (rows: Promise<object[]>, _whole: boolean) =>
                (await rows).map((row) => ({ ...row, keptImages: {} }))
        );
        jest.doMock('./download-kept-artwork', () => ({ withKeptArtwork }));
        try {
            await setupDownloadsEventsHarness();
            const orderBy = jest
                .fn()
                .mockResolvedValue([{ id: 1, status: 'queued' }]);
            mockGetDatabase.mockResolvedValue({
                select: jest.fn(() => ({
                    from: jest.fn(() => ({
                        orderBy,
                        where: jest.fn(() => ({ orderBy })),
                    })),
                })),
            });

            await expect(
                getHandler('DOWNLOADS_GET_LIST')(null)
            ).resolves.toEqual([
                expect.objectContaining({ id: 1, keptImages: {} }),
            ]);
            await getHandler('DOWNLOADS_GET_LIST')(null, 'playlist-a');
            expect(
                withKeptArtwork.mock.calls.map(([, whole]) => whole)
            ).toEqual([true, false]);
        } finally {
            jest.dontMock('./download-kept-artwork');
        }
    });

    it('deduplicates concurrent probes for the same completed file', async () => {
        const rows = [1, 2].map((id) => ({
            filePath: '/downloads/shared/movie.mp4',
            id,
            status: 'completed',
        }));
        const orderBy = jest.fn().mockResolvedValue(rows);
        mockGetDatabase.mockResolvedValue({
            select: jest.fn(() => ({
                from: jest.fn(() => ({ orderBy })),
            })),
        });
        let finishProbe!: (value: ReturnType<typeof regularFile>) => void;
        mockLstat.mockReturnValue(
            new Promise((resolve) => {
                finishProbe = resolve;
            })
        );

        const response = getHandler('DOWNLOADS_GET_LIST')(null);
        await nextEventLoopTurn();

        expect(mockLstat).toHaveBeenCalledTimes(1);
        finishProbe(regularFile());
        await expect(response).resolves.toHaveLength(2);
    });

    // 5-TELECHARGEMENTS-DISQUE-LENT-F4: a hard disk asleep takes seconds.
    it('goes on without a disk that is slow to answer, never probed twice at once', async () => {
        jest.useFakeTimers();
        try {
            const row = {
                filePath: '/downloads/unresponsive/movie.mp4',
                id: 1,
                status: 'completed',
            };
            const orderBy = jest.fn().mockResolvedValue([row]);
            mockGetDatabase.mockResolvedValue({
                select: jest.fn(() => ({
                    from: jest.fn(() => ({ orderBy })),
                })),
            });
            let finishFirstProbe!: (
                value: ReturnType<typeof regularFile>
            ) => void;
            mockLstat
                .mockReturnValueOnce(
                    new Promise((resolve) => {
                        finishFirstProbe = resolve;
                    })
                )
                .mockResolvedValueOnce(regularFile());

            const told = await listAskedAgain();

            const timedOutRefresh = getHandler('DOWNLOADS_GET_LIST')(null);
            await jest.advanceTimersByTimeAsync(200);

            await expect(timedOutRefresh).resolves.toEqual([
                {
                    ...row,
                    metadataSnapshot: undefined,
                    fileAvailability: 'available',
                },
            ]);

            const secondTimedOutRefresh =
                getHandler('DOWNLOADS_GET_LIST')(null);
            await jest.advanceTimersByTimeAsync(200);
            await expect(secondTimedOutRefresh).resolves.toEqual([
                {
                    ...row,
                    metadataSnapshot: undefined,
                    fileAvailability: 'available',
                },
            ]);
            expect(mockLstat).toHaveBeenCalledTimes(1);

            finishFirstProbe(regularFile());
            await jest.advanceTimersByTimeAsync(0);
            // Shown as the disk says: nothing to read again.
            expect(told).not.toHaveBeenCalled();

            await expect(
                getHandler('DOWNLOADS_GET_LIST')(null)
            ).resolves.toEqual([
                {
                    ...row,
                    metadataSnapshot: undefined,
                    fileAvailability: 'available',
                },
            ]);
            expect(mockLstat).toHaveBeenCalledTimes(2);
        } finally {
            jest.useRealTimers();
        }
    }, 500);

    it('has the list read again once, when a slow disk says otherwise than it showed', async () => {
        jest.useFakeTimers();
        try {
            const rows = [1, 2, 3].map((id) => ({
                filePath: `/downloads/asleep/movie-${id}.mp4`,
                id,
                status: 'completed',
            }));
            mockGetDatabase.mockResolvedValue({
                select: jest.fn(() => ({
                    from: jest.fn(() => ({
                        orderBy: jest.fn().mockResolvedValue(rows),
                    })),
                })),
            });
            const gone = Object.assign(new Error('gone'), { code: 'ENOENT' });
            // The last one alone is still on it.
            const wakes = (after: number) =>
                mockLstat.mockImplementation(
                    (filePath: string) =>
                        new Promise((resolve, reject) => {
                            setTimeout(
                                () =>
                                    filePath === rows[2].filePath
                                        ? resolve(regularFile())
                                        : reject(gone),
                                after * Number(/(\d)\.mp4/.exec(filePath)?.[1])
                            );
                        })
                );
            const shown = async () => {
                const list = getHandler('DOWNLOADS_GET_LIST')(null) as Promise<
                    { fileAvailability: string }[]
                >;
                await jest.advanceTimersByTimeAsync(200);
                return (await list).map((row) => row.fileAvailability);
            };
            const told = await listAskedAgain();

            wakes(1_000);
            expect(await shown()).toEqual([
                'available',
                'available',
                'available',
            ]);
            // Two at once: the third is asked for when the first has answered.
            await jest.advanceTimersByTimeAsync(3_000);
            expect(told).not.toHaveBeenCalled();
            await jest.advanceTimersByTimeAsync(1_000);
            expect(told).toHaveBeenCalledTimes(1);

            // Asleep again: what it said last is shown, and stays right.
            expect(await shown()).toEqual(['missing', 'missing', 'available']);
            await jest.advanceTimersByTimeAsync(4_000);
            expect(told).toHaveBeenCalledTimes(1);
        } finally {
            jest.useRealTimers();
        }
    }, 500);

    it('starts the list deadline before a completed-file probe waits for a slot', async () => {
        jest.useFakeTimers();
        try {
            const rows = Array.from({ length: 5 }, (_, index) => ({
                filePath: `/downloads/offline/movie-${index}.mp4`,
                id: index + 1,
                status: 'completed',
            }));
            const orderBy = jest.fn().mockResolvedValue(rows);
            mockGetDatabase.mockResolvedValue({
                select: jest.fn(() => ({
                    from: jest.fn(() => ({ orderBy })),
                })),
            });
            mockLstat.mockImplementation(
                () =>
                    new Promise(() => {
                        // Keep both shared filesystem slots occupied.
                    })
            );

            const refresh = getHandler('DOWNLOADS_GET_LIST')(null);
            await jest.advanceTimersByTimeAsync(200);

            await expect(refresh).resolves.toEqual(
                rows.map((row) => ({
                    ...row,
                    metadataSnapshot: undefined,
                    fileAvailability: 'available',
                }))
            );
            expect(mockLstat).toHaveBeenCalledTimes(2);
        } finally {
            jest.useRealTimers();
        }
    }, 500);

    // Never Node's four threads at once: the servers' names wait for them too.
    it('starts at most two completed-file probes concurrently', async () => {
        const rows = Array.from({ length: 6 }, (_, index) => ({
            filePath: `/downloads/network/movie-${index}.mp4`,
            id: index + 1,
            status: 'completed',
        }));
        const orderBy = jest.fn().mockResolvedValue(rows);
        mockGetDatabase.mockResolvedValue({
            select: jest.fn(() => ({
                from: jest.fn(() => ({ orderBy })),
            })),
        });
        const finishProbes: Array<
            (value: ReturnType<typeof regularFile>) => void
        > = [];
        mockLstat.mockImplementation(
            () =>
                new Promise((resolve) => {
                    finishProbes.push(resolve);
                })
        );

        const response = getHandler('DOWNLOADS_GET_LIST')(null);
        for (const started of [2, 4, 6]) {
            await nextEventLoopTurn();
            expect(mockLstat).toHaveBeenCalledTimes(started);
            finishProbes.splice(0).forEach((finish) => finish(regularFile()));
        }
        await expect(response).resolves.toHaveLength(6);
    });

    it('decorates every download in the list from the current filesystem state', async () => {
        const metadataSnapshot = {
            version: 1,
            language: 'en',
            mediaKind: 'movie',
            title: 'Available Movie',
        };
        const rows = [
            {
                filePath: '/downloads/available.mp4',
                id: 1,
                metadataSnapshot: JSON.stringify(metadataSnapshot),
                status: 'completed',
            },
            {
                filePath: '/downloads/missing.mp4',
                id: 2,
                status: 'completed',
            },
            {
                filePath: '/downloads/queued.mp4',
                id: 3,
                status: 'queued',
            },
        ];
        const orderBy = jest.fn().mockResolvedValue(rows);
        mockGetDatabase.mockResolvedValue({
            select: jest.fn(() => ({
                from: jest.fn(() => ({ orderBy })),
            })),
        });
        mockLstat.mockImplementation(async (filePath) => {
            if (filePath === '/downloads/missing.mp4') {
                throw new Error('ENOENT');
            }
            return regularFile();
        });

        await expect(getHandler('DOWNLOADS_GET_LIST')(null)).resolves.toEqual([
            {
                ...rows[0],
                metadataSnapshot,
                fileAvailability: 'available',
            },
            {
                ...rows[1],
                metadataSnapshot: undefined,
                fileAvailability: 'missing',
            },
            {
                ...rows[2],
                metadataSnapshot: undefined,
                fileAvailability: 'not-applicable',
            },
        ]);
        expect(mockLstat).toHaveBeenCalledTimes(2);
    });

    it('decorates an individual download from the current filesystem state', async () => {
        const row = {
            filePath: '/downloads/missing.mp4',
            id: 2,
            metadataSnapshot: '{corrupt',
            status: 'completed',
        };
        mockGetDatabase.mockResolvedValue({
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn(() => ({
                        limit: jest.fn().mockResolvedValue([row]),
                    })),
                })),
            })),
        });
        mockLstat.mockImplementation(async () => {
            throw new Error('ENOENT');
        });

        await expect(getHandler('DOWNLOADS_GET')(null, 2)).resolves.toEqual({
            ...row,
            metadataSnapshot: undefined,
            fileAvailability: 'missing',
        });
    });

    it('keeps a missing individual download response nullable', async () => {
        mockGetDatabase.mockResolvedValue({
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn(() => ({
                        limit: jest.fn().mockResolvedValue([]),
                    })),
                })),
            })),
        });

        await expect(
            getHandler('DOWNLOADS_GET')(null, 404)
        ).resolves.toBeNull();
        expect(mockLstat).not.toHaveBeenCalled();
    });
});
