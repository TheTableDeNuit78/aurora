import { Injectable, signal } from '@angular/core';
import type { PortalExternalPlayback } from '@iptvnator/portal/shared/util/tokens';
import { ExternalPlayerSession } from '@iptvnator/shared/interfaces';

/**
 * The app's PORTAL_EXTERNAL_PLAYBACK. MPV and VLC left the app (P18f E2): the
 * bridge reports no external-player session any more, so none is ever
 * active, shown or closed here. The token stays because the TV send (paused,
 * untouched) asks it for the active session before it sends, and always
 * hears « none ».
 */
@Injectable({
    providedIn: 'root',
})
export class ExternalPlaybackService implements PortalExternalPlayback {
    readonly activeSession = signal<ExternalPlayerSession | null>(
        null
    ).asReadonly();
    readonly visibleSession = this.activeSession;

    dismissActiveSession(): void {
        // Nothing to dismiss: no session ever starts.
    }

    closeSession(): Promise<void> {
        // Nothing to close: no session ever starts.
        return Promise.resolve();
    }
}
