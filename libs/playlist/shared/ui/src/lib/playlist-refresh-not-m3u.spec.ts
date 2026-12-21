import { notM3uRefreshMessageKey } from './playlist-refresh-not-m3u';

const NOT_M3U = 'HOME.PLAYLISTS.PLAYLIST_UPDATE_NOT_M3U';
const NOT_M3U_FILE = 'HOME.PLAYLISTS.PLAYLIST_UPDATE_NOT_M3U_FILE';

describe('notM3uRefreshMessageKey — a refreshed M3U that is not one', () => {
    /** What the renderer receives: the worker's message, wrapped by the IPC. */
    const fromIpc = new Error(
        "Error invoking remote method 'PLAYLIST_REFRESH': Error: Playlist is not valid"
    );

    it('names a link that no longer returns an M3U', () => {
        expect(
            notM3uRefreshMessageKey(fromIpc, {
                url: 'https://playlist.local/list.m3u',
            })
        ).toBe(NOT_M3U);
    });

    it('names a file that is no longer one', () => {
        expect(
            notM3uRefreshMessageKey(new Error('Playlist is not valid'), {})
        ).toBe(NOT_M3U_FILE);
    });

    it('reads a plain message as well', () => {
        expect(
            notM3uRefreshMessageKey('Playlist is not valid', { url: 'x' })
        ).toBe(NOT_M3U);
        expect(
            notM3uRefreshMessageKey({ message: 'Playlist is not valid' }, {})
        ).toBe(NOT_M3U_FILE);
    });

    it('leaves every other error to its caller', () => {
        expect(
            notM3uRefreshMessageKey(
                new Error('ENOENT: no such file or directory'),
                {}
            )
        ).toBeNull();
        expect(
            notM3uRefreshMessageKey(new Error('timeout of 30000ms exceeded'), {
                url: 'x',
            })
        ).toBeNull();
        expect(notM3uRefreshMessageKey(null, { url: 'x' })).toBeNull();
        expect(notM3uRefreshMessageKey({ message: 42 }, {})).toBeNull();
    });
});
