import { computed, inject, type Signal } from '@angular/core';
import { DownloadsService } from '@iptvnator/services';
import {
    comingFilmRest,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import type { PlayerComingFilm } from '@iptvnator/ui/playback';

/**
 * Idea 131: for a sheet's `PLAYER_COMING_FILM` — how much of the film it plays
 * from the disk is there, as its download's row says it.
 */
export function comingFilmOf(
    playback: Signal<ResolvedPortalPlayback | null>
): PlayerComingFilm {
    const downloads = inject(DownloadsService);
    return {
        rest: computed(() => {
            const file = playback()?.localFile;
            return file
                ? comingFilmRest(
                      downloads.downloads().find((row) => row.filePath === file)
                  )
                : null;
        }),
    };
}
