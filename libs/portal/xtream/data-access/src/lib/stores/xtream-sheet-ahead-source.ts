/** The account a sheet asked ahead is asked with. */
export interface SheetAheadCredentials {
    readonly serverUrl: string;
    readonly username: string;
    readonly password: string;
    readonly userAgent?: string;
}

/**
 * Where a sheet is asked ahead (C145 d2): its playlist, its account, and
 * whether what comes back still belongs — for an Xtream workspace's cards,
 * while that playlist stays open; for a card of the home page, the global
 * collections or the global search (its own playlist, named by the card),
 * always: the sheet is kept under its playlist, whichever is open.
 */
export interface SheetAheadSource {
    readonly playlistId: string;
    readonly credentials: SheetAheadCredentials;
    readonly isCurrent: () => boolean;
}

/** A playlist's account as its opening asks with it. */
export function sheetAheadCredentials(playlist: {
    readonly serverUrl: string;
    readonly username: string;
    readonly password: string;
    readonly userAgent?: string | null;
}): SheetAheadCredentials {
    return {
        serverUrl: playlist.serverUrl,
        username: playlist.username,
        password: playlist.password,
        userAgent: playlist.userAgent?.trim() || undefined,
    };
}
