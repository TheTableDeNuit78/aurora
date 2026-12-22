import { Injectable, inject, signal } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util';
import { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { SeasonContainerSeriesPlaybackToggleRequest } from '@iptvnator/ui/components';
import { SerialDetailsPlaybackPositionState } from './serial-details-playback-position-state';

// The marked-watched key is scope-generic on purpose ("{{count}} episodes
// marked as watched"); only unmark and failure name their scope.
const WATCH_TOGGLE_FEEDBACK = {
    season: {
        marked: 'XTREAM.SEASON_MARKED_WATCHED',
        unmarked: 'XTREAM.SEASON_MARKED_UNWATCHED',
        failed: 'XTREAM.SEASON_WATCH_UPDATE_FAILED',
    },
    series: {
        marked: 'XTREAM.SEASON_MARKED_WATCHED',
        unmarked: 'XTREAM.SERIES_MARKED_UNWATCHED',
        failed: 'XTREAM.SERIES_WATCH_UPDATE_FAILED',
    },
} as const;

export type SerialDetailsWatchScope = keyof typeof WATCH_TOGGLE_FEEDBACK;

/** Runs a write once those asked for before it are over. */
export type SerialDetailsWriteQueue = (
    write: () => Promise<void>
) => Promise<void>;

/**
 * Season- and series-level bulk watched toggle for the serial details view:
 * the rows at the click, one batch persistence call, host state update, and
 * user feedback.
 */
@Injectable()
export class SerialDetailsSeasonWatchService {
    private readonly playbackPositions = inject(PORTAL_PLAYBACK_POSITIONS);
    private readonly snackBar = inject(MatSnackBar);
    private readonly translate = inject(TranslateService);

    readonly batchRunning = signal(false);

    async handle(
        request: SeasonContainerSeriesPlaybackToggleRequest,
        playlistId: string,
        state: Pick<
            SerialDetailsPlaybackPositionState,
            'click' | 'updateMany' | 'removeMany'
        >,
        // The component is reused across detail navigations and resets the
        // position state for the next series while a batch may still be in
        // flight; a stale completion must not write the old series' rows
        // into it (episode ids can collide across playlists) nor present
        // its contextless snackbar as feedback about the newly opened page.
        // The DB write itself is safe — it carries its own playlistId.
        stillCurrent: () => boolean,
        scope: SerialDetailsWatchScope = 'season',
        // A season is written after the episodes clicked before it.
        inTurn: SerialDetailsWriteQueue = (write) => write()
    ): Promise<boolean> {
        const feedback = WATCH_TOGGLE_FEEDBACK[scope];
        if (
            !playlistId ||
            request.requests.length === 0 ||
            this.batchRunning()
        ) {
            return false;
        }

        const positions = request.requests
            .map((item) => item.nextPosition)
            .filter(
                (position): position is PlaybackPositionData =>
                    position !== null
            );
        const ids = request.requests.map((item) => item.contentXtreamId);
        this.batchRunning.set(true);
        const written = state.click(
            request.markWatched
                ? positions.map((row) => [row.contentXtreamId, row] as const)
                : ids.map((id) => [id, null] as const)
        );
        try {
            if (request.markWatched) {
                await inTurn(() =>
                    this.playbackPositions.savePlaybackPositionsBatch(
                        playlistId,
                        positions
                    )
                );
                if (!stillCurrent()) {
                    return true;
                }
                state.updateMany(positions);
                this.notify(feedback.marked, {
                    count: positions.length,
                });
            } else {
                await inTurn(() =>
                    this.playbackPositions.clearPlaybackPositionsBatch(
                        playlistId,
                        ids.map((contentXtreamId) => ({
                            contentXtreamId,
                            contentType: 'episode' as const,
                        }))
                    )
                );
                if (!stillCurrent()) {
                    return true;
                }
                state.removeMany(ids);
                this.notify(feedback.unmarked);
            }
            return true;
        } catch (error) {
            // Nothing was confirmed persisted — the rows are given back, and
            // the page says so instead of showing episodes as (un)watched.
            console.error(
                '[SerialDetailsSeasonWatch] Watched toggle failed',
                { scope },
                error
            );
            if (stillCurrent()) {
                this.notify(feedback.failed);
            }
            return false;
        } finally {
            written();
            this.batchRunning.set(false);
        }
    }

    /**
     * One episode's watched toggle, once written: the old sheet's toast
     * (« Épisode marqué comme vu / non vu », SeriesDetailPage.tsx:624-626).
     */
    notifyEpisode(watched: boolean): void {
        this.notify(
            watched
                ? 'PORTALS.DETAIL.EPISODE_MARKED_WATCHED'
                : 'PORTALS.DETAIL.EPISODE_MARKED_UNWATCHED'
        );
    }

    /** One episode's mark that could not be written: a film's sentence. */
    notifyEpisodeFailed(): void {
        this.notify('XTREAM.MOVIE_WATCH_UPDATE_FAILED');
    }

    private notify(key: string, params?: object): void {
        this.snackBar.open(this.translate.instant(key, params), undefined, {
            duration: 5000,
        });
    }
}
