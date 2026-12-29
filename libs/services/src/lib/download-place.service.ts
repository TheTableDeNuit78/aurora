import { Injectable, signal } from '@angular/core';

/**
 * Idea 132: a film plays, here or on the phone, or is about to. A download
 * that starts again on its own waits until it stops: on a plan with one place
 * it would cut the film (C226 b). Told by `PlaybackDownloadPauseService`.
 */
@Injectable({ providedIn: 'root' })
export class DownloadPlaceService {
    readonly taken = signal(false);
}
