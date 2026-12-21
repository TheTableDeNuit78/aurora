import { PlaylistMeta } from './playlist-meta.type';
import { resolvePlaylistSourceKind } from './source-type-icons.util';

/**
 * A playlist backed by an Xtream Codes account — the only kind the Xtream
 * account-info dialog can query (`player_api.php` needs all three fields).
 */
export function isXtreamAccountPlaylist(
    playlist: PlaylistMeta
): playlist is PlaylistMeta & {
    serverUrl: string;
    username: string;
    password: string;
} {
    return Boolean(
        playlist.serverUrl && playlist.username && playlist.password
    );
}

/**
 * A playlist backed by a Stalker/Ministra portal. Portal URL + MAC address
 * are what every Stalker request is keyed on, so together they identify an
 * account the Stalker account-info dialog can describe.
 */
export function isStalkerAccountPlaylist(
    playlist: PlaylistMeta
): playlist is PlaylistMeta & {
    portalUrl: string;
    macAddress: string;
} {
    return Boolean(playlist.portalUrl && playlist.macAddress);
}

/**
 * Whether Stalker shows where an account is added — the add dialog's method,
 * the welcome's link (C546 D): the « Portails Stalker » setting is on, or a
 * Stalker account is already there. A portal Hugo has is never hidden:
 * counted as « Remove all » counts it (its MAC address,
 * `resolvePlaylistSourceKind`), an old portal kept under `url` included.
 */
export function stalkerPortalsShown(
    setting: boolean | undefined,
    playlists: readonly Pick<PlaylistMeta, 'macAddress' | 'serverUrl'>[]
): boolean {
    return (
        setting === true ||
        playlists.some(
            (playlist) => resolvePlaylistSourceKind(playlist) === 'stalker'
        )
    );
}
