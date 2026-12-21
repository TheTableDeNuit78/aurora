import { SourceHealthEvidenceService } from './source-health-evidence.service';
import { Injectable, inject } from '@angular/core';
import {
    isEmptiedPlaylistRefresh,
    isPlaylistRefreshCancelledResult,
    isPlaylistRefreshEmptyError,
    Playlist,
    PlaylistRefreshEmptyError,
    PlaylistRefreshEvent,
    PlaylistRefreshPayload,
} from '@iptvnator/shared/interfaces';

export interface PlaylistRefreshOptions {
    onEvent?: (event: PlaylistRefreshEvent) => void;
    /**
     * The channels the playlist has now. A refresh that brings none for a
     * playlist that had some is refused (`PlaylistRefreshEmptyError`): a
     * list served without its channels never replaces the full one (idea 31).
     */
    previousCount?: number | null;
}

/**
 * What a refresh of this playlist must keep (idea 31): the channels it has
 * now, when it has some — none to keep, nothing to guard.
 */
export function keepChannelsOf(playlist: {
    count?: number | null;
}): Pick<PlaylistRefreshOptions, 'previousCount'> {
    const count = playlist.count;
    return typeof count === 'number' && count > 0
        ? { previousCount: count }
        : {};
}

/**
 * The message that says why a refresh that came back empty was refused —
 * the link for a URL playlist, the file for a local one — or `null` when the
 * error is another one.
 */
export function emptiedRefreshMessageKey(
    error: unknown,
    playlist: { url?: string }
): string | null {
    if (!isPlaylistRefreshEmptyError(error)) {
        return null;
    }
    return playlist.url
        ? 'HOME.PLAYLISTS.PLAYLIST_UPDATE_EMPTY'
        : 'HOME.PLAYLISTS.PLAYLIST_UPDATE_EMPTY_FILE';
}

@Injectable({
    providedIn: 'root',
})
export class PlaylistRefreshService {
    private readonly healthEvidence = inject(SourceHealthEvidenceService, {
        optional: true,
    });
    async refreshPlaylist(
        payload: PlaylistRefreshPayload,
        options?: PlaylistRefreshOptions
    ): Promise<Playlist> {
        if (!window.electron?.refreshPlaylist) {
            throw new Error('Playlist refresh is only available in Electron');
        }

        const unsubscribe = window.electron.onPlaylistRefreshEvent?.(
            (event) => {
                if (event.operationId !== payload.operationId) {
                    return;
                }

                options?.onEvent?.(event);
            }
        );

        try {
            const result = await window.electron.refreshPlaylist(payload);
            if (isPlaylistRefreshCancelledResult(result)) {
                const error = new Error(
                    `Playlist refresh "${result.operationId}" was cancelled`
                );
                error.name = 'AbortError';
                throw error;
            }
            const previousCount = options?.previousCount;
            if (isEmptiedPlaylistRefresh(previousCount, result)) {
                // Nothing written, nothing reported as available.
                throw new PlaylistRefreshEmptyError(previousCount as number);
            }
            const refreshed = {
                ...result,
                userAgent: payload.userAgent?.trim() || undefined,
            };
            this.healthEvidence?.results.next({
                playlist: refreshed,
                result: {
                    state: 'active',
                    reason: 'available',
                    confirmedInactive: false,
                },
            });
            return refreshed;
        } finally {
            unsubscribe?.();
        }
    }

    async cancelRefresh(operationId: string): Promise<boolean> {
        if (!window.electron?.cancelPlaylistRefresh || !operationId) {
            return false;
        }

        try {
            const result =
                await window.electron.cancelPlaylistRefresh(operationId);
            return result.success;
        } catch (error) {
            console.error('Failed to cancel playlist refresh:', error);
            return false;
        }
    }
}
