import { InjectionToken } from '@angular/core';
import type { PhoneAppFilm } from '@iptvnator/shared/interfaces';
import type { AuroraPlayingFilm } from '@iptvnator/shared/interfaces/aurora-playing-film';

/** The film one of his PCs plays, by his backup. */
export interface LivePcFilm {
    /** `null`: none, or not connected. Throws when it cannot be read. */
    readonly read: () => Promise<AuroraPlayingFilm | null>;
    /** That PC closes it and gives it; `null`: it plays none any more. */
    readonly take: () => Promise<PhoneAppFilm | null>;
}

/**
 * The mobile app, 5.1: « Sur ton PC — Continuer ici » (idea 174) in the
 * phone's app, which goes by no PC's server (`phone-playing.service.ts`).
 * `null` everywhere else.
 */
export const LIVE_PC_FILM = new InjectionToken<LivePcFilm | null>(
    'LIVE_PC_FILM',
    { providedIn: 'root', factory: () => null }
);

/** Sent to `window` when what his PCs play may have changed. */
export const LIVE_PC_FILM_EVENT = 'aurora:pc-film';
