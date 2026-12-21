import { Injectable, signal } from '@angular/core';
import { SourcesTypeFilter } from './source-list';

export const SOURCES_VIEW_STORAGE_KEY = 'sources:view:v1';

/**
 * A kind or a status kept by an older Aurora was chosen in a filters panel
 * that is gone: nothing on screen could undo it, so it reads as `all`.
 */
function readType(): SourcesTypeFilter {
    try {
        const raw = localStorage.getItem(SOURCES_VIEW_STORAGE_KEY);
        const kept = raw
            ? (JSON.parse(raw) as { type?: unknown } | null)
            : null;
        return kept?.type === 'm3u' ? 'm3u' : 'all';
    } catch {
        return 'all';
    }
}

/**
 * Which of the bar's two tabs the page shows, « Playlists M3U » (`m3u`) or
 * « Comptes » (`all`), kept across restarts.
 */
@Injectable({ providedIn: 'root' })
export class SourcesViewStateService {
    private readonly state = signal<SourcesTypeFilter>(readType());
    readonly type = this.state.asReadonly();

    setType(type: SourcesTypeFilter): void {
        this.state.set(type);
        try {
            localStorage.setItem(
                SOURCES_VIEW_STORAGE_KEY,
                JSON.stringify({ type })
            );
        } catch {
            // The choice still holds for this session.
        }
    }
}
