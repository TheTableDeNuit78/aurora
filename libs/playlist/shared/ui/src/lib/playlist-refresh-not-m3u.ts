/**
 * A refreshed M3U that is not one — a web page in its place, a file emptied
 * of its header — is refused by the parser (`iptv-playlist-parser` throws
 * « Playlist is not valid » without a `#EXTM3U` line), and nothing is
 * replaced; the user was only told « Erreur lors de la mise à jour des
 * détails de la source. ». The refusal reaches the renderer as the refresh
 * worker's own message, wrapped by Electron's IPC (« Error invoking remote
 * method 'PLAYLIST_REFRESH': Error: Playlist is not valid »), so it is
 * recognised by its words.
 */
const NOT_AN_M3U = 'Playlist is not valid';

/** The message for a refresh the parser refused, or null for any other error. */
export function notM3uRefreshMessageKey(
    error: unknown,
    playlist: { url?: string }
): string | null {
    if (!errorText(error).includes(NOT_AN_M3U)) {
        return null;
    }
    return playlist.url
        ? 'HOME.PLAYLISTS.PLAYLIST_UPDATE_NOT_M3U'
        : 'HOME.PLAYLISTS.PLAYLIST_UPDATE_NOT_M3U_FILE';
}

function errorText(error: unknown): string {
    if (typeof error === 'string') {
        return error;
    }
    const message = (error as { message?: unknown } | null)?.message;
    return typeof message === 'string' ? message : '';
}
