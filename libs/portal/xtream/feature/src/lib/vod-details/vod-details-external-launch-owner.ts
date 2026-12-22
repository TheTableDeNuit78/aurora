import { Signal, signal } from '@angular/core';
import type { PlayerContentInfo } from '@iptvnator/shared/interfaces';

export interface ExternalLaunchRouteIdentity {
    readonly playlistId: string;
    readonly contentId: number;
}

export interface ExternalLaunchOwner {
    /**
     * What an external player was launched on: always null since MPV and VLC
     * left the app. « Sur la télé », on hold, still reads it.
     */
    readonly retained: Signal<PlayerContentInfo | null>;
    captureRoute(): ExternalLaunchRouteIdentity | null;
    ownsRoute(identity: ExternalLaunchRouteIdentity | null): boolean;
}

/** Tells whether the VOD route that started a Play or Resume still owns it. */
export function createExternalLaunchOwner(
    routePlaylistId: () => string | undefined,
    routeContentId: () => number | undefined
): ExternalLaunchOwner {
    const captureRoute = (): ExternalLaunchRouteIdentity | null => {
        const playlistId = routePlaylistId();
        const contentId = routeContentId();
        return playlistId &&
            contentId !== undefined &&
            Number.isSafeInteger(contentId) &&
            contentId > 0
            ? { playlistId, contentId }
            : null;
    };
    return {
        retained: signal<PlayerContentInfo | null>(null).asReadonly(),
        captureRoute,
        ownsRoute: (identity) => {
            const current = captureRoute();
            return (
                !!identity &&
                current?.playlistId === identity.playlistId &&
                current.contentId === identity.contentId
            );
        },
    };
}

/** Runs a Play/Resume only while its initiating VOD route still owns it. */
export async function startRouteOwnedPlayback(
    owner: ExternalLaunchOwner,
    start: (isCurrent: () => boolean) => Promise<boolean>
): Promise<boolean> {
    const route = owner.captureRoute();
    if (!route) return false;
    try {
        return await start(() => owner.ownsRoute(route));
    } catch {
        return false;
    }
}
