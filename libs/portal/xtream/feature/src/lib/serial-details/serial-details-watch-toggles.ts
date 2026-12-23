import {
    createLogger,
    type PortalPlaybackPositions,
} from '@iptvnator/portal/shared/util';
import type {
    SeasonContainerPlaybackToggleRequest,
    SeasonContainerSeriesPlaybackToggleRequest,
} from '@iptvnator/ui/components';
import type { SerialDetailsPlaybackPositionState } from './serial-details-playback-position-state';
import type {
    SerialDetailsSeasonWatchService,
    SerialDetailsWatchScope,
    SerialDetailsWriteQueue,
} from './serial-details-season-watch.service';

const logger = createLogger('SerialDetailsPlayback');

/** What the watched toggles of the series page persist through and report to. */
export interface SerialDetailsWatchToggleDeps {
    readonly playbackPositions: Pick<
        PortalPlaybackPositions,
        'savePlaybackPositionOrThrow' | 'clearPlaybackPositionOrThrow'
    >;
    readonly seasonWatch: Pick<
        SerialDetailsSeasonWatchService,
        'handle' | 'notifyEpisode' | 'notifyEpisodeFailed'
    >;
    readonly state: SerialDetailsPlaybackPositionState;
    /** Playlist on screen, empty while none is current. */
    readonly playlistId: () => string;
    /** Series on screen, 0 while none is selected. */
    readonly seriesXtreamId: () => number;
    /** Reloads the catalog store's positions of a playlist. */
    readonly reloadStorePositions: (playlistId: string) => Promise<unknown>;
}

/** Once more after a passing failure (a locked database), as every save. */
async function withOneRetry(write: () => Promise<void>): Promise<void> {
    try {
        await write();
    } catch {
        await write();
    }
}

/**
 * Episode, season and series watched toggles of the series page: shows the
 * change at the click (5-VU-AU-CLIC-F4: the database may be busy for
 * seconds), persists it, mirrors it into the page's position state, and
 * pushes it back to the catalog store.
 */
export class SerialDetailsWatchToggles {
    /** The last write asked for, until it is over. */
    private last: Promise<void> | null = null;
    /**
     * One write at a time: the last click has the last word, even when an
     * earlier one is only written at its second try.
     */
    private readonly inTurn: SerialDetailsWriteQueue = (write) => {
        const turn = this.last ? this.last.then(write) : write();
        const over: Promise<void> = turn
            .catch(() => undefined)
            .then(() => {
                if (this.last === over) this.last = null;
            });
        this.last = over;
        return turn;
    };

    constructor(private readonly deps: SerialDetailsWatchToggleDeps) {}

    async toggleEpisode(
        request: SeasonContainerPlaybackToggleRequest
    ): Promise<void> {
        const playlistId = this.deps.playlistId();
        if (!playlistId) {
            return;
        }
        const seriesXtreamId = this.deps.seriesXtreamId();
        const stillCurrent = () =>
            this.deps.playlistId() === playlistId &&
            this.deps.seriesXtreamId() === seriesXtreamId;
        const { playbackPositions, state } = this.deps;
        const next = request.nextPosition;
        const written = state.click([[request.contentXtreamId, next]]);

        // The strict writes: the plain ones log a failure and resolve, and
        // the row then said « vu » for a mark that was never saved.
        try {
            await this.inTurn(() =>
                withOneRetry(() =>
                    next
                        ? playbackPositions.savePlaybackPositionOrThrow(
                              playlistId,
                              next
                          )
                        : playbackPositions.clearPlaybackPositionOrThrow(
                              playlistId,
                              request.contentXtreamId,
                              'episode'
                          )
                )
            );
            // Too late, it would land among the next series' rows.
            if (stillCurrent()) {
                if (next) state.update(next);
                else state.remove(request.contentXtreamId);
            }
        } catch (error) {
            // Nothing was confirmed persisted: the row is given back, and
            // the page says so, as for a film or a season.
            logger.error('Episode watched toggle failed', error);
            if (stillCurrent()) {
                this.deps.seasonWatch.notifyEpisodeFailed();
            }
            return;
        } finally {
            written();
        }

        // Said once written, as the old sheet did (SeriesDetailPage.tsx:
        // 607-627), and only while the same series is on screen, like the
        // season's batch.
        if (stillCurrent()) {
            this.deps.seasonWatch.notifyEpisode(next !== null);
        }
        await this.refreshStorePositions(playlistId);
    }

    async toggleBatch(
        request: SeasonContainerSeriesPlaybackToggleRequest,
        scope: SerialDetailsWatchScope
    ): Promise<void> {
        const playlistId = this.deps.playlistId();
        const seriesXtreamId = this.deps.seriesXtreamId();
        const persisted = await this.deps.seasonWatch.handle(
            request,
            playlistId,
            this.deps.state,
            () =>
                this.deps.playlistId() === playlistId &&
                this.deps.seriesXtreamId() === seriesXtreamId,
            scope,
            this.inTurn
        );
        if (persisted) {
            await this.refreshStorePositions(playlistId);
        }
    }

    /**
     * The catalog reads series progress from XtreamStore, whose positions
     * load once per playlist (XtreamCatalogFacadeService.initialize), so a
     * toggle must push the change back or badges go stale on return. Skipped
     * after a playlist switch — the store then holds the other playlist.
     */
    private async refreshStorePositions(playlistId: string): Promise<void> {
        if (this.deps.playlistId() !== playlistId) {
            return;
        }
        try {
            await this.deps.reloadStorePositions(playlistId);
        } catch (error) {
            // The toggle itself succeeded; a failed refresh keeps the store
            // populated-but-stale, which beats wiping it with a bad read.
            logger.warn('Store position refresh failed', error);
        }
    }
}
