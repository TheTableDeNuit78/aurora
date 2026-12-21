import type { Playlist } from '@iptvnator/shared/interfaces';
import {
    AUTO_UPDATE_CONCURRENCY,
    autoUpdatePlaylists,
} from './playlist-auto-update';

const mockFetchPlaylistFromFile = jest.fn();
const mockFetchPlaylistFromUrl = jest.fn();

jest.mock('./playlist-source', () => ({
    ...jest.requireActual('./playlist-source'),
    fetchPlaylistFromFile: (...args: unknown[]) =>
        mockFetchPlaylistFromFile(...args),
    fetchPlaylistFromUrl: (...args: unknown[]) =>
        mockFetchPlaylistFromUrl(...args),
}));

function createPlaylist(overrides: Partial<Playlist> = {}): Playlist {
    return {
        _id: 'playlist-1',
        autoRefresh: true,
        count: 1,
        favorites: [],
        filename: 'Playlist',
        importDate: '2026-06-02T00:00:00.000Z',
        lastUsage: '2026-06-02T00:00:00.000Z',
        playlist: { items: [] },
        title: 'Playlist',
        ...overrides,
    };
}

function createUrlPlaylist(id: string, url: string): Playlist {
    return createPlaylist({ _id: id, title: id, url });
}

/** Lets every pending promise chain settle without advancing timers. */
function flushMicrotasks(): Promise<void> {
    return new Promise((resolve) => setImmediate(resolve));
}

/** A promise that never settles on its own, plus its resolver. */
function createPendingFetch(): {
    promise: Promise<Playlist>;
    resolve: (playlist: Playlist) => void;
} {
    let resolve!: (playlist: Playlist) => void;
    const promise = new Promise<Playlist>((resolvePromise) => {
        resolve = resolvePromise;
    });

    return { promise, resolve };
}

describe('autoUpdatePlaylists', () => {
    let consoleErrorSpy: jest.SpyInstance;
    let consoleLogSpy: jest.SpyInstance;
    let consoleWarnSpy: jest.SpyInstance;

    beforeEach(() => {
        mockFetchPlaylistFromFile.mockReset();
        mockFetchPlaylistFromUrl.mockReset();
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();
        consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();
        consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation();
    });

    afterEach(() => {
        consoleErrorSpy.mockRestore();
        consoleLogSpy.mockRestore();
        consoleWarnSpy.mockRestore();
    });

    it('refreshes the remaining playlists while an unresponsive source is still pending', async () => {
        const unresponsive = createPendingFetch();
        mockFetchPlaylistFromUrl.mockImplementation((url: string) =>
            url === 'https://unresponsive.test/list.m3u'
                ? unresponsive.promise
                : Promise.resolve(createPlaylist({ title: 'Refreshed' }))
        );

        const updatePromise = autoUpdatePlaylists([
            createUrlPlaylist(
                'unresponsive',
                'https://unresponsive.test/list.m3u'
            ),
            createUrlPlaylist('reachable', 'https://reachable.test/list.m3u'),
        ]);

        await flushMicrotasks();

        expect(mockFetchPlaylistFromUrl).toHaveBeenCalledWith(
            'https://reachable.test/list.m3u',
            'reachable',
            {}
        );

        unresponsive.resolve(createPlaylist({ title: 'Slow but refreshed' }));

        const result = await updatePromise;
        expect(result.playlists).toEqual([
            expect.objectContaining({ _id: 'unresponsive' }),
            expect.objectContaining({ _id: 'reachable' }),
        ]);
        expect(result.outcomes.map((outcome) => outcome.status)).toEqual([
            'updated',
            'updated',
        ]);
    });

    it('keeps the playlists that succeeded when another source fails', async () => {
        mockFetchPlaylistFromUrl.mockImplementation((url: string) =>
            url === 'https://broken.test/list.m3u'
                ? Promise.reject(new Error('timeout of 30000ms exceeded'))
                : Promise.resolve(createPlaylist({ title: 'Refreshed' }))
        );

        const result = await autoUpdatePlaylists([
            createUrlPlaylist('broken', 'https://broken.test/list.m3u'),
            createUrlPlaylist('reachable', 'https://reachable.test/list.m3u'),
        ]);

        expect(result.playlists).toEqual([
            expect.objectContaining({ _id: 'reachable' }),
        ]);
        // The dropped playlist must still be reported, otherwise the renderer
        // cannot tell a partial run from a complete one.
        expect(result.outcomes).toEqual([
            { playlistId: 'broken', status: 'failed', title: 'broken' },
            { playlistId: 'reachable', status: 'updated', title: 'reachable' },
        ]);
        expect(consoleErrorSpy).toHaveBeenCalledWith(
            'Failed to update playlist "broken":',
            expect.objectContaining({
                message: 'timeout of 30000ms exceeded',
            })
        );
    });

    it('never runs more refreshes at once than the configured concurrency', async () => {
        const pendingFetches = Array.from(
            { length: AUTO_UPDATE_CONCURRENCY + 2 },
            createPendingFetch
        );
        let startedFetches = 0;
        mockFetchPlaylistFromUrl.mockImplementation(
            () => pendingFetches[startedFetches++].promise
        );

        const updatePromise = autoUpdatePlaylists(
            pendingFetches.map((_, index) =>
                createUrlPlaylist(
                    `playlist-${index}`,
                    `https://example.test/${index}.m3u`
                )
            )
        );

        await flushMicrotasks();
        expect(startedFetches).toBe(AUTO_UPDATE_CONCURRENCY);

        pendingFetches[0].resolve(createPlaylist());
        await flushMicrotasks();
        expect(startedFetches).toBe(AUTO_UPDATE_CONCURRENCY + 1);

        for (const pendingFetch of pendingFetches.slice(1)) {
            pendingFetch.resolve(createPlaylist());
        }

        const result = await updatePromise;
        expect(result.playlists).toHaveLength(pendingFetches.length);
        expect(result.outcomes).toHaveLength(pendingFetches.length);
    });

    it('preserves user-owned fields and refreshes file-based playlists', async () => {
        mockFetchPlaylistFromFile.mockResolvedValue(
            createPlaylist({
                _id: 'regenerated',
                autoRefresh: false,
                favorites: [],
                title: 'Refreshed from file',
                userAgent: undefined,
            })
        );

        const result = await autoUpdatePlaylists([
            createPlaylist({
                _id: 'file-playlist',
                autoRefresh: true,
                favorites: ['fav-channel'],
                filePath: '/playlists/local.m3u',
                importDate: '',
                title: 'File playlist',
                userAgent: 'PlaylistAgent/1.0',
            }),
        ]);

        expect(mockFetchPlaylistFromFile).toHaveBeenCalledWith(
            '/playlists/local.m3u',
            'File playlist'
        );
        expect(result.playlists).toEqual([
            expect.objectContaining({
                _id: 'file-playlist',
                autoRefresh: true,
                favorites: ['fav-channel'],
                title: 'Refreshed from file',
                userAgent: 'PlaylistAgent/1.0',
            }),
        ]);
        expect(result.outcomes).toEqual([
            {
                playlistId: 'file-playlist',
                status: 'updated',
                title: 'File playlist',
            },
        ]);
    });

    it('downloads startup refreshes with each playlist’s own User-Agent', async () => {
        mockFetchPlaylistFromUrl.mockResolvedValue(createPlaylist());
        const playlist = createPlaylist({
            url: 'https://example.test/list.m3u',
            userAgent: 'IPTVnator-Test/1.0',
        });
        await autoUpdatePlaylists([playlist]);
        expect(mockFetchPlaylistFromUrl).toHaveBeenCalledWith(
            playlist.url,
            playlist.title,
            { userAgent: playlist.userAgent }
        );
    });

    it('skips playlists without a usable source and forwards trust options', async () => {
        mockFetchPlaylistFromUrl.mockResolvedValue(createPlaylist());

        const result = await autoUpdatePlaylists(
            [
                createPlaylist({
                    _id: 'no-source',
                    filePath: undefined,
                    title: 'No source',
                    url: undefined,
                }),
                createUrlPlaylist(
                    'reachable',
                    'https://reachable.test/list.m3u'
                ),
            ],
            { trustedInsecureTlsHosts: ['self-signed.test'] }
        );

        expect(result.playlists).toHaveLength(1);
        // A playlist with no source was never refreshable, so it is reported as
        // skipped rather than failed.
        expect(result.outcomes).toEqual([
            { playlistId: 'no-source', status: 'skipped', title: 'No source' },
            { playlistId: 'reachable', status: 'updated', title: 'reachable' },
        ]);
        expect(consoleWarnSpy).toHaveBeenCalledWith(
            'Skipping playlist "No source": no URL or file path found'
        );
        expect(mockFetchPlaylistFromUrl).toHaveBeenCalledWith(
            'https://reachable.test/list.m3u',
            'reachable',
            { trustedInsecureTlsHosts: ['self-signed.test'] }
        );
    });

    it('redacts playlist credentials from the refresh log', async () => {
        mockFetchPlaylistFromUrl.mockResolvedValue(createPlaylist());

        await autoUpdatePlaylists([
            createUrlPlaylist(
                'xtream',
                'https://portal.test/get.php?username=alice&password=hunter2'
            ),
        ]);

        const loggedMessages = consoleLogSpy.mock.calls.map(([message]) =>
            String(message)
        );
        expect(
            loggedMessages.some((message) => message.includes('hunter2'))
        ).toBe(false);
        expect(
            loggedMessages.some((message) => message.includes('alice'))
        ).toBe(false);
        expect(
            loggedMessages.some((message) =>
                message.includes('Updating playlist "xtream" from URL:')
            )
        ).toBe(true);
    });

    // Idea 31 (CHOISIES.md:151): at startup too, a playlist that comes back
    // with no channel — an expired account, a list emptied of its entries —
    // never replaces the full one; one that was already empty may stay so.
    it('keeps a playlist whose refresh came back empty, and says it failed', async () => {
        const emptied = createPlaylist({
            count: 0,
            playlist: { items: [] },
            title: 'Emptied',
        });
        mockFetchPlaylistFromUrl.mockImplementation((url: string) =>
            Promise.resolve(
                url.startsWith('https://emptied.test/')
                    ? emptied
                    : createPlaylist({
                          count: 2,
                          playlist: { items: [{}, {}] },
                          title: 'Refreshed',
                      })
            )
        );
        mockFetchPlaylistFromFile.mockResolvedValue(emptied);

        const result = await autoUpdatePlaylists([
            createPlaylist({
                _id: 'full',
                count: 120,
                title: 'full',
                url: 'https://emptied.test/list.m3u',
            }),
            createPlaylist({
                _id: 'full-file',
                count: 40,
                filePath: 'C:/playlists/list.m3u',
                importDate: '',
                title: 'full-file',
            }),
            createPlaylist({
                _id: 'already-empty',
                count: 0,
                title: 'already-empty',
                url: 'https://emptied.test/other.m3u',
            }),
            createPlaylist({
                _id: 'reachable',
                count: 120,
                title: 'reachable',
                url: 'https://reachable.test/list.m3u',
            }),
        ]);

        expect(result.outcomes).toEqual([
            { playlistId: 'full', status: 'failed', title: 'full' },
            { playlistId: 'full-file', status: 'failed', title: 'full-file' },
            {
                playlistId: 'already-empty',
                status: 'updated',
                title: 'already-empty',
            },
            { playlistId: 'reachable', status: 'updated', title: 'reachable' },
        ]);
        expect(result.playlists.map((playlist) => playlist._id)).toEqual([
            'already-empty',
            'reachable',
        ]);
    });
});
