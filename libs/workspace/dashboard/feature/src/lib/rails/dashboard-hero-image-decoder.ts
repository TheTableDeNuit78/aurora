import { InjectionToken } from '@angular/core';
import {
    noteVitrine,
    vitrineHeldBack,
    vitrinePixels,
} from './dashboard-hero-ab';

/** Resolves once the image is loaded and decoded; rejects when it fails. */
export type DashboardHeroImageDecoder = (url: string) => Promise<void>;

/**
 * Loads and decodes a hero image before a slide switches to it, so a better
 * image patched in after first paint replaces the shown one in one frame,
 * never through a blank or a half-drawn image.
 */
export const DASHBOARD_HERO_IMAGE_DECODER =
    new InjectionToken<DashboardHeroImageDecoder>(
        'DASHBOARD_HERO_IMAGE_DECODER',
        { providedIn: 'root', factory: () => decodeDashboardHeroImage }
    );

/**
 * Whether every wide image waits for its own decode before a slide shows it
 * (#11, 27 Nov 2026): true in the Films and Series showcase, whose page draws
 * its grid in the same frames. A provider's backdrop put on the page at once
 * (`ee605f10d` hands it over with the newest titles) is a 3840-px `original`
 * on a wide screen; its decode took 70 to 127 ms on the raster threads, and
 * the frame that showed Series' first card waited for it (traces of the
 * 27 Nov 2026 builds, `notes/fenetre-4-travail/h26/regression-11/CAUSE.md`):
 * the first card 426 → 550 ms. Decoded apart first, as a textless backdrop
 * already is, it holds no frame. The home page keeps showing its images
 * at once: its « Reprendre » backdrops always did.
 */
export const DASHBOARD_HERO_DECODE_FIRST = new InjectionToken<boolean>(
    'DASHBOARD_HERO_DECODE_FIRST',
    { providedIn: 'root', factory: () => false }
);

/**
 * The screen's width in device pixels: how wide a showcase backdrop must be
 * to stay sharp once the showcase stretches it across the window (the widest
 * the window can get, not its width now: maximized later, it stays sharp).
 */
export const DASHBOARD_HERO_SCREEN_PIXELS = new InjectionToken<number>(
    'DASHBOARD_HERO_SCREEN_PIXELS',
    {
        providedIn: 'root',
        factory: () => {
            if (typeof window === 'undefined') return 0;
            const asked = vitrinePixels();
            if (asked) return asked;
            const css = Math.max(
                window.screen?.width ?? 0,
                window.innerWidth ?? 0
            );
            return Math.round(css * (window.devicePixelRatio || 1));
        },
    }
);

export function decodeDashboardHeroImage(url: string): Promise<void> {
    const start = performance.now();
    const heldBack = vitrineHeldBack();
    const done = () => noteVitrine('decode', url, start);
    const image = new Image();
    image.decoding = 'async';
    const loaded = new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () =>
            reject(new Error(`Hero image failed to load: ${url}`));
    });
    image.src = url;
    // decode() also fails on a broken image; onload covers engines without it
    const decoded =
        typeof image.decode === 'function' ? image.decode() : loaded;
    void decoded.then(done, done);
    return heldBack
        ? decoded.then(
              () => new Promise<void>((end) => setTimeout(end, heldBack))
          )
        : decoded;
}
