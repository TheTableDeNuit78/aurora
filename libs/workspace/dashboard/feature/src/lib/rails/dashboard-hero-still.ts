import {
    Directive,
    effect,
    ElementRef,
    inject,
    Injectable,
    InjectionToken,
    input,
    linkedSignal,
    type Signal,
    untracked,
} from '@angular/core';
import { touchPhone } from '@iptvnator/workspace/shell/util';
import type { DashboardHeroSlide } from './dashboard-hero.utils';
import { DASHBOARD_HERO_SCREEN_PIXELS } from './dashboard-hero-image-decoder';
import { isTmdbImage } from './dashboard-image-quality';

/*
 * 5-VITRINE-FILMS-SERIES-REDECODEE-AU-RETOUR-F4 (25 Dec 2026).
 *
 * Films and Series wait for a title's wide image to be decoded before they
 * show it (#11), and did so again at each visit: 3840 × 2160 pixels, 70 to
 * 127 ms, for the image he had just left. Chromium throws a decoded image
 * away 30 to 60 s after its last drawing (`gpu_image_decode_cache.cc`), so
 * holding on to its address is not enough. Its first title's image stays
 * drawn here instead, on a canvas the next visit puts on the page as it is:
 * nothing to decode, the title and its image in the first frame.
 */

/** Films' first image and Series'. */
export const HERO_STILLS_KEPT = 2;

/**
 * The slow zoom's end (`hero-zoom`, `dashboard-hero.component.scss`): a still
 * has the pixels the screen needs there, as sharp as its image all along.
 */
export const HERO_STILL_ZOOM = 1.06;

/** Draws the image, `width` pixels wide at most; null when it cannot. */
export type DashboardHeroStillMaker = (
    url: string,
    width: number
) => Promise<HTMLCanvasElement | null>;

export const DASHBOARD_HERO_STILL_MAKER =
    new InjectionToken<DashboardHeroStillMaker>('DASHBOARD_HERO_STILL_MAKER', {
        providedIn: 'root',
        factory: () => drawDashboardHeroStill,
    });

/**
 * Decodes and scales the image away from the page, which only copies the
 * result. The `<img>` asked TMDB with no origin, and its kept answer then
 * lacks the header a `fetch` needs: that one is asked for again, once; the
 * new answer carries it from then on. An inline blob, as
 * `background-interval.ts` (the CSP's `worker-src 'self' blob:`).
 */
const READER_SOURCE = `
const read = async (url, cache) => {
    const answer = await fetch(url, { cache });
    if (!answer.ok) throw new Error(String(answer.status));
    return answer.blob();
};
onmessage = async ({ data: { url, width } }) => {
    try {
        const file = await read(url, 'force-cache').catch(() => read(url, 'reload'));
        const whole = await createImageBitmap(file);
        const still = await createImageBitmap(whole, {
            resizeWidth: Math.min(width, whole.width),
            resizeQuality: 'high',
        });
        postMessage(still, [still]);
    } catch {
        postMessage(null);
    }
};
`;

function readApart(url: string, width: number): Promise<ImageBitmap | null> {
    if (typeof Worker === 'undefined') return Promise.resolve(null);
    const source = URL.createObjectURL(
        new Blob([READER_SOURCE], { type: 'text/javascript' })
    );
    return new Promise<ImageBitmap | null>((resolve) => {
        const reader = new Worker(source);
        const done = (still: ImageBitmap | null) => {
            reader.terminate();
            URL.revokeObjectURL(source);
            resolve(still);
        };
        reader.onmessage = ({ data }) => done(data);
        reader.onerror = () => done(null);
        reader.postMessage({ url, width });
    });
}

export async function drawDashboardHeroStill(
    url: string,
    width: number
): Promise<HTMLCanvasElement | null> {
    const still = await readApart(url, width);
    if (!still) return null;
    const canvas = document.createElement('canvas');
    canvas.width = still.width;
    canvas.height = still.height;
    // In memory, never on the graphics card alone: a card that restarts (the
    // PC back from sleep) would hand back an empty canvas.
    const context = canvas.getContext('2d', {
        alpha: false,
        willReadFrequently: true,
    });
    context?.drawImage(still, 0, 0);
    still.close();
    return context && canvas;
}

/** The last first images of Films and Series, by address, drawn already. */
@Injectable({ providedIn: 'root' })
export class DashboardHeroStills {
    private readonly draw = inject(DASHBOARD_HERO_STILL_MAKER);
    private readonly width = Math.ceil(
        inject(DASHBOARD_HERO_SCREEN_PIXELS) * HERO_STILL_ZOOM
    );
    private readonly kept = new Map<string, HTMLCanvasElement>();
    /** On their way; or that could not be drawn, not tried again. */
    private readonly asked = new Set<string>();

    /** Those drawn by now. */
    all(): ReadonlyMap<string, HTMLCanvasElement> {
        return new Map(this.kept);
    }

    /**
     * Draws `url` for the next visit, once the page is idle. TMDB's only: a
     * provider's own server is not asked twice for a picture.
     */
    keep(url: string): void {
        const known = this.kept.get(url);
        if (known) {
            this.hold(url, known);
        } else if (this.width && isTmdbImage(url) && !this.asked.has(url)) {
            this.asked.add(url);
            whenIdle(async () => {
                const still = await this.draw(url, this.width);
                if (still) {
                    this.asked.delete(url);
                    this.hold(url, still);
                }
            });
        }
    }

    /** Held as the newest; the oldest let go. */
    private hold(url: string, still: HTMLCanvasElement): void {
        this.kept.delete(url);
        this.kept.set(url, still);
        for (const oldest of this.kept.keys()) {
            if (this.kept.size <= HERO_STILLS_KEPT) break;
            this.kept.delete(oldest);
        }
    }
}

function whenIdle(task: () => void): void {
    if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(task);
    } else {
        task();
    }
}

/**
 * A showcase's stills, taken once, as it opens (its injection context): one
 * drawn while its `<img>` is on screen never replaces it, its slow zoom would
 * start again. `first` names the image to keep for the next visit, once it
 * is known. None on a phone held upright, whose cards draw their own.
 */
export function injectDashboardHeroStills(
    wanted: boolean,
    first: () => string | null
): ReadonlyMap<string, HTMLCanvasElement> {
    const phone = touchPhone();
    if (!wanted || phone()) return new Map();
    const stills = inject(DashboardHeroStills);
    effect(() => {
        const url = first();
        if (url && !phone()) untracked(() => stills.keep(url));
    });
    return stills.all();
}

/**
 * The slides, each still given to one: two versions of a film have the same
 * wide image, and a canvas stands in one frame only. The first to show it
 * keeps it while it is there: a title arriving above never empties its frame.
 */
export function dashboardHeroSlidesDrawn(
    stills: ReadonlyMap<string, HTMLCanvasElement>,
    slides: () => readonly DashboardHeroSlide[]
): Signal<DashboardHeroSlide[]> {
    return linkedSignal<readonly DashboardHeroSlide[], DashboardHeroSlide[]>({
        source: slides,
        computation: (shown, previous) => {
            const had = new Set(
                previous?.value.filter(({ still }) => still).map(({ id }) => id)
            );
            const given = new Map<string, string>();
            for (const { id, backdropUrl } of [
                ...shown.filter((slide) => had.has(slide.id)),
                ...shown,
            ]) {
                if (backdropUrl && !given.has(backdropUrl)) {
                    given.set(backdropUrl, id);
                }
            }
            return shown.map((slide) => {
                const url = slide.backdropUrl ?? '';
                const still =
                    given.get(url) === slide.id ? stills.get(url) : undefined;
                return still ? { ...slide, still } : slide;
            });
        },
    });
}

/** Puts a still in its frame, framed as `.hero__backdrop-image` frames. */
@Directive({ selector: '[libDashboardHeroStill]' })
export class DashboardHeroStillDirective {
    readonly libDashboardHeroStill = input.required<HTMLCanvasElement>();

    constructor() {
        const frame: HTMLElement = inject(ElementRef).nativeElement;
        effect((onCleanup) => {
            const still = this.libDashboardHeroStill();
            Object.assign(still.style, {
                display: 'block',
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                objectPosition: 'center 30%',
            });
            frame.append(still);
            // Kept, it must not hold the page it leaves; and never the frame
            // of a page that has it already.
            onCleanup(() => {
                if (still.parentElement === frame) still.remove();
            });
        });
    }
}
