import { describeForReport } from '@iptvnator/shared/logging/describe-for-report';
import type { DownloadDirectoryAuthorizer } from './download-directory-authorization';
import { DOWNLOAD_MEDIA_EXTENSIONS } from './download-media-file';

describe('stored download media boundaries', () => {
    it.each(['resume', 'retry'] as const)(
        'does not %s an executable partial saved by an older release',
        async (action) => {
            jest.resetModules();
            const row = {
                id: 42,
                contentType: 'vod',
                filePath: '/downloads/Movie.cmd',
                status: action === 'resume' ? 'paused' : 'failed',
                title: 'Movie',
                url: 'https://provider.test/movie.mp4',
            };
            const db = {
                select: jest.fn(() => ({
                    from: jest.fn(() => ({
                        where: jest.fn(() => ({ limit: async () => [row] })),
                    })),
                })),
                update: jest.fn(),
            };
            const enqueueDownload = jest.fn();
            jest.doMock('../../database/connection', () => ({
                getDatabase: async () => db,
            }));
            jest.doMock('../url-safety', () => ({
                assertRemoteUrlAllowed: async () => undefined,
            }));
            jest.doMock('./download-runtime', () => ({ enqueueDownload }));
            const requests = await import('./download-resume-requests');
            const request =
                action === 'resume'
                    ? requests.resumeDownloadRequest
                    : requests.retryDownloadRequest;
            const authorizer = {
                requireAuthorized: jest.fn(),
            } as unknown as DownloadDirectoryAuthorizer;

            await expect(request(42, '/downloads', authorizer)).rejects.toThrow(
                'Unsupported download media type'
            );
            expect(db.update).not.toHaveBeenCalled();
            expect(enqueueDownload).not.toHaveBeenCalled();
        }
    );

    // IDEE-199: each sentence of a download that names its file.
    it.each([
        'Error downloading {}:',
        'Error finalizing {}:',
        'Unhandled error for {}:',
        '{}: something plays on its account, waits',
        'socket hang up; reconnecting {} at 1200 bytes',
        'Restarting {} from the beginning (resume request answered with HTTP 200)',
        'Subtitles of {}: out of time, the rest skipped',
        'Subtitle skipped for {}:',
    ])(
        'tells the journal of errors no title, whatever its file: %s',
        (sentence) => {
            const told = [...DOWNLOAD_MEDIA_EXTENSIONS].filter((end) =>
                describeForReport([
                    `[Downloads] ${sentence.replace('{}', `Les Évadés (1994).${end}`)}`,
                    new Error('HTTP 404'),
                ]).includes('Évadés')
            );
            expect(told).toEqual([]);
        }
    );
});
