import { inject, Injectable } from '@angular/core';
import { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { PlaybackPositionRuntimeBridgeService } from './playback-position-runtime-bridge.service';

/**
 * One retry covers a transient failure (a locked database, a dropped IPC
 * reply) without hammering storage.
 */
const SAVE_ATTEMPTS = 2;

@Injectable({
    providedIn: 'root',
})
export class PlaybackPositionService {
    private readonly playbackPositionBridge = inject(
        PlaybackPositionRuntimeBridgeService
    );

    /**
     * Never throws — about twenty callers fire and forget it. Same write as
     * `trySavePlaybackPosition`, for callers that do not need the answer.
     */
    async savePlaybackPosition(
        playlistId: string,
        data: PlaybackPositionData
    ): Promise<void> {
        await this.trySavePlaybackPosition(playlistId, data);
    }

    /**
     * Saves one position and says whether storage acknowledged it. Never
     * throws. A rejected IPC and an unacknowledged `{ success: false }` both
     * count as a failure (the lenient bridge call used to let the latter pass
     * for a save): it is retried once, and a second failure is logged with
     * what was lost instead of being swallowed.
     *
     * @returns true once storage confirmed the write; false when this
     * runtime has no position storage (web/PWA: nothing to write, nothing
     * logged) or when every attempt failed.
     */
    async trySavePlaybackPosition(
        playlistId: string,
        data: PlaybackPositionData
    ): Promise<boolean> {
        const bridge = this.playbackPositionBridge;
        if (!bridge.supportsStorage) {
            return false;
        }

        let lastError: unknown;
        for (let attempt = 1; attempt <= SAVE_ATTEMPTS; attempt++) {
            try {
                await bridge.savePlaybackPositionOrThrow(playlistId, data);
                return true;
            } catch (error) {
                lastError = error;
            }
        }

        console.warn(
            `Playback position not saved after ${SAVE_ATTEMPTS} attempts ` +
                `(${data.contentType} ${data.contentXtreamId} at ` +
                `${data.positionSeconds}s, playlist ${playlistId}):`,
            lastError
        );
        return false;
    }

    async getPlaybackPosition(
        playlistId: string,
        contentXtreamId: number,
        contentType: 'vod' | 'episode'
    ): Promise<PlaybackPositionData | null> {
        try {
            return await this.playbackPositionBridge.getPlaybackPosition(
                playlistId,
                contentXtreamId,
                contentType
            );
        } catch (error) {
            console.error('Error getting playback position:', error);
            return null;
        }
    }

    async getSeriesPlaybackPositions(
        playlistId: string,
        seriesXtreamId: number
    ): Promise<PlaybackPositionData[]> {
        try {
            return await this.playbackPositionBridge.getSeriesPlaybackPositions(
                playlistId,
                seriesXtreamId
            );
        } catch (error) {
            console.error('Error getting series playback positions:', error);
            return [];
        }
    }

    async getRecentPlaybackPositions(
        playlistId: string,
        limit?: number
    ): Promise<PlaybackPositionData[]> {
        try {
            return await this.playbackPositionBridge.getRecentPlaybackPositions(
                playlistId,
                limit
            );
        } catch (error) {
            console.error('Error getting recent playback positions:', error);
            return [];
        }
    }

    async getAllPlaybackPositions(
        playlistId: string
    ): Promise<PlaybackPositionData[]> {
        try {
            return await this.playbackPositionBridge.getAllPlaybackPositions(
                playlistId
            );
        } catch (error) {
            console.error('Error getting all playback positions:', error);
            return [];
        }
    }

    /**
     * Failure-propagating read for cache refreshes: a swallowed error would
     * surface as an authoritative empty list and let a transient IPC failure
     * wipe an already-populated position cache.
     */
    getAllPlaybackPositionsOrThrow(
        playlistId: string
    ): Promise<PlaybackPositionData[]> {
        return this.playbackPositionBridge.getAllPlaybackPositionsOrThrow(
            playlistId
        );
    }

    assertSupportsAtomicReplacement(): void {
        this.playbackPositionBridge.assertSupportsAtomicReplacement();
    }

    /** Replace a backup snapshot atomically; failures must remain retryable. */
    replaceAllPlaybackPositions(
        playlistId: string,
        items: PlaybackPositionData[]
    ): Promise<void> {
        return this.playbackPositionBridge.replaceAllPlaybackPositions(
            playlistId,
            items
        );
    }

    async clearAllPlaybackPositions(playlistId: string): Promise<void> {
        try {
            await this.playbackPositionBridge.clearAllPlaybackPositions(
                playlistId
            );
        } catch (error) {
            console.error('Error clearing all playback positions:', error);
        }
    }

    async clearPlaybackPosition(
        playlistId: string,
        contentXtreamId: number,
        contentType: 'vod' | 'episode'
    ): Promise<void> {
        try {
            await this.playbackPositionBridge.clearPlaybackPosition(
                playlistId,
                contentXtreamId,
                contentType
            );
        } catch (error) {
            console.error('Error clearing playback position:', error);
        }
    }

    // The batch methods deliberately propagate failures (no swallow):
    // season-level bulk toggles must show an error and keep the UI state
    // untouched when nothing was persisted.
    savePlaybackPositionsBatch(
        playlistId: string,
        items: PlaybackPositionData[]
    ): Promise<void> {
        return this.playbackPositionBridge.savePlaybackPositionsBatch(
            playlistId,
            items
        );
    }

    clearPlaybackPositionsBatch(
        playlistId: string,
        items: { contentXtreamId: number; contentType: 'vod' | 'episode' }[]
    ): Promise<void> {
        return this.playbackPositionBridge.clearPlaybackPositionsBatch(
            playlistId,
            items
        );
    }
}
