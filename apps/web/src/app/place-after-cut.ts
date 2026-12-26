import { EnvironmentInjector, inject } from '@angular/core';
import type { AskPlaceAfterCut, NotePlaybackCut } from '@iptvnator/services';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import type { PlaybackCut } from '@iptvnator/shared/interfaces';

/**
 * 3R-FILM-COUPE-REPART-SEUL-F1 (C647 B): what the player asks before it
 * brings back a film its provider cut (`ASK_PLACE_AFTER_CUT`). Loaded at the
 * first cut, never on the startup path; the feature library is lazy-loaded
 * by the routes, and imported the same way here.
 */
export function placeAfterCutFactory(): AskPlaceAfterCut {
    const injector = inject(EnvironmentInjector);
    return async (stream) => {
        const { PlaceAfterCutService } =
            await import('@iptvnator/portal/xtream/feature');
        return injector.get(PlaceAfterCutService).ask(stream);
    };
}

/**
 * 3R-FILM-COUPE-DIAGNOSTIC-MUET-F1 (C647 B): where each cut goes
 * (`NOTE_PLAYBACK_CUT`). The PC writes it down itself; a phone tells its PC,
 * with files loaded when the page opened (main.ts): the cut may be the
 * Wi-Fi's. Losing the line never touches the film.
 */
export function notePlaybackCutFactory(): NotePlaybackCut {
    return (cut) => void noteCut(cut).catch(() => undefined);
}

async function noteCut(cut: PlaybackCut): Promise<void> {
    if (window.electron) return window.electron.notePlaybackCut?.(cut);
    const [{ notePhoneCut }, { requestSourceServer }] = await Promise.all([
        import('./services/playback-cut-report'),
        import('./services/source-sync.lazy'),
    ]);
    return notePhoneCut(cut, {
        storage: localStorage,
        request: requestSourceServer,
        instanceId: () => sourceConnection()?.instanceId,
    });
}
