import { signal } from '@angular/core';
import {
    stampPlaybackPositionNow,
    type SeriesResumeTarget,
} from '@iptvnator/portal/shared/util';
import type {
    PlaybackPositionData,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';

interface ResumeEpisodeRequest {
    playlistId: string;
    selectedItem: XtreamSerieDetailsView;
    target: SeriesResumeTarget;
}

export class SerialDetailsPlaybackPositionState {
    readonly positions = signal<Map<number, PlaybackPositionData>>(new Map());

    private loadRequestId = 0;
    private readonly loadedKey = signal<string | null>(null);
    private readonly consumedResumeKey = signal<string | null>(null);

    reset(): void {
        this.loadRequestId++;
        this.positions.set(new Map());
        this.loadedKey.set(null);
    }

    async load(
        playlistId: string,
        seriesXtreamId: number,
        loader: () => Promise<PlaybackPositionData[]>
    ): Promise<void> {
        const requestId = ++this.loadRequestId;
        this.loadedKey.set(null);
        let positions: PlaybackPositionData[] = [];
        let loadSucceeded = true;

        try {
            positions = await loader();
        } catch (error) {
            loadSucceeded = false;
            console.warn(
                '[SerialDetailsPlayback] Failed to load series playback positions',
                error
            );
        }

        if (requestId !== this.loadRequestId) {
            return;
        }

        this.positions.set(
            new Map(
                positions.map((position) => [
                    position.contentXtreamId,
                    position,
                ])
            )
        );
        // A failed load must not mark the series resume-ready: without the
        // persisted offsets a dashboard handoff would start the target
        // episode from the beginning instead of its saved position.
        if (loadSucceeded) {
            this.loadedKey.set(this.createKey(playlistId, seriesXtreamId));
        }
    }

    /** Whether this series' positions were read (a failed read is not). */
    isLoaded(playlistId: string, seriesXtreamId: number): boolean {
        return this.loadedKey() === this.createKey(playlistId, seriesXtreamId);
    }

    takeResumeEpisode(
        request: ResumeEpisodeRequest
    ): XtreamSerieEpisode | null {
        const seriesXtreamId = Number(request.selectedItem.series_id);
        if (
            request.target.seriesXtreamId !== seriesXtreamId ||
            this.loadedKey() !==
                this.createKey(request.playlistId, seriesXtreamId)
        ) {
            return null;
        }

        const resumeKey = [
            request.playlistId,
            request.target.seriesXtreamId,
            request.target.contentXtreamId,
            request.target.seasonNumber,
            request.target.episodeNumber,
        ].join(':');
        if (this.consumedResumeKey() === resumeKey) {
            return null;
        }

        const episodes: XtreamSerieEpisode[] = [];
        Object.values(request.selectedItem.episodes ?? {}).forEach(
            (seasonEpisodes) => episodes.push(...seasonEpisodes)
        );
        const episode =
            episodes.find(
                (item) => Number(item.id) === request.target.contentXtreamId
            ) ??
            episodes.find(
                (item) =>
                    Number(item.season) === request.target.seasonNumber &&
                    Number(item.episode_num) === request.target.episodeNumber
            ) ??
            null;

        if (episode) {
            this.consumedResumeKey.set(resumeKey);
        }
        return episode;
    }

    update(position: PlaybackPositionData): void {
        const updated = new Map(this.positions());
        updated.set(
            position.contentXtreamId,
            stampPlaybackPositionNow(position)
        );
        this.positions.set(updated);
    }

    /**
     * A position the main process reports (MPV, VLC), kept only when it is
     * an episode of the series the page shows, on its playlist.
     */
    updateIfShown(
        data: PlaybackPositionData,
        shown: { readonly playlistId: string; readonly seriesXtreamId: number }
    ): void {
        if (
            data.contentType !== 'episode' ||
            data.playlistId !== shown.playlistId ||
            data.seriesXtreamId !== shown.seriesXtreamId
        ) {
            return;
        }
        this.update(data);
    }

    updateMany(positions: PlaybackPositionData[]): void {
        if (positions.length === 0) {
            return;
        }
        const updated = new Map(this.positions());
        for (const position of positions) {
            updated.set(
                position.contentXtreamId,
                stampPlaybackPositionNow(position)
            );
        }
        this.positions.set(updated);
    }

    remove(contentXtreamId: number): void {
        const updated = new Map(this.positions());
        updated.delete(contentXtreamId);
        this.positions.set(updated);
    }

    removeMany(contentXtreamIds: number[]): void {
        if (contentXtreamIds.length === 0) {
            return;
        }
        const updated = new Map(this.positions());
        for (const contentXtreamId of contentXtreamIds) {
            updated.delete(contentXtreamId);
        }
        this.positions.set(updated);
    }

    private createKey(playlistId: string, seriesXtreamId: number): string {
        return `${playlistId}:${seriesXtreamId}`;
    }
}
