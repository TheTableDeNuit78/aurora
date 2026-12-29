import { computed, signal } from '@angular/core';
import {
    stampPlaybackPositionNow,
    type SeriesResumeTarget,
} from '@iptvnator/portal/shared/util';
import type {
    PlaybackPositionData,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import type { KnownSeriesRows } from './serial-details-known-rows';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';
import {
    positionsOnEpisodes,
    type SeriesEpisodes,
} from './serial-details-renumbered-episodes';

interface ResumeEpisodeRequest {
    playlistId: string;
    selectedItem: XtreamSerieDetailsView;
    target: SeriesResumeTarget;
}

const rowsById = (rows: readonly PlaybackPositionData[]) =>
    new Map(rows.map((row) => [row.contentXtreamId, row]));

/** What a click on « vu » shows for an episode until it is written. */
interface ClickedRow {
    readonly row: PlaybackPositionData | null;
    /** The clicks on it still being written. */
    readonly clicks: number;
}

export class SerialDetailsPlaybackPositionState {
    /** The rows as read, written, or last said by the player. */
    private readonly saved = signal<Map<number, PlaybackPositionData>>(
        new Map()
    );
    /** The same, each on its episode, whatever its number was (idea 126). */
    private readonly onEpisodes = computed(() =>
        positionsOnEpisodes(this.saved(), this.series())
    );
    /** The rows clicked, over the saved ones whatever is read meanwhile. */
    private readonly clicked = signal<ReadonlyMap<number, ClickedRow>>(
        new Map()
    );
    readonly positions = computed(() => {
        const clicked = this.clicked();
        if (clicked.size === 0) return this.onEpisodes();
        const shown = new Map(this.onEpisodes());
        for (const [id, { row }] of clicked) {
            if (row) shown.set(id, row);
            else shown.delete(id);
        }
        return shown;
    });

    /**
     * Whether storage answered once for the series shown. What was known
     * before may be late by an episode; reading again never takes it back.
     */
    readonly answered = signal(false);

    /** The series shown: a click of an earlier one ends without effect. */
    private visit = 0;
    /** Nothing asked yet for the series shown. */
    private opening = true;
    private loadRequestId = 0;
    private readonly loadedKey = signal<string | null>(null);
    private readonly consumedResumeKey = signal<string | null>(null);

    /**
     * The series on screen, for its episodes' numbers; and what is known of
     * a series' rows before they are read.
     */
    constructor(
        private readonly series: () => SeriesEpisodes | null = () => null,
        private readonly known: KnownSeriesRows = () => undefined
    ) {}

    reset(): void {
        this.loadRequestId++;
        this.visit++;
        this.opening = true;
        this.answered.set(false);
        this.saved.set(new Map());
        this.clicked.set(new Map());
        this.loadedKey.set(null);
    }

    /**
     * Shows the rows of a click at once, before they are written
     * (5-VU-AU-CLIC-F4); null shows none. What it gives back ends the
     * click, written or refused: the saved rows show again, unless a later
     * click still holds them.
     */
    click(
        rows: Iterable<readonly [number, PlaybackPositionData | null]>
    ): () => void {
        const visit = this.visit;
        const ids: number[] = [];
        const clicked = new Map(this.clicked());
        for (const [id, row] of rows) {
            ids.push(id);
            clicked.set(id, {
                row: row && stampPlaybackPositionNow(row),
                clicks: (clicked.get(id)?.clicks ?? 0) + 1,
            });
        }
        this.clicked.set(clicked);
        return () => {
            if (visit !== this.visit) return;
            const left = new Map(this.clicked());
            for (const id of ids) {
                const held = left.get(id);
                if (held && held.clicks > 1) {
                    left.set(id, { ...held, clicks: held.clicks - 1 });
                } else {
                    left.delete(id);
                }
            }
            this.clicked.set(left);
        };
    }

    /**
     * Reads the series' rows. 5-FICHE-SERIE-PROGRESSION-DES-LA-1RE-IMAGE-F4:
     * `known`, those the catalog or its card's hover hold already, show at
     * once as the sheet opens — a series begun drew as never watched, its
     * first season and « Lire S01E01 », then again on its own season. The
     * read keeps the last word, and a start asked for waits for it
     * (`isLoaded`). The very rows shown change nothing; a failed read
     * leaves them.
     */
    async load(
        playlistId: string,
        seriesXtreamId: number,
        loader: () => Promise<PlaybackPositionData[]>
    ): Promise<void> {
        const requestId = ++this.loadRequestId;
        this.loadedKey.set(null);
        if (this.opening) {
            const known = this.known(playlistId, seriesXtreamId);
            if (known?.length) this.saved.set(rowsById(known));
            this.opening = false;
        }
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

        if (loadSucceeded && !this.shows(positions)) {
            this.saved.set(rowsById(positions));
        }
        this.answered.set(true);
        // A failed load must not mark the series resume-ready: without the
        // persisted offsets a dashboard handoff would start the target
        // episode from the beginning instead of its saved position.
        if (loadSucceeded) {
            this.loadedKey.set(this.createKey(playlistId, seriesXtreamId));
        }
    }

    /** Whether these are the very rows saved here. */
    private shows(rows: readonly PlaybackPositionData[]): boolean {
        const saved = this.saved();
        return (
            rows.length === saved.size &&
            rows.every(
                (row) =>
                    JSON.stringify(saved.get(row.contentXtreamId)) ===
                    JSON.stringify(row)
            )
        );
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
        const updated = new Map(this.onEpisodes());
        updated.set(
            position.contentXtreamId,
            stampPlaybackPositionNow(position)
        );
        this.saved.set(updated);
    }

    /**
     * A position the main process reports (the TV), kept only when it is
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
        const updated = new Map(this.onEpisodes());
        for (const position of positions) {
            updated.set(
                position.contentXtreamId,
                stampPlaybackPositionNow(position)
            );
        }
        this.saved.set(updated);
    }

    remove(contentXtreamId: number): void {
        const updated = new Map(this.onEpisodes());
        updated.delete(contentXtreamId);
        this.saved.set(updated);
    }

    removeMany(contentXtreamIds: number[]): void {
        if (contentXtreamIds.length === 0) {
            return;
        }
        const updated = new Map(this.onEpisodes());
        for (const contentXtreamId of contentXtreamIds) {
            updated.delete(contentXtreamId);
        }
        this.saved.set(updated);
    }

    private createKey(playlistId: string, seriesXtreamId: number): string {
        return `${playlistId}:${seriesXtreamId}`;
    }
}
