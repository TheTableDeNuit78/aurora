import { InjectionToken } from '@angular/core';
import type {
    AuroraElsewhereStop,
    AuroraOthersSeen,
} from '@iptvnator/shared/interfaces';

/** What his other devices play and just let go, on this one's clock. */
export interface LiveElsewhere {
    /** What his PCs read now. */
    readonly pcPlaying: readonly string[];
    /** The places the provider took back from them. */
    readonly pcLost: readonly AuroraElsewhereStop[];
    /** The streams any of them stopped. */
    readonly stopped: readonly AuroraElsewhereStop[];
    /** Who any of them saw on an account this evening. */
    readonly seen: readonly AuroraOthersSeen[];
}

/**
 * The mobile app, 5.1: asked right before « Compte plein » would show, in the
 * phone's app, which goes by no PC's server (`phone-playing.service.ts`).
 * `null`: nothing to ask here; its answer, not connected.
 */
export const LIVE_ELSEWHERE = new InjectionToken<
    (() => Promise<LiveElsewhere | null>) | null
>('LIVE_ELSEWHERE', { providedIn: 'root', factory: () => null });
