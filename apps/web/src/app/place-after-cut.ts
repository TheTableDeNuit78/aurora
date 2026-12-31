import { EnvironmentInjector, inject } from '@angular/core';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import type { AskPlaceAhead } from '@iptvnator/portal/shared/util/tokens';
import type { AskPlaceAfterCut, NotePlaybackCut } from '@iptvnator/services';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import type { PlaybackCut } from '@iptvnator/shared/interfaces';
import { Store } from '@ngrx/store';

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
 * 5-VITRINE-PLACE-DEMANDEE-AVANT-LE-CLIC-F5: the places of an account asked as
 * the pointer rests on « Lire » of a showcase (`PORTAL_PLACE_AHEAD`), as a
 * sheet asks them before its own button is pressed; then its film, as the
 * button goes down (5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4).
 */
export function placeAheadFactory(): AskPlaceAhead {
    const injector = inject(EnvironmentInjector);
    const playlists = inject(Store).selectSignal(selectAllPlaylistsMeta);
    return (playlistId, film) =>
        void import('@iptvnator/portal/xtream/feature')
            .then(({ askPlaceAheadOf }) =>
                askPlaceAheadOf(
                    injector,
                    playlists().find(({ _id }) => _id === playlistId),
                    film
                )
            )
            // Not loaded: the click asks for itself.
            .catch(() => undefined);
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
