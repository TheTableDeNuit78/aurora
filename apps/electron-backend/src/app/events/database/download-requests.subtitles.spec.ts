import type { DownloadDirectoryAuthorizer } from './download-directory-authorization';

// 4-14 (F7 and idea 19, Hugo, 9 Dec 2026 at 20:17: « pour les sous titre a
// part fait le faire »): the subtitles a film's download asks for are checked
// again on the PC and kept on its row, for the writer once the film is done.

const FR = 'https://subs.example/fr.srt';

async function setup(existing?: Record<string, unknown>) {
    jest.resetModules();
    const schema = await import('../../database/schema');
    const playlistLimit = jest.fn().mockResolvedValue([{ id: 'playlist-1' }]);
    const downloadLimit = jest.fn((limit: number) =>
        Promise.resolve(limit === 2 ? [] : existing ? [existing] : [])
    );
    const insertValues = jest.fn().mockResolvedValue({ lastInsertRowid: 84 });
    const set = jest.fn<{ where: jest.Mock }, [Record<string, unknown>]>(
        () => ({
            where: jest.fn().mockResolvedValue(undefined),
        })
    );
    const db = {
        insert: jest.fn(() => ({ values: insertValues })),
        select: jest.fn(() => ({
            from: (table: unknown) => ({
                where: () => ({
                    limit:
                        table === schema.playlists
                            ? playlistLimit
                            : downloadLimit,
                }),
            }),
        })),
        update: jest.fn(() => ({ set })),
    };
    jest.doMock('../../database/connection', () => ({
        getDatabase: jest.fn().mockResolvedValue(db),
    }));
    jest.doMock('../url-safety', () => ({
        assertRemoteUrlAllowed: jest.fn().mockResolvedValue(undefined),
    }));
    jest.doMock('./download-runtime', () => ({
        enqueueDownload: jest.fn(),
        hasRuntimeDownload: jest.fn().mockReturnValue(false),
    }));
    jest.doMock('./download-file-availability', () => ({
        getDownloadFileAvailabilityAsync: jest.fn(async () => 'missing'),
        getDownloadFileAvailabilityWithTimeoutAsync: jest.fn(
            async () => 'missing'
        ),
        isAvailableDownloadFile: jest.fn(() => false),
    }));
    const { startDownloadRequest } = await import('./download-requests');
    const authorizer = {
        requireAuthorized: jest.fn(async (directory: string) => directory),
    } as unknown as DownloadDirectoryAuthorizer;
    return {
        insertValues,
        set,
        start: (subtitles?: unknown) =>
            startDownloadRequest(
                {
                    contentType: 'vod',
                    downloadFolder: '/downloads',
                    playlistId: 'playlist-1',
                    title: 'Film',
                    url: 'https://provider.example/movie/u/p/1.mkv',
                    xtreamId: 7,
                    ...(subtitles === undefined ? {} : { subtitles }),
                },
                authorizer
            ),
    };
}

const column = (values: Record<string, unknown>) =>
    JSON.parse(values['subtitles'] as string);

describe('download request subtitles (4-14)', () => {
    it('keeps the subtitles asked for on a new row, checked again: http(s), each once', async () => {
        const request = await setup();

        await expect(
            request.start([
                { language: 'fr', url: FR },
                { language: 'fr', url: FR },
                { language: 'en', url: 'file:///C:/Windows/win.ini' },
                { language: 'de', url: 'javascript:alert(1)' },
                'not a subtitle',
                { language: '  ', url: 'https://subs.example/x.vtt' },
            ])
        ).resolves.toEqual({ id: 84, success: true });

        const values = request.insertValues.mock.calls[0][0];
        expect(column(values)).toEqual({
            requested: [
                { language: 'fr', url: FR },
                { language: null, url: 'https://subs.example/x.vtt' },
            ],
            written: [],
        });
    });

    it('writes no column when nothing is asked for, or something that is not a list', async () => {
        const none = await setup();
        await none.start();
        expect(none.insertValues.mock.calls[0][0]['subtitles']).toBeNull();

        const bad = await setup();
        await bad.start({ language: 'fr', url: FR });
        expect(bad.insertValues.mock.calls[0][0]['subtitles']).toBeNull();
    });

    it('a film started again keeps listing the subtitles written before, for « Supprimer du disque »', async () => {
        const written = [{ path: 'D:\\Films\\Film.fr.srt', bytes: 12 }];
        const request = await setup({
            contentType: 'vod',
            filePath: null,
            id: 42,
            playlistId: 'playlist-1',
            status: 'canceled',
            subtitles: JSON.stringify({
                requested: [{ language: 'fr', url: FR }],
                written,
            }),
            title: 'Film',
            url: 'https://provider.example/movie/u/p/1.mkv',
            xtreamId: 7,
        });

        await expect(
            request.start([
                { language: 'en', url: 'https://subs.example/en.srt' },
            ])
        ).resolves.toEqual({ id: 42, success: true });

        expect(column(request.set.mock.calls[0][0])).toEqual({
            requested: [{ language: 'en', url: 'https://subs.example/en.srt' }],
            written,
        });
    });
});
