import type { Injector } from '@angular/core';

/**
 * Loaded the first time the PC's server says the phone reads
 * (`providePhoneDownloadPause`): from then on, a phone stream on an account
 * this PC downloads from holds the account's downloads that would go over
 * its plan, as a start in this app does (C226 b). The feature library is
 * lazy-loaded by the routes: it is imported the same way here.
 */
export async function followPhoneDownloads(injector: Injector): Promise<void> {
    const { PlaybackDownloadPauseService } =
        await import('@iptvnator/portal/xtream/feature');
    injector.get(PlaybackDownloadPauseService).followElsewhere();
}
