/** The coordinates a Stalker search page was requested under. */
export interface StalkerSearchRequestKey {
    readonly search: string;
    readonly contentType: string;
    readonly page: number;
    readonly playlistId: string | null;
}

/**
 * Whether a search response may still be applied. Portal requests are not
 * aborted, so a page issued under an older state can finish after a newer
 * one.
 */
export function isStalkerSearchRequestCurrent(
    requested: StalkerSearchRequestKey,
    current: StalkerSearchRequestKey
): boolean {
    return (
        requested.search === current.search &&
        requested.contentType === current.contentType &&
        requested.page === current.page &&
        requested.playlistId === current.playlistId
    );
}
