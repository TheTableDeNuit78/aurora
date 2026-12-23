import type { WritableSignal } from '@angular/core';
import type { MatSnackBar } from '@angular/material/snack-bar';
import type { TranslateService } from '@ngx-translate/core';
import type { PortalPlaybackPositions } from '@iptvnator/portal/shared/util';
import {
    phoneSaysCopied,
    type PlaybackPositionData,
    type VodDetailsItem,
} from '@iptvnator/shared/interfaces';

/**
 * A start the progress reset joins: it supersedes an earlier start of its
 * host and holds the next ones until it settles.
 */
export interface PendingDetailStart {
    settle(): void;
}

/** Builds a `PendingDetailStart` on a host that tracks its own request ids. */
export function beginTrackedDetailStart(host: {
    readonly pendingStart: {
        begin(owner: string): number;
        settle(startId: number): void;
    };
    playbackOwnerKey(): string;
    playbackRequestId: number;
}): PendingDetailStart {
    host.playbackRequestId += 1;
    const startId = host.pendingStart.begin(host.playbackOwnerKey());
    return { settle: () => host.pendingStart.settle(startId) };
}

interface StalkerVodDetailActionsDeps {
    /** Download of the movie file; absent for hosts without downloads. */
    readonly download?: (item: VodDetailsItem) => Promise<void>;
    readonly playbackPositions: Pick<
        PortalPlaybackPositions,
        'clearPlaybackPositionOrThrow'
    >;
    readonly playlistId: () => string | undefined;
    /**
     * The movie on screen now, null while a series or nothing is selected:
     * Stalker movie and series ids collide, so the type matters as much as
     * the number. A reset finished for another one leaves it alone.
     */
    readonly selectedVodId: () => number | null;
    readonly selectedVodPosition: WritableSignal<PlaybackPositionData | null>;
    /** Retires a stored-position read in flight, which would restore the row. */
    readonly discardPendingPositionLoad?: () => void;
    /** The reset as one of the host's starts: pending while the clear lands. */
    readonly beginPendingStart?: () => PendingDetailStart;
    readonly afterProgressReset?: (playlistId: string) => void;
    readonly snackBar: Pick<MatSnackBar, 'open'>;
    readonly translate: Pick<TranslateService, 'instant'>;
    readonly logError: (message: string, error: unknown) => void;
}

/**
 * The actions of a Stalker movie's detail that need the store: the copied
 * stream URL, the download and "Reset progress", which clears the saved
 * position. The movie plays in the app's own player only.
 */
export function createStalkerVodDetailActions(
    deps: StalkerVodDetailActionsDeps
) {
    const notify = (key: string) =>
        deps.snackBar.open(deps.translate.instant(key), undefined, {
            duration: 3000,
        });

    return {
        /** The inline player copied the stream URL. */
        notifyCopied(): void {
            if (!phoneSaysCopied()) notify('PORTALS.STREAM_URL_COPIED');
        },

        download(item: VodDetailsItem): Promise<void> {
            return deps.download?.(item) ?? Promise.resolve();
        },

        async resetProgress(item: VodDetailsItem): Promise<void> {
            const playlistId = deps.playlistId();
            const vodId = Number(item.type === 'stalker' ? item.data.id : NaN);
            if (!playlistId || !Number.isFinite(vodId) || vodId <= 0) {
                return;
            }
            // Counted as a pending start of this movie: its Play and Start
            // over are held until the write landed, or one made meanwhile
            // would resume from the very row being cleared.
            const pending = deps.beginPendingStart?.();
            try {
                await deps.playbackPositions.clearPlaybackPositionOrThrow(
                    playlistId,
                    vodId,
                    'vod'
                );
            } catch (error) {
                deps.logError('Resetting the VOD position failed', error);
                return;
            } finally {
                pending?.settle();
            }
            // The clear was async: only the movie still on screen loses its
            // shown progress, and no older read may put it back.
            if (
                deps.selectedVodId() === vodId &&
                deps.playlistId() === playlistId
            ) {
                deps.discardPendingPositionLoad?.();
                deps.selectedVodPosition.set(null);
            }
            deps.afterProgressReset?.(playlistId);
            notify('PORTALS.DETAIL.PROGRESS_RESET');
        },
    };
}
