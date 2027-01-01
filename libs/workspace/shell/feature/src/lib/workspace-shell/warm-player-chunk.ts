import type { Injector, NgZone } from '@angular/core';
import { NavigationEnd, type Router } from '@angular/router';
import { oncePhoneRests } from '@iptvnator/services';
import { filter, take } from 'rxjs';
import { BLACK_PICTURE } from './black-picture';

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

/** 50 ms of silence (8-bit WAV): a sound has to hold something to get ready. */
const SILENCE = `data:audio/wav;base64,UklGRrQBAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YZABAACA${'gICA'.repeat(133)}`;

/**
 * 5-FILM-1ER-LANCE-PLUS-LENT-F7: the first film of a session showed its
 * picture after 214 to 239 ms, the next ones after 89 to 93. Chromium plays
 * sound in a process of its own, started once, by the first sound it meets
 * (`audio_service.cc`), and gets a film's picture ready only after its sound
 * (`renderer_impl.cc`): that first film waited for the process. So a silence
 * is loaded at rest and never played: nothing is heard, no device is opened.
 */
export function warmPlayerSound(
    router: Pick<Router, 'events' | 'navigated'>,
    doc: Document,
    schedule?: (run: () => void) => void
): void {
    const silence = () => doc.createElement('audio');
    warmMedia(silence, SILENCE, 'canplaythrough', router, schedule);
}

/**
 * Its picture the same way: the graphics card's decoder took 27 to 30 ms to
 * get the first film of a session ready, 9 to 11 for the next one. A black
 * picture, loaded at rest and never shown, starts it. The card gets it ready
 * on the thread that draws the startup intro: it waits for `intro`, its end
 * (`STARTUP_INTRO_FINISHED`, null when none plays), before that rest.
 */
export function warmPlayerPicture(
    router: Pick<Router, 'events' | 'navigated'>,
    doc: Document,
    intro: Promise<unknown> | null,
    schedule: (run: () => void) => void = afterSettling
): void {
    const black = () =>
        Object.assign(doc.createElement('video'), { muted: true });
    warmMedia(
        black,
        BLACK_PICTURE,
        'loadeddata',
        router,
        afterIntro(intro, schedule)
    );
}

/**
 * 5-MOLETTE-FILMS-1RE-DESCENTE-CARTE-F8: the drawing programs that the first
 * wheel down Films asked the graphics card for, 35 ms each, asked for at rest,
 * then where the cards are (`poster-places.ts`, read from the disk then:
 * nothing at startup).
 */
export function warmPosterPaint(
    router: Pick<Router, 'events' | 'navigated'>,
    doc: Document,
    intro: Promise<unknown> | null,
    zone: Pick<NgZone, 'runOutsideAngular'>,
    schedule: (run: () => void) => void = afterSettling,
    load: () => Promise<{
        keepPostersPainted: (
            doc: Document,
            events: Router['events'],
            zone: Pick<NgZone, 'runOutsideAngular'>
        ) => void;
    }> = () => import('./poster-places')
): void {
    // The PC only: a phone's browser paints its own way.
    if (!window.electron) return;
    warmPlayerChunk(
        router,
        async () => (await load()).keepPostersPainted(doc, router.events, zone),
        afterIntro(intro, schedule)
    );
}

/** The card draws each image of the startup intro: its end, then that rest. */
function afterIntro(
    intro: Promise<unknown> | null,
    schedule: (run: () => void) => void
): (run: () => void) => void {
    return (run) => {
        const rest = () => schedule(run);
        // An intro that failed never holds it.
        if (intro) void intro.then(rest, rest);
        else rest();
    };
}

/** The PC only: on a phone, the browser plays by itself. */
function warmMedia(
    create: () => HTMLMediaElement,
    src: string,
    ready: 'canplaythrough' | 'loadeddata',
    router: Pick<Router, 'events' | 'navigated'>,
    schedule?: (run: () => void) => void
): void {
    if (!window.electron) return;
    const load = async () => {
        const media = create();
        media.preload = 'auto';
        // Ready: what it started is there, and stays without it.
        const drop = () => {
            media.removeAttribute('src');
            media.load();
        };
        media.addEventListener(ready, drop, { once: true });
        media.src = src;
    };
    // An undefined `schedule` takes warmPlayerChunk's own (idle, 1 s after).
    warmPlayerChunk(router, load, schedule);
}

type XtreamFeature = typeof import('@iptvnator/portal/xtream/feature');

let xtreamFeatureKept: XtreamFeature | undefined;

/**
 * 5-TEL-FILMS-BOITE-CATEGORIES-177MS-F6: the code of the Xtream screens, kept
 * once it is there. `import()` answers a task later even then, and a phone's
 * page draws an image meanwhile, with nothing of what the tap opens. A load
 * that failed is not kept: the next one asks again.
 */
export async function xtreamFeature(
    load: () => Promise<XtreamFeature> = () =>
        import('@iptvnator/portal/xtream/feature')
): Promise<XtreamFeature> {
    xtreamFeatureKept ??= await load();
    return xtreamFeatureKept;
}

/**
 * Then the code of the bar's other pages, which the first click on each read
 * from the disk (5-PAGES-CODE-AU-REPOS-F3): `loadBarPages`, itself loaded
 * then, takes them one by one. Then their grid, drawn once (`drawGridAhead`),
 * the player, once too (`drawPlayerAhead`), the titles of « Nouveautés »
 * (`keepNewTitlesReady`), and a phone's « Catégories à afficher »
 * (`drawCategoriesAhead`).
 */
export function warmBarPages(
    router: Pick<Router, 'config' | 'events' | 'navigated'>,
    injector: Injector,
    feature: () => Promise<
        Pick<
            XtreamFeature,
            | 'barPageLoaders'
            | 'drawCategoriesAhead'
            | 'drawGridAhead'
            | 'drawPlayerAhead'
            | 'keepNewTitlesReady'
            | 'loadBarPages'
        >
    > = xtreamFeature,
    schedule: (run: () => void) => void = afterPhoneRests
): void {
    const load = async () => {
        const {
            barPageLoaders,
            drawCategoriesAhead,
            drawGridAhead,
            drawPlayerAhead,
            keepNewTitlesReady,
            loadBarPages,
        } = await feature();
        await loadBarPages(barPageLoaders(router.config));
        await drawGridAhead(injector);
        await drawPlayerAhead(injector);
        keepNewTitlesReady(injector);
        await drawCategoriesAhead(injector);
    };
    warmPlayerChunk(router, load, schedule);
}

/**
 * The same rest, on a phone neither hot nor short of battery (4.76): for what
 * only saves time at a click, never for what the page would jump without.
 */
export function afterPhoneRests(run: () => void): void {
    oncePhoneRests(() => afterSettling(run));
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
