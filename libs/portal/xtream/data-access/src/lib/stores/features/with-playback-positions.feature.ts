import { inject } from '@angular/core';
import {
    patchState,
    signalStoreFeature,
    withHooks,
    withMethods,
    withState,
} from '@ngrx/signals';
import { PlaybackPositionRuntimeBridgeService } from '@iptvnator/services';
import {
    getPortalPlaybackProgressPercent,
    PORTAL_WATCHED_PROGRESS_PERCENT,
    stampPlaybackPositionNow,
} from '@iptvnator/portal/shared/util/tokens';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import {
    PlaybackPositionData,
    XTREAM_DATA_SOURCE,
} from '../../data-sources/xtream-data-source.interface';

/**
 * `loading`: no read of this account's rows has landed, or the last failed.
 * `refreshing`: the last one landed, its rows stay shown while read again.
 */
export type PositionsLoadState =
    'idle' | 'loading' | 'refreshing' | 'ready' | 'error';
/** Whether the maps hold the account's rows, being read again or not. */
export const positionsKnown = (state: PositionsLoadState): boolean =>
    state === 'ready' || state === 'refreshing';
export interface PlaybackPositionsState {
    playbackPositions: Map<string, PlaybackPositionData>;
    seriesPositions: Map<number, PlaybackPositionData[]>;
    positionsPlaylistId: string | null;
    positionsLoadState: PositionsLoadState;
}
const initialState: PlaybackPositionsState = {
    playbackPositions: new Map(),
    seriesPositions: new Map(),
    positionsPlaylistId: null,
    positionsLoadState: 'idle',
};
const positionKey = (data: PlaybackPositionData) =>
    `${data.contentType}_${data.contentXtreamId}`;

function sameRow(a: PlaybackPositionData, b: PlaybackPositionData): boolean {
    const fields = Object.keys({
        ...a,
        ...b,
    }) as (keyof PlaybackPositionData)[];
    return fields.every((field) => a[field] === b[field]);
}

/** Whether a read brought the very rows already held, in the same order. */
function sameRows(
    held: ReadonlyMap<string, PlaybackPositionData>,
    read: ReadonlyMap<string, PlaybackPositionData>
): boolean {
    if (held.size !== read.size) return false;
    const rows = [...held.values()];
    return [...read.values()].every((row, i) => sameRow(rows[i], row));
}

export function withPlaybackPositions() {
    return signalStoreFeature(
        withState(initialState),
        withMethods((store) => {
            const dataSource = inject(XTREAM_DATA_SOURCE);
            let ownerGeneration = 0;
            let loadGeneration = 0;
            let pendingWrites: Map<string, PlaybackPositionData> | null = null;
            const owns = (id: string, generation: number) =>
                store.positionsPlaylistId() === id &&
                ownerGeneration === generation;
            const adoptOwner = (id: string) => {
                if (store.positionsPlaylistId() === id) return;
                ownerGeneration++;
                loadGeneration++;
                pendingWrites = null;
                patchState(store, {
                    ...initialState,
                    playbackPositions: new Map(),
                    seriesPositions: new Map(),
                    positionsPlaylistId: id,
                });
            };
            // Standalone consumers may save one item before a grid batch.
            const captureOwner = (id: string) => {
                if (store.positionsPlaylistId() === null) adoptOwner(id);
                return ownerGeneration;
            };
            const publish = (positions: Map<string, PlaybackPositionData>) => {
                const series = new Map<number, PlaybackPositionData[]>();
                for (const row of positions.values()) {
                    if (row.contentType === 'episode' && row.seriesXtreamId) {
                        const rows = series.get(row.seriesXtreamId) ?? [];
                        rows.push(row);
                        series.set(row.seriesXtreamId, rows);
                    }
                }
                patchState(store, {
                    playbackPositions: positions,
                    seriesPositions: series,
                });
            };
            const publishPosition = (data: PlaybackPositionData) => {
                const positions = new Map(store.playbackPositions());
                positions.set(positionKey(data), data);
                publish(positions);
            };
            return {
                resetPlaybackPositions(): void {
                    ownerGeneration++;
                    loadGeneration++;
                    pendingWrites = null;
                    patchState(store, {
                        ...initialState,
                        playbackPositions: new Map(),
                        seriesPositions: new Map(),
                    });
                },
                getProgressPercent(
                    id: number,
                    type: 'vod' | 'episode'
                ): number {
                    return getPortalPlaybackProgressPercent(
                        store.playbackPositions().get(`${type}_${id}`)
                    );
                },
                isWatched(id: number, type: 'vod' | 'episode'): boolean {
                    return (
                        this.getProgressPercent(id, type) >=
                        PORTAL_WATCHED_PROGRESS_PERCENT
                    );
                },
                async loadAllPositions(playlistId: string): Promise<void> {
                    adoptOwner(playlistId);
                    const owner = ownerGeneration;
                    const generation = ++loadGeneration;
                    const writes = new Map<string, PlaybackPositionData>();
                    pendingWrites = writes;
                    patchState(store, {
                        positionsLoadState: positionsKnown(
                            store.positionsLoadState()
                        )
                            ? 'refreshing'
                            : 'loading',
                    });
                    try {
                        const rows =
                            await dataSource.getAllPlaybackPositions(
                                playlistId
                            );
                        if (
                            !owns(playlistId, owner) ||
                            generation !== loadGeneration
                        )
                            return;
                        const positions = new Map(
                            rows.map((row) => [positionKey(row), row])
                        );
                        for (const [key, row] of writes)
                            positions.set(key, row);
                        // Films and Series read them again each time a sheet
                        // is left: the same rows wake neither the cards nor
                        // « Non vus », which goes through every film of the
                        // account (5-RETOUR-POSITIONS-PAREILLES-F3).
                        if (!sameRows(store.playbackPositions(), positions))
                            publish(positions);
                        patchState(store, { positionsLoadState: 'ready' });
                    } catch (error) {
                        if (
                            owns(playlistId, owner) &&
                            generation === loadGeneration
                        )
                            patchState(store, { positionsLoadState: 'error' });
                        throw error;
                    } finally {
                        if (pendingWrites === writes) pendingWrites = null;
                    }
                },
                /**
                 * A film's row as the click on its card leaves it, shown
                 * before it is written (5-VU-AU-CLIC-F4); null shows none.
                 * Nothing is written here: the next read has the last word.
                 */
                showFilmPosition(
                    playlistId: string,
                    filmId: number,
                    row: PlaybackPositionData | null
                ): void {
                    const key = `vod_${filmId}`;
                    const shown = store.playbackPositions();
                    if (
                        store.positionsPlaylistId() !== playlistId ||
                        (shown.get(key) ?? null) === row
                    )
                        return;
                    const positions = new Map(shown);
                    if (row) positions.set(key, row);
                    else positions.delete(key);
                    // No episode changes: the series keep their rows.
                    patchState(store, { playbackPositions: positions });
                },
                /**
                 * An episode's row as the player leaves it, on its own
                 * playlist: the next sheet of its series opens on it, not on
                 * the episode before (5-FICHE-SERIE-JOUE-ICI-REPRENDRE-TARD-F3).
                 * Dated, or it would rank as the oldest. Nothing is written
                 * here: the next read has the last word.
                 */
                showEpisodePosition(row: PlaybackPositionData): void {
                    if (
                        row.contentType === 'episode' &&
                        store.positionsPlaylistId() === row.playlistId
                    )
                        publishPosition(stampPlaybackPositionNow(row));
                },
                hasSeriesProgress(id: number): boolean {
                    return (store.seriesPositions().get(id)?.length ?? 0) > 0;
                },
                /**
                 * A series' rows held in memory, for its sheet's first image
                 * (5-FICHE-SERIE-PROGRESSION-DES-LA-1RE-IMAGE-F4); undefined
                 * while this playlist's are not read. The sheet's own read
                 * has the last word.
                 */
                seriesRowsKnown(
                    playlistId: string,
                    seriesId: number
                ): readonly PlaybackPositionData[] | undefined {
                    return store.positionsPlaylistId() === playlistId &&
                        positionsKnown(store.positionsLoadState())
                        ? (store.seriesPositions().get(seriesId) ?? [])
                        : undefined;
                },
                /**
                 * A series' stored positions, for what is asked ahead of its
                 * sheet (5-FICHES-SAISON-OUVERTE-AVANT-F4): those in memory
                 * when they are this playlist's, else one local read — a card
                 * of the home page may be another playlist's. A failed read
                 * has none: the sheet's first season is asked, as before.
                 */
                async seriesRowsAhead(
                    playlistId: string,
                    seriesId: number
                ): Promise<readonly PlaybackPositionData[]> {
                    if (
                        store.positionsPlaylistId() === playlistId &&
                        store.positionsLoadState() === 'ready'
                    )
                        return store.seriesPositions().get(seriesId) ?? [];
                    try {
                        return await dataSource.getSeriesPlaybackPositions(
                            playlistId,
                            seriesId
                        );
                    } catch {
                        return [];
                    }
                },
                async savePosition(
                    playlistId: string,
                    data: PlaybackPositionData
                ): Promise<void> {
                    const owner = captureOwner(playlistId);
                    await dataSource.savePlaybackPosition(playlistId, data);
                    if (owns(playlistId, owner)) {
                        // Dated as the storage does: the newest, not the oldest.
                        const row = stampPlaybackPositionNow(data);
                        // Only confirmed storage writes may overlay a batch read.
                        pendingWrites?.set(positionKey(row), row);
                        publishPosition(row);
                    }
                },
            };
        }),
        withHooks((store) => {
            const bridge = inject(PlaybackPositionRuntimeBridgeService);
            const logger = createLogger('XtreamPlaybackPositions');
            let unsubscribe: (() => void) | undefined;
            return {
                onInit() {
                    unsubscribe = bridge.onPlaybackPositionUpdate((data) => {
                        // The bridge event has not been persisted yet. Save
                        // its source even when a different catalog is open;
                        // savePosition guards in-memory publication separately.
                        if (!data.playlistId) return;
                        void store
                            .savePosition(data.playlistId, data)
                            .catch((error) => {
                                logger.warn(
                                    'Failed to save playback position',
                                    error
                                );
                            });
                    });
                },
                onDestroy() {
                    unsubscribe?.();
                },
            };
        })
    );
}
