import { computed, effect, signal, untracked } from '@angular/core';
import { FailedUntilBack } from '@iptvnator/services';
import type { DashboardHeroImageDecoder } from './dashboard-hero-image-decoder';

const marked = (state: Record<string, true>, url: string) =>
    state[url] ? state : { ...state, [url]: true as const };

/**
 * What became of a showcase's images, by address. Made in an injection
 * context (`FailedUntilBack`).
 */
export class DashboardHeroImages {
    private readonly broken = new FailedUntilBack();
    readonly failed = computed(() => {
        const failed: Record<string, true> = {};
        for (const url of this.broken.now()) failed[url] = true;
        return failed;
    });
    /** Patched-in images, loaded and decoded: a slide may switch to them. */
    readonly ready = signal<Record<string, true>>({});
    /** Decodes on their way: each image decodes once, however often asked. */
    private readonly decoding = new Set<string>();
    private readonly asked = new Set<string>();

    /** `drawn`: the images with nothing left to decode (their still). */
    constructor(
        private readonly decode: DashboardHeroImageDecoder,
        drawn: Iterable<string> = []
    ) {
        for (const url of drawn) {
            this.ready.update((state) => marked(state, url));
        }
        // What a missing network broke, once it is back: decoded again. The
        // home page asks for each image with no text only once.
        effect(() => {
            this.failed();
            untracked(() => this.asked.forEach((url) => this.prepare(url)));
        });
    }

    markFailed(url: string): void {
        this.broken.add(url);
    }

    prepare(url: string): void {
        this.asked.add(url);
        if (this.ready()[url] || this.failed()[url] || this.decoding.has(url)) {
            return;
        }
        this.decoding.add(url);
        this.decode(url).then(
            () => this.ready.update((state) => marked(state, url)),
            () => {
                this.decoding.delete(url);
                this.markFailed(url);
            }
        );
    }
}
