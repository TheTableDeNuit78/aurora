import { Injectable, signal } from '@angular/core';
import type { EpgProgram } from '@iptvnator/shared/interfaces';

@Injectable()
export class LiveStreamAutoOpenStateService {
    readonly pendingItemId = signal<number | null>(null);
    /**
     * Playlist the pending item belongs to (`openXtreamLivePlaylistId`).
     * The shared XtreamStore still holds the previous playlist's catalog when
     * NavigationEnd fires, so a "not found" verdict counts only once the store
     * serves this playlist; `null` for legacy state without the key.
     */
    readonly pendingPlaylistId = signal<string | null>(null);
    /** Idea 57: its programme to come the guide opens on, once it plays. */
    readonly pendingProgramme = signal<EpgProgram | null>(null);

    captureFromHistoryState(): void {
        const state = window.history.state as Record<string, unknown> | null;
        const requestedItemId = Number(state?.['openXtreamLiveItemId']);
        if (Number.isFinite(requestedItemId) && requestedItemId > 0) {
            const playlistId = state?.['openXtreamLivePlaylistId'];
            this.pendingPlaylistId.set(
                typeof playlistId === 'string' && playlistId.trim()
                    ? playlistId.trim()
                    : null
            );
            const programme = state?.['openXtreamLiveProgramme'] as
                EpgProgram | undefined;
            this.pendingProgramme.set(programme?.start ? programme : null);
            this.pendingItemId.set(requestedItemId);
            return;
        }

        this.clearPendingItem();
    }

    clearPendingItem(): void {
        this.pendingItemId.set(null);
        this.pendingPlaylistId.set(null);
        this.pendingProgramme.set(null);
    }

    clearHistoryState(): void {
        try {
            const state = (window.history.state ?? {}) as Record<
                string,
                unknown
            >;
            if (!('openXtreamLiveItemId' in state)) {
                return;
            }

            const nextState = { ...state };
            delete nextState['openXtreamLiveItemId'];
            delete nextState['openXtreamLivePlaylistId'];
            delete nextState['openXtreamLiveTitle'];
            delete nextState['openXtreamLivePoster'];
            delete nextState['openXtreamLiveProgramme'];
            window.history.replaceState(nextState, document.title);
        } catch {
            // Browser history state can be unavailable in restricted contexts.
        }
    }
}
