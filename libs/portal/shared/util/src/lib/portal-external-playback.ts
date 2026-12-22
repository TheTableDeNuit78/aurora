import { InjectionToken, Signal } from '@angular/core';
import { ExternalPlayerSession } from '@iptvnator/shared/interfaces';

/** What « Sur la télé » (on hold) still asks before it sends: see the app's service. */
export interface PortalExternalPlayback {
    readonly activeSession: Signal<ExternalPlayerSession | null>;
    closeSession(
        session: ExternalPlayerSession | null | undefined
    ): Promise<void>;
}

export const PORTAL_EXTERNAL_PLAYBACK =
    new InjectionToken<PortalExternalPlayback>('PORTAL_EXTERNAL_PLAYBACK');
