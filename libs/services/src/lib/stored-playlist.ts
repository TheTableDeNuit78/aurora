import { parseAppPlaylist } from '@iptvnator/shared/database/app-playlist-codec';
import type { Playlist, StoredPlaylistRow } from '@iptvnator/shared/interfaces';

type PlaylistRow = Parameters<typeof parseAppPlaylist>[0];

function isStoredRow(
    answer: Playlist | StoredPlaylistRow
): answer is StoredPlaylistRow {
    return 'payload' in answer && !('_id' in answer);
}

/**
 * The playlist out of its row as SQLite keeps it, decoded by the code that
 * wrote it; a store that already answers the document is taken as is. In a
 * file of its own: loaded at the first read, never with the app.
 */
export function decodeStoredPlaylist(
    answer: Playlist | StoredPlaylistRow | null
): Playlist | null {
    return answer && isStoredRow(answer)
        ? (parseAppPlaylist(answer as PlaylistRow) as unknown as Playlist)
        : answer;
}
