import type { Injector } from '@angular/core';
import { NavigationEnd, type Router } from '@angular/router';
import { filter, take } from 'rxjs';

type IdleScheduler = (run: () => void, options: { timeout: number }) => number;

/**
 * The HTML5 player and its libraries (hls.js, mpegts.js; about 2.8 MB while
 * Video.js and ArtPlayer were still in, both removed since by C318 c) are
 * not on the first route, so the first screen renders without them. Load them
 * once that screen has rendered and the page is idle: the first list or portal
 * then opens as fast as when they came with the boot.
 */
export function warmPlayerChunk(
    router: Pick<Router, 'events' | 'navigated'>,
    load: () => Promise<unknown> = () =>
        import('@iptvnator/playlist/m3u/feature-player'),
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

type XtreamFeature = typeof import('@iptvnator/portal/xtream/feature');

/**
 * Then the code of the bar's other pages, which the first click on each read
 * from the disk (5-PAGES-CODE-AU-REPOS-F3): `loadBarPages`, itself loaded
 * then, takes them one by one. Then their grid, drawn once (`drawGridAhead`),
 * and the titles of « Nouveautés » (`keepNewTitlesReady`).
 */
export function warmBarPages(
    router: Pick<Router, 'config' | 'events' | 'navigated'>,
    injector: Injector,
    feature: () => Promise<
        Pick<
            XtreamFeature,
            | 'barPageLoaders'
            | 'drawGridAhead'
            | 'keepNewTitlesReady'
            | 'loadBarPages'
        >
    > = () => import('@iptvnator/portal/xtream/feature'),
    schedule?: (run: () => void) => void
): void {
    const load = async () => {
        const {
            barPageLoaders,
            drawGridAhead,
            keepNewTitlesReady,
            loadBarPages,
        } = await feature();
        await loadBarPages(barPageLoaders(router.config));
        await drawGridAhead(injector);
        keepNewTitlesReady(injector);
    };
    // An undefined `schedule` takes warmPlayerChunk's own (idle, 1 s after).
    warmPlayerChunk(router, load, schedule);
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
