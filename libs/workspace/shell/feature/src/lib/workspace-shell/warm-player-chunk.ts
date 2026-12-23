import { NavigationEnd, type Router } from '@angular/router';
import { filter, take } from 'rxjs';

type IdleScheduler = (run: () => void, options: { timeout: number }) => number;

/**
 * What the first page leaves out, loaded once it has rendered: the players
 * and the TV guide, the accounts' page, then Films, Series and Live with their
 * sheets. The home page brought most of it along, before it could draw
 * (5-ACCUEIL-CODE-DES-AUTRES-ECRANS-F5); a first click finds it as before.
 */
export const LOADED_AFTER_FIRST_PAGE: readonly (() => Promise<unknown>)[] = [
    () => import('@iptvnator/playlist/m3u/feature-player'),
    () => import('../workspace-sources/workspace-sources.component'),
    () => import('@iptvnator/portal/xtream/feature'),
];

/**
 * The HTML5 player and its libraries (hls.js, mpegts.js; about 2.8 MB while
 * Video.js and ArtPlayer were still in, both removed since by C318 c) are
 * not on the first route, so the first screen renders without them. Load them
 * once that screen has rendered and the page is idle: the first list or portal
 * then opens as fast as when they came with the boot.
 */
export function warmPlayerChunk(
    router: Pick<Router, 'events' | 'navigated'>,
    load: () => Promise<unknown>,
    schedule: (run: () => void) => void = afterSettling
): void {
    const warm = () =>
        schedule(() => {
            // A failed warm-up is retried by the route that needs it.
            load().catch(() => undefined);
        });
    // The first navigation may be over already (the shell is re-created).
    if (router.navigated) {
        warm();
        return;
    }
    router.events
        .pipe(
            filter((event) => event instanceof NavigationEnd),
            take(1)
        )
        .subscribe(warm);
}

function afterSettling(run: () => void): void {
    const idle = (globalThis as { requestIdleCallback?: IdleScheduler })
        .requestIdleCallback;
    setTimeout(() => {
        if (idle) {
            idle(run, { timeout: 5000 });
        } else {
            run();
        }
    }, 1000);
}
