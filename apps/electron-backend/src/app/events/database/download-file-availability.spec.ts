import {
    createDownloadFileAvailabilityProbe,
    getDownloadFileAvailabilityWithTimeoutAsync,
    isAvailableDownloadFile,
    type DownloadLstat,
} from './download-file-availability';

function lstatResult(options: {
    isFile: boolean;
    isSymbolicLink?: boolean;
}): DownloadLstat {
    return () => ({
        isFile: () => options.isFile,
        isSymbolicLink: () => options.isSymbolicLink ?? false,
    });
}

describe('download file availability', () => {
    it.each([
        ['EACCES', 'unknown'],
        ['EIO', 'unknown'],
        ['ENOENT', 'missing'],
        ['ENOTDIR', 'missing'],
    ] as const)(
        'classifies an %s filesystem probe without risking a completed row',
        async (code, expected) => {
            const error = Object.assign(new Error(code), { code });
            const probe = createDownloadFileAvailabilityProbe(async () => {
                throw error;
            });

            await expect(
                getDownloadFileAvailabilityWithTimeoutAsync(
                    {
                        filePath: '/downloads/episode.mp4',
                        status: 'completed',
                    },
                    25,
                    probe
                )
            ).resolves.toBe(expected);
        }
    );

    it('bounds a restored-file probe and returns unknown on timeout', async () => {
        jest.useFakeTimers();
        try {
            const probe = jest.fn(() => new Promise<boolean>(() => undefined));
            const result = getDownloadFileAvailabilityWithTimeoutAsync(
                {
                    filePath: '/downloads/unresponsive/episode.mp4',
                    status: 'completed',
                },
                25,
                probe
            );

            await jest.advanceTimersByTimeAsync(25);

            await expect(result).resolves.toBe('unknown');
            expect(probe).toHaveBeenCalledTimes(1);
        } finally {
            jest.useRealTimers();
        }
    });

    it('takes a regular non-symbolic-link file as available', () => {
        const lstat = lstatResult({ isFile: true });

        expect(isAvailableDownloadFile('/downloads/movie.mp4', lstat)).toBe(
            true
        );
    });

    it.each([
        ['missing path', undefined, lstatResult({ isFile: true })],
        ['empty path', '', lstatResult({ isFile: true })],
        [
            'filesystem error',
            '/downloads/missing.mp4',
            (() => {
                throw new Error('ENOENT');
            }) as DownloadLstat,
        ],
        ['directory', '/downloads/folder', lstatResult({ isFile: false })],
        [
            'symbolic link',
            '/downloads/link.mp4',
            lstatResult({ isFile: true, isSymbolicLink: true }),
        ],
    ])('never takes a %s as available', (_label, filePath, lstat) => {
        expect(isAvailableDownloadFile(filePath, lstat)).toBe(false);
    });
});
